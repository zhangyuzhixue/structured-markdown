import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import katex from 'katex'
import { allowedValue, own, reporter, reserved, validName } from './schema.js'
import type { AttributeRule, Container, Result, Schema, Value } from './schema.js'

interface Content {
  attributes?: Record<string, Value | Value[]>
  body?: string
  children?: DocumentNode[]
}
export interface DocumentNode extends Content { type: string; number?: number; title?: string }
export interface DocumentData extends Content { template: string; version: string }
export interface CheckContext {
  file?: string
  referenceExists?: (attribute: string, value: string, file?: string) => boolean | undefined
  resourceExists?: (url: string, file?: string) => boolean | undefined
}
interface AttributeLine { name: string; value: string; line: number }
interface Parsed {
  line: number
  depth: number
  type: string
  number?: number
  invalidNumber?: boolean
  title?: string
  invalid?: boolean
  attributes: AttributeLine[]
  children: Parsed[]
  bodyStart?: number
  bodyLine?: number
  bodyEnd: number
}

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkMath, { singleDollarTextMath: true })
type Position = { line: number; column: number; offset?: number }
interface AstNode {
  type: string
  position?: { start: Position; end: Position }
  children?: AstNode[]
  value?: string
  url?: string
  identifier?: string
}
type Report = ReturnType<typeof reporter>
const heading = /^ {0,3}(#{1,6})[ \t]+[{｛]([^}｝]*)[}｝](.*)$/u
const openHeading = /^ {0,3}(#{1,6})[ \t]+[{｛]/u
const attribute = /^[ \t]*[{｛]([^:：{}｛｝]+)[:：](.*)[}｝][ \t]*$/u
const numeric = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/u

export function trimBody(text: string) {
  return text.replace(/^(?:[^\S\r\n]*(?:\r\n|\r|\n))+|(?:(?:\r\n|\r|\n)[^\S\r\n]*)+$/gu, '')
}

function convertValue(text: string, rule: AttributeRule): Value | undefined {
  switch (rule.type) {
    case 'string':
    case 'reference': return text
    case 'boolean':
      if (text === 'true' || text === '是') return true
      if (text === 'false' || text === '否') return false
      return undefined
    case 'integer': {
      const value = Number(text)
      return /^[+-]?\d+$/u.test(text) && Number.isSafeInteger(value) ? value : undefined
    }
    case 'number': {
      const value = Number(text)
      return numeric.test(text) && Number.isFinite(value) ? value : undefined
    }
  }
}

function inspectAst(node: AstNode, source: string, report: Report, context: CheckContext, definitions: Map<string, string>) {
  const start = node.position?.start
  const raw = source.slice(start?.offset, node.position?.end.offset)
  if (node.type === 'inlineMath' || node.type === 'math') {
    const correct = node.type === 'inlineMath'
      ? /^\$(?!\$)[^\r\n]+(?<!\$)\$$/u.test(raw) && Boolean(node.value?.trim())
      : /^\$\$[ \t]*(?:\r\n|\r|\n)[\s\S]+(?:\r\n|\r|\n)[ \t>]*\$\$[ \t]*$/u.test(raw) && Boolean(node.value?.trim())
    if (!correct) {
      report.error('MATH_DELIMITER', '公式分隔符格式错误', '行内使用单个 $，块公式使用独立成行的 $$。', start?.line, start?.column)
    } else {
      try {
        katex.renderToString(node.value ?? '', { throwOnError: true, strict: 'error', displayMode: node.type === 'math' })
      } catch (error) {
        report.error('MATH_RENDER', (error as Error).message, '修正 LaTeX 语法或使用 KaTeX 支持的命令。', start?.line, start?.column)
      }
    }
    return
  }
  if (node.type === 'text' && start?.offset !== undefined) {
    const expression = /\\(?:[()[\]])|\[\[[^\r\n\]]+\]\]|\$/gu
    for (const match of raw.matchAll(expression)) {
      const offset = match.index
      const backslashes = raw.slice(0, offset).match(/\\+$/u)?.[0].length ?? 0
      if (backslashes % 2) continue
      const preceding = raw.slice(0, offset).split(/\r\n|\n|\r/u)
      const line = start.line + preceding.length - 1
      const column = (preceding.length === 1 ? start.column : 1) + preceding.at(-1)!.length
      if (match[0].startsWith('[[')) {
        report.error('WIKILINK', '不支持 Obsidian 双链', '改用标准 Markdown 链接。', line, column)
      } else {
        report.error('MATH_DELIMITER', '存在不支持或未匹配的公式分隔符', '使用配对的 $ 或独立成行的 $$。普通美元符号前加反斜杠。', line, column)
      }
    }
  }
  const url = node.url ?? (node.identifier === undefined ? undefined : definitions.get(node.identifier))
  if (['link', 'image', 'linkReference', 'imageReference'].includes(node.type) && url &&
    !/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(url) &&
    context.resourceExists?.(url, context.file) === false) {
    report.error('RESOURCE_MISSING', `找不到本地资源「${url}」`, '检查资源路径和文件名。', start?.line, start?.column)
  }
  for (const child of node.children ?? []) inspectAst(child, source, report, context, definitions)
}

function readMarkdown(source: string, report: Report): Parsed {
  const lines = source.split(/\r\n|\n|\r/u)
  const starts = [0]
  for (const match of source.matchAll(/\r\n|\n|\r/gu)) starts.push(match.index + match[0].length)
  const root: Parsed = { depth: 0, line: 1, type: '', attributes: [], children: [], bodyEnd: source.length }
  const stack = [root]
  const tree = markdown.parse(source) as AstNode
  for (const block of tree.children ?? []) {
    if (!block.position) continue
    const { start, end } = block.position
    const line = lines[start.line - 1]
    const current = stack.at(-1)!
    const candidate = block.type === 'heading' ? line.match(openHeading) : null
    if (candidate) {
      current.bodyEnd = Math.min(current.bodyEnd, starts[start.line - 1])
      const depth = candidate[1].length
      while (stack.length > 1 && stack.at(-1)!.depth >= depth) stack.pop()
      const parent = stack.at(-1)!
      parent.bodyEnd = Math.min(parent.bodyEnd, starts[start.line - 1])
      const match = line.match(heading)
      const [type, ...numberParts] = (match?.[2] ?? '').split(/[:：]/u).map(part => part.trim())
      const title = match?.[3].trim() || undefined
      const invalid = !match || !validName(type) || numberParts.length > 1
      const node: Parsed = { depth, line: start.line, type, title, invalid, attributes: [], children: [], bodyEnd: source.length }
      if (invalid) report.error('CONTROL_HEADING', '控制标题格式错误', '使用 # {类型} 或 # {类型:1} 名称。', start.line, start.column)
      else if (depth !== parent.depth + 1 && !parent.invalid) {
        node.invalid = true
        report.error('LEVEL_JUMP', '结构标题跳过层级', `使用 ${'#'.repeat(parent.depth + 1)} 标记该级标题。`, start.line, start.column)
      }
      if (!invalid && numberParts.length) {
        const digits = numberParts[0].replace(/[０-９]/gu, digit => String(digit.charCodeAt(0) - 0xff10))
        const number = Number(digits)
        if (/^\d+$/u.test(digits) && Number.isSafeInteger(number) && number > 0) node.number = number
        else {
          node.invalidNumber = true
          report.error('INVALID_NUMBER', '节点编号必须是正安全整数', '填写从 1 开始的连续编号。', start.line, start.column)
        }
      }
      parent.children.push(node)
      stack.push(node)
      continue
    }
    if (block.type === 'paragraph') {
      const protectedLines = new Set<number>()
      for (const child of block.children ?? []) {
        if (child.type === 'text' || !child.position || child.position.start.line === child.position.end.line) continue
        const firstLine = child.position.start.line
        // Control values are plain text, even when Markdown tokenizes them together with a later line.
        if (attribute.test(lines[firstLine - 1])) continue
        for (let row = firstLine; row <= child.position.end.line; row++) protectedLines.add(row)
      }
      for (let row = start.line; row <= end.line; row++) {
        const content = lines[row - 1]
        const match = protectedLines.has(row) ? null : content.match(attribute)
        if (match && validName(match[1].trim())) {
          if (current.bodyStart !== undefined) {
            report.error('ATTRIBUTE_POSITION', '属性位于正文之后', '将属性移到文档开头或节点标题下方、正文之前。', row)
          } else current.attributes.push({ name: match[1].trim(), value: match[2].trim(), line: row })
          continue
        }
        if (current.bodyStart === undefined && !protectedLines.has(row) && /^[ \t]*[{｛][^{}｛｝]*[:：]/u.test(content)) {
          report.error('CONTROL_ATTRIBUTE', '控制属性格式错误', '用 {名称: 值} 写在独立一行，或转义正文开头的花括号。', row)
          continue
        }
        current.bodyStart ??= starts[row - 1]
        current.bodyLine ??= row
      }
    } else {
      current.bodyStart ??= starts[start.line - 1]
      current.bodyLine ??= start.line
    }
  }
  return root
}

function inspectBodies(root: Parsed, source: string, report: Report, context: CheckContext) {
  const definitions = new Map<string, string>()
  const bodies: { ast: AstNode; text: string; line: number }[] = []

  function collectDefinitions(node: AstNode) {
    if (node.type === 'definition' && node.identifier && node.url !== undefined && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url)
    }
    for (const child of node.children ?? []) collectDefinitions(child)
  }
  function collectBodies(node: Parsed) {
    if (node.bodyStart !== undefined) {
      const text = source.slice(node.bodyStart, node.bodyEnd)
      const ast = markdown.parse(text) as AstNode
      bodies.push({ ast, text, line: node.bodyLine! })
      collectDefinitions(ast)
    }
    for (const child of node.children) collectBodies(child)
  }

  // Parse body slices on their own so plain-text control values cannot supply Markdown delimiters.
  collectBodies(root)
  for (const { ast, text, line } of bodies) {
    inspectAst(ast, text, {
      ...report,
      error: (code, message, suggestion, relativeLine = 1, column = 1) =>
        report.error(code, message, suggestion, line + relativeLine - 1, column),
    }, context, definitions)
  }
}

export function checkMarkdown(source: string, schema: Schema, context: CheckContext = {}): Result<DocumentData> {
  source = source.replace(/^\uFEFF/u, '')
  const report = reporter(context.file, source)
  const root = readMarkdown(source, report)
  inspectBodies(root, source, report, context)
  for (const [index, key] of reserved.entries()) {
    const expected = index === 0 ? schema.template.id : schema.template.version
    const entries = root.attributes.filter(item => item.name === key && item.value)
    if (entries.length !== 1 || entries[0].value !== expected) {
      report.error(index === 0 ? 'TEMPLATE_ID' : 'TEMPLATE_VERSION',
        `全局属性「${key}」必须恰好填写一次，当前要求为「${expected}」`,
        `在文档开头填写 {${key}: ${expected}} 并删除重复项。`, (entries[1] ?? entries[0])?.line)
    }
  }

  function validate(node: Parsed, rule: Container, isRoot = false): Content {
    const result: Content = {}
    const body = node.bodyStart === undefined ? '' : trimBody(source.slice(node.bodyStart, node.bodyEnd))
    if (body.trim()) result.body = body
    if (rule.body === 'required' && !result.body) report.error('BODY_REQUIRED', '缺少正文', '在属性之后填写正文。', node.line)
    if (rule.body === 'forbidden' && result.body) report.error('BODY_FORBIDDEN', '此处禁止正文', '删除正文或将它移至允许的位置。', node.line)

    const properties = new Map<string, Value[]>()
    const counts = new Map<string, number>()
    for (const { name, value, line } of node.attributes) {
      if (!value || (isRoot && reserved.some(key => key === name))) continue
      if (!rule.attributes.includes(name)) {
        report.error('ATTRIBUTE_NOT_ALLOWED', `此处不允许属性「${name}」`, '删除该属性或移到模板允许的位置。', line)
        continue
      }
      const definition = schema.attributes[name]
      const count = (counts.get(name) ?? 0) + 1
      counts.set(name, count)
      if (count > definition.max) report.error('ATTRIBUTE_MAX', `属性「${name}」最多出现 ${definition.max} 次`, '删除多余的属性行。', line)
      const converted = convertValue(value, definition)
      if (converted === undefined || !allowedValue(converted, definition)) {
        report.error('ATTRIBUTE_VALUE', `属性「${name}」的值不符合模板定义`,
          `填写 ${definition.type} 类型且符合枚举或数值范围的值。`, line)
        continue
      }
      if (definition.type === 'reference' && context.referenceExists?.(name, converted as string, context.file) === false) {
        report.error('REFERENCE_MISSING', `找不到引用「${converted}」`, '检查引用目标标识。', line)
      }
      const values = properties.get(name) ?? []
      values.push(converted)
      properties.set(name, values)
    }
    for (const name of rule.attributes) {
      const definition = schema.attributes[name]
      if ((counts.get(name) ?? 0) < definition.min) {
        report.error('ATTRIBUTE_MIN', `属性「${name}」至少需要填写 ${definition.min} 次`, '补齐该属性的有效值。', node.line)
      }
    }
    if (properties.size) result.attributes = Object.fromEntries([...properties].map(([name, values]) =>
      [name, schema.attributes[name].max === 1 ? values[0] : values]))

    const children: DocumentNode[] = []
    const seen = new Map<string, number>()
    let previousIndex = -1
    for (const child of node.children) {
      if (child.invalid) continue
      const index = rule.children.indexOf(child.type)
      if (index < 0 || !own(schema.nodes, child.type)) {
        report.error('NODE_NOT_ALLOWED', `此处不允许节点「${child.type}」`, '检查节点名称、标题层级和父节点。', child.line)
        continue
      }
      const definition = schema.nodes[child.type]
      const count = (seen.get(child.type) ?? 0) + 1
      seen.set(child.type, count)
      if (rule.ordered && index < previousIndex) {
        report.error('NODE_ORDER', `节点「${child.type}」顺序错误`, `按 ${rule.children.join('、')} 的顺序排列。`, child.line)
      }
      previousIndex = Math.max(index, previousIndex)
      if (count > definition.max) report.error('NODE_MAX', `「${child.type}」最多出现 ${definition.max} 次`, '删除多余节点。', child.line)
      if (!child.invalidNumber && definition.numbered && child.number !== count) {
        report.error('NODE_NUMBER', `「${child.type}」在当前父节点下应编号为 ${count}`,
          '将同一父节点下同类型节点按出现顺序从 1 重新连续编号。', child.line)
      }
      if (!child.invalidNumber && !definition.numbered && child.number !== undefined) {
        report.error('NUMBER_FORBIDDEN', `「${child.type}」不允许编号`, '删除控制标题中的冒号和编号。', child.line)
      }
      if (definition.title === 'required' && !child.title) report.error('TITLE_REQUIRED', `「${child.type}」缺少名称`, '在结束花括号后填写名称。', child.line)
      if (definition.title === 'forbidden' && child.title) report.error('TITLE_FORBIDDEN', `「${child.type}」禁止名称`, '删除结束花括号后的名称。', child.line)
      children.push({
        type: child.type,
        ...(child.number !== undefined ? { number: child.number } : {}),
        ...(child.title ? { title: child.title } : {}),
        ...validate(child, definition),
      })
    }
    if (!node.children.some(child => child.invalid)) {
      for (const type of rule.children) {
        if ((seen.get(type) ?? 0) < schema.nodes[type].min) {
          report.error('NODE_MIN', `「${type}」至少需要 ${schema.nodes[type].min} 个节点`, '在此对象下补齐节点。', node.line)
        }
      }
    }
    if (children.length) result.children = children
    return result
  }
  return report.result({ template: schema.template.id, version: schema.template.version, ...validate(root, schema.document, true) })
}
