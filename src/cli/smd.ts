#!/usr/bin/env node
import { readFile, writeFile, mkdir, readdir, stat, lstat, realpath } from 'node:fs/promises'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { Command, CommanderError } from 'commander'
import { blankTemplate, checkMarkdown, generateMarkdown, parseSchema } from '../core/index.js'
import type { Diagnostic, Result } from '../core/index.js'
import packageInfo from '../../package.json'

interface Options { schema?: string; output?: string; force?: boolean; json?: boolean }
interface Output { path: string; data: string }

async function listFiles(directory: string, extension: string): Promise<string[]> {
  const result: string[] = []
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name))) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) result.push(...await listFiles(path, extension))
    if (entry.isFile() && extname(entry.name).toLowerCase() === extension) result.push(path)
  }
  return result
}

function display(diagnostics: Diagnostic[]) {
  for (const item of diagnostics) {
    console.error(`${item.file ?? '输入'}:${item.line}:${item.column} [${item.code}] ${item.message}`)
    if (item.source !== undefined) console.error(`  ${item.source}`)
    console.error(`  ${item.suggestion}`)
  }
}

function checkReport(diagnostics: Diagnostic[], files: string[], json?: boolean) {
  const ok = !diagnostics.some(item => item.severity === 'error')
  if (json) console.log(JSON.stringify({ ok, files, diagnostics }, null, 2))
  else {
    display(diagnostics)
    if (ok) console.log(`检查通过（${files.length} 个文件）。`)
  }
  process.exitCode = ok ? 0 : 1
}

function isMissing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

async function inspect(path: string) {
  try { return await lstat(path) } catch (error) {
    if (!isMissing(error)) throw error
  }
}

async function destination(path: string): Promise<string> {
  const parent = dirname(path)
  if (parent === path) return realpath(path)
  const info = await inspect(path)
  if (info?.isSymbolicLink()) throw new Error(`输出路径包含符号链接：${path}`)
  if (info) return realpath(path)
  return join(await destination(parent), relative(parent, path))
}

async function save(outputs: Output[], inputs: string[], force: boolean) {
  const destinations = new Set<string>()
  const sources = await Promise.all(inputs.map(async input => {
    const [path, info] = await Promise.all([realpath(input), stat(input)])
    return { path, dev: info.dev, ino: info.ino }
  }))
  for (const output of outputs) {
    const path = resolve(output.path)
    const target = await destination(path)
    const info = await inspect(path)
    if (sources.some(source => source.path === target || (info && source.dev === info.dev && source.ino === info.ino))) {
      throw new Error(`输出路径与输入文件冲突：${path}`)
    }
    if (destinations.has(target)) throw new Error(`多个输入映射到同一个输出：${path}`)
    destinations.add(target)
    if (info && (!force || !info.isFile() || info.nlink > 1)) {
      throw new Error(`无法覆盖输出：${path}。仅可用 --force 覆盖普通文件。`)
    }
    let parent = dirname(path)
    while (true) {
      const existing = await inspect(parent)
      if (existing) {
        if (!existing.isDirectory()) throw new Error(`输出目录无效：${parent}`)
        break
      }
      parent = dirname(parent)
    }
  }
  for (const path of destinations) {
    let parent = dirname(path)
    while (parent !== dirname(parent)) {
      if (destinations.has(parent)) throw new Error(`输出文件与另一个输出的目录冲突：${parent}`)
      parent = dirname(parent)
    }
  }
  for (const { path, data } of outputs) {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data, { flag: force ? 'w' : 'wx' })
  }
}

function invalidJson(source: string, file: string, error: unknown): Result<string> {
  const message = (error as Error).message
  const offset = Number(message.match(/position (\d+)/u)?.[1] ?? 0)
  const before = source.slice(0, offset).split(/\r\n|\n|\r/u)
  return { diagnostics: [{
    severity: 'error', code: 'JSON_SYNTAX', file, line: before.length, column: before.at(-1)!.length + 1,
    source: source.split(/\r\n|\n|\r/u)[before.length - 1], message, suggestion: '修正 JSON 语法。',
  }] }
}

