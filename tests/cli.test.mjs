import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const schema = 'examples/schema.toml'
function cli(...args) {
  const result = spawnSync(process.execPath, ['dist/cli/smd.js', ...args], { encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}
function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'smd-cli-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('help、version、TOML 检查、诊断 JSON 和退出码', () => {
  assert.match(cli('--help').stdout, /template/u)
  assert.equal(cli('--version').stdout.trim(), '0.1.0')
  assert.equal(cli('check', schema).status, 0)
  const bad = cli('check', 'examples/invalid.md', '--schema', schema, '--json')
  assert.equal(bad.status, 1)
  assert.equal(bad.stderr, '')
  assert.ok(JSON.parse(bad.stdout).diagnostics.some(item => item.code === 'TEMPLATE_VERSION'))
  assert.equal(cli('parse', 'examples/valid.md').status, 2)
  assert.equal(cli('check', 'missing.md', '--schema', schema).status, 2)
})

test('四个命令的产物和覆盖保护', t => {
  const target = join(workspace(t), 'template.md')
  assert.equal(cli('template', schema, '-o', target).status, 0)
  assert.match(readFileSync(target, 'utf8'), /\{模板: lesson\}/u)
  assert.equal(cli('template', schema, '-o', target).status, 2)
  assert.equal(cli('template', schema, '-o', target, '--force').status, 0)
  const parsed = cli('parse', 'examples/valid.md', '--schema', schema)
  assert.equal(parsed.status, 0, parsed.stderr)
  assert.equal(parsed.stderr, '')
  assert.equal(JSON.parse(parsed.stdout).attributes.已审核, false)
  const generated = cli('generate', 'examples/example.json', '--schema', schema)
  assert.equal(generated.status, 0, generated.stderr)
  assert.equal(generated.stdout, readFileSync('examples/valid.md', 'utf8'))
  const rejected = cli('parse', 'examples/invalid.md', '--schema', schema)
  assert.equal(rejected.status, 1)
  assert.equal(rejected.stdout, '')
  assert.match(rejected.stderr, /NODE_NUMBER/u)
  assert.equal(cli('template', schema, '-o', schema, '--force').status, 2)
})

test('批量先校验，保留相对路径并在写入前识别冲突', t => {
  const directory = workspace(t)
  const inputs = join(directory, 'inputs')
  const outputs = join(directory, 'outputs')
  mkdirSync(join(inputs, 'nested'), { recursive: true })
  copyFileSync('examples/valid.md', join(inputs, 'first.md'))
  copyFileSync('examples/invalid.md', join(inputs, 'nested', 'second.md'))
  const parse = (...flags) => cli('parse', inputs, '--schema', schema, '-o', outputs, ...flags)
  assert.equal(cli('parse', inputs, '--schema', schema).status, 2)
  assert.equal(parse().status, 1)
  assert.equal(existsSync(outputs), false)
  copyFileSync('examples/valid.md', join(inputs, 'nested', 'second.md'))
  assert.equal(parse().status, 0)
  const second = join(outputs, 'nested', 'second.json')
  assert.equal(JSON.parse(readFileSync(second, 'utf8')).template, 'lesson')
  const markdownOutput = join(directory, 'markdown')
  assert.equal(cli('generate', outputs, '--schema', schema, '-o', markdownOutput).status, 0)
  assert.equal(readFileSync(join(markdownOutput, 'nested', 'second.md'), 'utf8'), readFileSync('examples/valid.md', 'utf8'))
  copyFileSync('examples/valid.md', join(inputs, 'nested', 'second.MD'))
  writeFileSync(second, 'preserve this content')
  assert.equal(parse('--force').status, 2)
  assert.equal(readFileSync(second, 'utf8'), 'preserve this content')
})

test('无效 JSON 不写入目录转换结果', t => {
  const directory = workspace(t)
  const inputs = join(directory, 'inputs')
  const outputs = join(directory, 'outputs')
  mkdirSync(inputs)
  copyFileSync('examples/example.json', join(inputs, 'valid.json'))
  writeFileSync(join(inputs, 'bad.json'), '{')
  const processResult = cli('generate', inputs, '--schema', schema, '-o', outputs)
  assert.equal(processResult.status, 1)
  assert.match(processResult.stderr, /JSON_SYNTAX/u)
  assert.equal(existsSync(outputs), false)
})
