import { parse } from 'smol-toml'

export type Value = string | number | boolean
export type Mode = 'optional' | 'required' | 'forbidden'
export interface Container {
  children: string[]
  attributes: string[]
  ordered: boolean
  body: Mode
}
export interface Bounds { min: number; max: number }
export interface NodeRule extends Container, Bounds {
  numbered: boolean
  title: Mode
}
export interface AttributeRule extends Bounds {
  type: 'string' | 'reference' | 'integer' | 'number' | 'boolean'
  enum?: Value[]
  min_value?: number
  max_value?: number
}
export interface Schema {
  template: { id: string; name: string; version: string; schema_version: 1; description?: string }
  document: Container
  nodes: Record<string, NodeRule>
  attributes: Record<string, AttributeRule>
}
export interface Diagnostic {
  severity: 'error' | 'warning'
  code: string
  file?: string
  line: number
  column: number
  source?: string
  path?: string
  message: string
  suggestion: string
}
export interface Result<T> { data?: T; diagnostics: Diagnostic[] }
export const own = (object: object, key: string) => Object.hasOwn(object, key)
export const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))

export const reserved = ['模板', '版本'] as const
export const validName = (name: string) => name.length > 0 && name === name.trim() && !/[{}｛｝:：\r\n]/u.test(name)
export const singleLine = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && !/[\r\n]/u.test(value)
export const valueMatches = (value: unknown, type: AttributeRule['type']): value is Value => {
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'integer') return Number.isSafeInteger(value)
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  return singleLine(value)
}

export function reporter(file?: string, source?: string) {
  const diagnostics: Diagnostic[] = []
  const lines = source?.split(/\r\n|\n|\r/u)
  return {
    diagnostics,
    error(code: string, message: string, suggestion: string, line = 1, column = 1, path?: string) {
      diagnostics.push({ severity: 'error', code, file, line, column, source: lines?.[line - 1], path, message, suggestion })
    },
    result<T>(data: T): Result<T> {
      return diagnostics.some(item => item.severity === 'error') ? { diagnostics } : { data, diagnostics }
    },
  }
}