async function run(command: string, input: string, options: Options) {
  const info = await stat(input)
  const batch = info.isDirectory()
  if (!batch && !info.isFile()) throw new Error(`输入必须为普通文件或目录：${input}`)
  const extension = extname(input).toLowerCase()
  const checkingSchema = command === 'check' && !batch && extension === '.toml'
  if (checkingSchema && options.schema) throw new Error('检查 TOML 时无需 --schema。')
  const schemaInput = command === 'template' || checkingSchema ? input : options.schema
  if (!schemaInput) throw new Error('须通过 --schema 指定 TOML 模板。')
  if (command === 'template' && batch) throw new Error('template 的输入必须为 TOML 文件。')
  if (batch && command !== 'check' && !options.output) throw new Error('批量转换须通过 -o 指定输出目录。')
  const inputExtension = command === 'generate' ? '.json' : '.md'
  if (!batch && !checkingSchema && command !== 'template' && extension !== inputExtension) {
    throw new Error(`输入文件须使用 ${inputExtension} 扩展名。`)
  }
  const files = batch ? await listFiles(input, inputExtension) : [input]
  if (!files.length) throw new Error(`目录内没有 ${inputExtension} 文件：${input}`)
  const schema = parseSchema(await readFile(schemaInput, 'utf8'), schemaInput)
  if (checkingSchema || (!schema.data && command === 'check')) {
    checkReport(schema.diagnostics, [schemaInput], options.json)
    return
  }
  if (!schema.data) {
    display(schema.diagnostics)
    process.exitCode = 1
    return
  }
  const diagnostics = [...schema.diagnostics]
  const outputs: Output[] = []
  for (const file of files) {
    let result: Result<string>
    if (command === 'template') result = { data: blankTemplate(schema.data), diagnostics: [] }
    else {
      const source = (await readFile(file, 'utf8')).replace(/^\uFEFF/u, '')
      if (command === 'generate') {
        let data: unknown
        try { data = JSON.parse(source) } catch (error) {
          diagnostics.push(...invalidJson(source, file, error).diagnostics)
          continue
        }
        result = generateMarkdown(data, schema.data, { file })
      } else {
        const checked = checkMarkdown(source, schema.data, { file })
        result = { diagnostics: checked.diagnostics, data: checked.data && JSON.stringify(checked.data, null, 2) + '\n' }
      }
    }
    diagnostics.push(...result.diagnostics)
    if (result.data !== undefined) {
      const outputExtension = command === 'parse' ? '.json' : '.md'
      const out = batch ? join(options.output!, relative(input, file).slice(0, -inputExtension.length) + outputExtension) : options.output
      outputs.push({ path: out ?? '', data: result.data })
    }
  }
  if (command === 'check') {
    checkReport(diagnostics, files, options.json)
    return
  }
  display(diagnostics)
  if (diagnostics.some(item => item.severity === 'error')) {
    process.exitCode = 1
    return
  }
  if (options.output) await save(outputs, [...files, schemaInput], options.force ?? false)
  else process.stdout.write(outputs[0].data)
}

const cli = new Command().name('smd').description('检查与转换结构化 Markdown').version(packageInfo.version).exitOverride()
cli.command('check').description('检查 TOML，或检查 Markdown 文件和目录')
  .argument('<input>').option('--schema <file>').option('--json')
  .action((input, options) => run('check', input, options))
for (const [name, description] of [['parse', '将 Markdown 转为 JSON'], ['generate', '将 JSON 转为 Markdown']]) {
  cli.command(name).description(description).argument('<input>').requiredOption('--schema <file>')
    .option('-o, --output <path>').option('--force').action((input, options) => run(name, input, options))
}
cli.command('template').description('生成空白 Markdown 模板').argument('<schema>')
  .option('-o, --output <path>').option('--force').action((input, options) => run('template', input, options))
try {
  await cli.parseAsync()
} catch (error) {
  if (!(error instanceof CommanderError)) console.error((error as Error).message)
  process.exitCode = error instanceof CommanderError && error.exitCode === 0 ? 0 : 2
}
