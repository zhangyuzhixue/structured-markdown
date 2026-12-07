import { checkMarkdown, trimBody } from './markdown.js'
import type { CheckContext, DocumentData, DocumentNode } from './markdown.js'
import { own, record, reporter, singleLine, valueMatches } from './schema.js'
import type { Bounds, Container, Result, Schema, Value } from './schema.js'

export { parseSchema } from './schema.js'
export { checkMarkdown } from './markdown.js'
export type { CheckContext, DocumentData, DocumentNode } from './markdown.js'
export type { Diagnostic, Result, Schema } from './schema.js'

function controls(name: string, values: Value[]) {
  return values.map(value => `{${name}: ${value}}`).join('\n')
}
const heading = (depth: number, type: string, number?: number, title?: string) =>
  `${'#'.repeat(depth)} {${type}${number === undefined ? '' : `:${number}`}}${title ? ` ${title}` : ''}`

export function blankTemplate(schema: Schema): string {
  const count = (rule: Bounds) => Math.min(rule.max, Math.max(1, rule.min))
  function sections(rule: Container, depth: number, headers: string[]): string[] {
    const attributes = rule.attributes.flatMap(name => Array.from({ length: count(schema.attributes[name]) }, () => `{${name}: }`))
    const blocks = [[...headers, ...attributes].join('\n')]
    for (const name of rule.children) {
      const child = schema.nodes[name]
      for (let number = 1; number <= count(child); number++) {
        blocks.push(heading(depth, name, child.numbered ? number : undefined), ...sections(child, depth + 1, []))
      }
    }
    return blocks
  }
  return sections(schema.document, 1, [
    controls('模板', [schema.template.id]), controls('版本', [schema.template.version]),
  ]).filter(Boolean).join('\n\n') + '\n'
}

function render(data: DocumentData): string {
  const blocks = [controls('模板', [data.template]) + '\n' + controls('版本', [data.version])]
  function append(node: DocumentData | DocumentNode, depth: number) {
    if ('type' in node) blocks.push(heading(depth, node.type, node.number, node.title))
    const attributes = Object.entries(node.attributes ?? {}).map(([name, value]) =>
      controls(name, Array.isArray(value) ? value : [value])).join('\n')
    if (attributes) {
      if (depth === 0) blocks[0] += '\n' + attributes
      else blocks.push(attributes)
    }
    if (node.body) blocks.push(node.body)
    for (const child of node.children ?? []) append(child, depth + 1)
  }
  append(data, 0)
  return blocks.join('\n\n') + '\n'
}

export function generateMarkdown(input: unknown, schema: Schema, context: CheckContext = {}): Result<string> {
  const report = reporter(context.file)
  const common = ['attributes', 'body', 'children']
  function issue(path: string, message: string, suggestion: string) {
    report.error('JSON_VALUE', `${path}：${message}`, suggestion, 1, 1, path)
  }
  function shape(value: unknown, path: string, depth: number): void {
    if (!record(value) || depth > 6) {
      issue(path, '对象无效或超过六级', '填写结构对象并检查 children 的深度。')
      return
    }
    const required = depth === 0 ? ['template', 'version'] : ['type']
    const options = depth ? ['number', 'title'] : []
    for (const key of Object.keys(value)) {
      if (![...required, ...options, ...common].includes(key)) issue(`${path}.${key}`, '未知字段', '删除未知字段。')
    }
    for (const key of required) {
      if (!own(value, key) || !singleLine(value[key]) || value[key] !== value[key].trim()) {
        issue(`${path}.${key}`, '缺少有效文本', '填写非空单行文本。')
      }
    }
    if (depth && typeof value.type === 'string' && !own(schema.nodes, value.type)) {
      issue(`${path}.type`, '未知节点类型', '使用模板中声明的节点类型。')
    }
    if (own(value, 'number') && (!Number.isSafeInteger(value.number) || (value.number as number) < 1)) {
      issue(`${path}.number`, '编号须为正安全整数', '使用从 1 开始的连续整数。')
    }
    if (own(value, 'title') && (!singleLine(value.title) || value.title.trim() !== value.title)) {
      issue(`${path}.title`, '名称须为无边界空白的非空单行文本', '填写名称或省略该字段。')
    }
    if (own(value, 'body') && (typeof value.body !== 'string' || !value.body.trim())) {
      issue(`${path}.body`, '正文须为非空文本', '填写 Markdown 正文或省略该字段。')
    }
    if (own(value, 'attributes')) {
      if (!record(value.attributes) || !Object.keys(value.attributes).length) {
        issue(`${path}.attributes`, '属性须为非空对象', '填写业务属性或省略该字段。')
      } else for (const [name, entry] of Object.entries(value.attributes)) {
        const rule = schema.attributes[name]
        const values = Array.isArray(entry) ? entry : [entry]
        if (!rule || rule.max === 0 || Array.isArray(entry) === (rule.max === 1) || !values.length ||
          !values.every(item => valueMatches(item, rule.type) && (typeof item !== 'string' || item === item.trim()))) {
          issue(`${path}.attributes[${JSON.stringify(name)}]`, '属性类型或单值／多值形态错误', '按 TOML 属性类型填写，max 为 1 时使用单值，其余使用数组。')
        }
      }
    }
    if (own(value, 'children')) {
      if (!Array.isArray(value.children) || !value.children.length) {
        issue(`${path}.children`, '子节点须为非空数组', '填写子节点或省略该字段。')
      } else {
        for (let index = 0; index < value.children.length; index++) shape(value.children[index], `${path}.children[${index}]`, depth + 1)
      }
    }
  }

  shape(input, '$', 0)
  if (report.diagnostics.length) return { diagnostics: report.diagnostics }
  const data = input as DocumentData
  const output = render(data)
  const checked = checkMarkdown(output, schema, context)
  if (!checked.data) {
    return { diagnostics: checked.diagnostics.map(diagnostic => ({
      ...diagnostic,
      message: `生成的 Markdown 第 ${diagnostic.line} 行：${diagnostic.message}`,
      line: 1,
      column: 1,
      path: '$',
    })) }
  }

  function compare(expected: DocumentData | DocumentNode, actual: DocumentData | DocumentNode, path: string) {
    if (expected.body !== undefined && trimBody(expected.body) !== actual.body || expected.body === undefined && actual.body !== undefined) {
      issue(`${path}.body`, '正文无法原样写入结构化 Markdown', '转义正文中的控制标题或控制属性，并闭合代码或公式块。')
    }
    for (const key of ['type', 'number', 'title'] as const) {
      if ((expected as DocumentNode)[key] !== (actual as DocumentNode)[key]) {
        issue(`${path}.${key}`, '生成后结构字段发生变化', '修改控制字段，使其可写入 Markdown。')
      }
    }
    const names = Object.keys(expected.attributes ?? {})
    if (names.length !== Object.keys(actual.attributes ?? {}).length || names.some(name =>
      JSON.stringify(expected.attributes?.[name]) !== JSON.stringify(actual.attributes?.[name]))) {
      issue(`${path}.attributes`, '生成后属性值发生变化', '检查属性是否可用单行控制语法表示。')
    }
    const children = expected.children ?? []
    if (children.length !== (actual.children?.length ?? 0)) {
      issue(`${path}.children`, '生成后子节点数量发生变化', '转义正文中的控制标题并闭合代码或公式块。')
    } else children.forEach((child, index) => compare(child, actual.children![index], `${path}.children[${index}]`))
  }
  compare(data, checked.data, '$')
  return report.result(output)
}