export function parseSchema(source: string, file?: string): Result<Schema> {
  const report = reporter(file, source)
  const lines = source.split(/\r\n|\n|\r/u)
  const locations = new Map<string, number>()
  let table = ''
  for (const [index, line] of lines.entries()) {
    const header = line.match(/^\s*\[\s*(.*?)\s*\]\s*(?:#.*)?$/u)
    if (header) {
      table = header[1].replace(/(?:^|\.)(?:"([^"]*)"|'([^']*)'|([^\.]+))/gu,
        (match, double, single, bare) => (match.startsWith('.') ? '.' : '') + (double ?? single ?? bare).trim())
      locations.set(table, index + 1)
    }
    const key = line.match(/^\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*=/u)
    if (key) locations.set([table, key[1] ?? key[2] ?? key[3]].filter(Boolean).join('.'), index + 1)
  }

  function issue(path: string, message: string, suggestion: string) {
    let ancestor = path
    while (ancestor && !locations.has(ancestor)) ancestor = ancestor.split('.').slice(0, -1).join('.')
    report.error('SCHEMA_RULE', `${path}：${message}`, suggestion, locations.get(ancestor) ?? 1, 1, path)
  }

  let raw: unknown
  try {
    raw = parse(source)
  } catch (error) {
    const syntax = error as { message: string; line?: number; column?: number }
    report.error('TOML_SYNTAX', syntax.message, '修正此处的 TOML 语法。', syntax.line, syntax.column)
    return { diagnostics: report.diagnostics }
  }

  function object(value: unknown, path: string, keys?: string[]) {
    if (!record(value)) {
      issue(path, '应为 TOML 表', '用表或内联表配置此项。')
      return {}
    }
    for (const key of Object.keys(value)) {
      if (keys && !keys.includes(key)) issue(path ? `${path}.${key}` : key, '未知字段', '删除未知字段或更正名称。')
    }
    return value
  }

  function bound(value: unknown, fallback: number, path: string) {
    if (value === undefined) return fallback
    if (Number.isSafeInteger(value) && (value as number) >= 0) return value as number
    issue(path, '必须是非负安全整数', '填写非负整数。')
    return fallback
  }

  function bounds(obj: Record<string, unknown>, path: string): Bounds {
    const min = bound(obj.min, 0, `${path}.min`)
    const max = bound(obj.max, Infinity, `${path}.max`)
    if (min > max) issue(`${path}.max`, 'max 小于 min', '将 max 设为大于或等于 min。')
    return { min, max }
  }

  function mode(value: unknown, path: string): Mode {
    if (value === undefined) return 'optional'
    if (value === 'required' || value === 'optional' || value === 'forbidden') return value
    issue(path, '未知内容约束', '使用 required、optional 或 forbidden。')
    return 'optional'
  }

  function flag(value: unknown, path: string) {
    if (value === undefined || typeof value === 'boolean') return value ?? false
    issue(path, '必须是布尔值', '使用 true 或 false。')
    return false
  }

  function names(value: unknown, path: string): string[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && validName(item))) {
      issue(path, '必须是控制名称组成的数组', '填写有效名称，例如 ["章节"]。')
      return []
    }
    const distinct = [...new Set<string>(value)]
    if (distinct.length !== value.length) issue(path, '包含重复关系', '每个名称仅保留一次。')
    return distinct
  }

  function container(obj: Record<string, unknown>, path: string): Container {
    return {
      children: names(obj.children, `${path}.children`),
      attributes: names(obj.attributes, `${path}.attributes`),
      ordered: flag(obj.ordered, `${path}.ordered`),
      body: mode(obj.body, `${path}.body`),
    }
  }

  const root = object(raw, '', ['template', 'document', 'nodes', 'attributes'])
  const metadata = object(root.template, 'template', ['id', 'name', 'version', 'schema_version', 'description'])
  for (const field of ['id', 'name', 'version'] as const) {
    if (!singleLine(metadata[field]) || metadata[field] !== metadata[field].trim()) {
      issue(`template.${field}`, '必须是非空单行文本且无边界空白', '填写有效的模板元数据。')
    }
  }
  if (metadata.schema_version !== 1) issue('template.schema_version', '不支持此规范版本', '使用 schema_version = 1。')
  if (metadata.description !== undefined && typeof metadata.description !== 'string') {
    issue('template.description', '说明必须是文本', '填写字符串或删除该字段。')
  }
  const containerKeys = ['children', 'attributes', 'ordered', 'body']
  const document = container(object(root.document, 'document', containerKeys), 'document')
  const nodes: Schema['nodes'] = Object.create(null)
  const attributes: Schema['attributes'] = Object.create(null)
  for (const [name, value] of Object.entries(object(root.nodes ?? {}, 'nodes'))) {
    const path = `nodes.${name}`
    if (!validName(name)) issue(path, '节点名称无法用于控制语法', '删除边界空白及花括号、冒号和换行。')
    const obj = object(value, path, [...containerKeys, 'min', 'max', 'title', 'numbered'])
    nodes[name] = {
      ...bounds(obj, path), ...container(obj, path),
      title: mode(obj.title, `${path}.title`), numbered: flag(obj.numbered, `${path}.numbered`),
    }
  }
  for (const [name, value] of Object.entries(object(root.attributes ?? {}, 'attributes'))) {
    const path = `attributes.${name}`
    if (!validName(name) || reserved.some(key => key === name)) issue(path, '属性名称无效或保留', '使用其他有效控制名称。')
    const obj = object(value, path, ['type', 'min', 'max', 'enum', 'min_value', 'max_value'])
    const type = obj.type as AttributeRule['type']
    if (!['string', 'integer', 'number', 'boolean', 'reference'].includes(type)) {
      issue(`${path}.type`, '未知属性类型', '使用 string、integer、number、boolean 或 reference。')
    }
    const rule: AttributeRule = { ...bounds(obj, path), type }
    for (const key of ['min_value', 'max_value'] as const) {
      if (obj[key] === undefined) continue
      if ((type === 'integer' || type === 'number') && valueMatches(obj[key], type)) rule[key] = obj[key] as number
      else issue(`${path}.${key}`, '取值范围与属性类型不符', '为数值属性填写对应类型的有限值。')
    }
    if ((rule.min_value ?? -Infinity) > (rule.max_value ?? Infinity)) {
      issue(`${path}.max_value`, '数值上限低于下限', '调整数值范围。')
    }
    if (obj.enum !== undefined) {
      const values = obj.enum
      if (!Array.isArray(values) || !values.length || new Set(values).size !== values.length ||
        !values.every(item => valueMatches(item, type) && allowedValue(item, rule) &&
          (typeof item !== 'string' || item === item.trim()))) {
        issue(`${path}.enum`, '枚举须包含互不重复且符合属性类型和范围的值', '检查枚举元素的类型、边界和重复值。')
      } else rule.enum = values
    }
    attributes[name] = rule
  }

  for (const [path, rule] of [['document', document], ...Object.entries(nodes).map(([name, rule]) =>
    [`nodes.${name}`, rule] as const)] as [string, Container][]) {
    for (const key of ['children', 'attributes'] as const) {
      const definitions = key === 'children' ? nodes : attributes
      for (const name of rule[key]) {
        if (!own(definitions, name)) issue(`${path}.${key}`, `未定义的关系「${name}」`, '声明该名称或从关系列表删除。')
      }
    }
  }

  const active = new Set<string>()
  const depths = new Map<string, number>()
  function depth(name: string): number {
    if (!own(nodes, name)) return 0
    if (active.has(name)) {
      issue(`nodes.${name}.children`, '节点包含关系存在循环', '删除循环关系。')
      return 0
    }
    const known = depths.get(name)
    if (known !== undefined) return known
    active.add(name)
    let height = 1
    for (const child of nodes[name].children) height = Math.max(height, 1 + depth(child))
    if (height > 6) issue(`nodes.${name}.children`, '结构深度超过六级', '缩短节点包含路径。')
    active.delete(name)
    depths.set(name, height)
    return height
  }
  for (const name of Object.keys(nodes)) depth(name)
  return report.result({ template: metadata as Schema['template'], document, nodes, attributes })
}

export function allowedValue(value: Value, rule: AttributeRule) {
  return (!rule.enum || rule.enum.includes(value)) &&
    (typeof value !== 'number' || (value >= (rule.min_value ?? -Infinity) && value <= (rule.max_value ?? Infinity)))
}
