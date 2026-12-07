import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseSchema, checkMarkdown, generateMarkdown, blankTemplate } from '../dist/cli/index.js'

const file = (name) => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8')
const toml = file('schema.toml')
const schema = parseSchema(toml).data
const valid = file('valid.md')
const sample = JSON.parse(file('example.json'))
const codes = result => result.diagnostics.map(item => item.code)

test('TOML 校验定位语法和规则错误', () => {
  assert.ok(schema)
  const syntax = parseSchema('[template]\nid = [', 'invalid.toml').diagnostics[0]
  assert.equal(syntax.code, 'TOML_SYNTAX')
  assert.equal(syntax.line, 2)
  assert.equal(syntax.file, 'invalid.toml')
  for (const [from, to, path] of [
    ['schema_version = 1', 'schema_version = 2', 'template.schema_version'],
    ['children = ["提示"]', 'children = ["活动"]', 'nodes.活动.children'],
    ['children = ["介绍", "活动"]', 'children = ["介绍", "介绍", "无"]', 'document.children'],
    ['max_value = 60', 'max_value = -1', 'attributes.时长.max_value'],
    ['min = 1\nmax = 1', 'min = 2\nmax = 1', 'nodes.介绍.max'],
    ['type = "reference"', 'type = "reference"\nunknown = true', 'attributes.关联知识.unknown'],
  ]) {
    const bad = parseSchema(toml.replace(from, to), 'bad.toml')
    assert.equal(bad.data, undefined)
    const diagnostic = bad.diagnostics.find(entry => entry.path === path)
    assert.ok(diagnostic?.line > 1, path)
    assert.ok(diagnostic.source)
  }
  const deep = toml + Array.from({ length: 7 }, (_, i) => `\n[nodes.n${i}]\nchildren = ${i < 6 ? `["n${i + 1}"]` : '[]'}\n`).join('')
  assert.ok(parseSchema(deep).diagnostics.some(item => item.message.includes('六级')))
})

test('合法夹具、JSON 生成及双向往返', () => {
  assert.deepEqual(checkMarkdown(valid, schema).data, sample)
  assert.deepEqual(checkMarkdown('\uFEFF' + valid, schema).data, sample)
  assert.equal(generateMarkdown(sample, schema).data, valid)
  const markdown = valid.replace('# {活动:1}', '# ｛ 活动：１ ｝')
    .replace('{时长: 0}', '｛ 时长 ： 0 ｝')
    .replace('{已审核: false}', '{已审核: 否}')
    .replace('{课程: 基础数学}', '{课程: 基础数学：第:一章}')
  const first = checkMarkdown(markdown, schema)
  assert.equal(first.data.attributes.课程, '基础数学：第:一章')
  assert.equal(first.data.attributes.已审核, false)
  assert.equal(first.data.children[1].attributes.时长, 0)
  assert.deepEqual(checkMarkdown(generateMarkdown(first.data, schema).data, schema).data, first.data)
})

test('保留正文、普通标题、表格、代码、引用、转义及公式', () => {
  const body = [
    '    {时长: 99}',
    '## 普通标题',
    '\\{时长: 99}',
    '```md\n# {活动:100}\n{时长: 99}\n$\n```',
    '> # {活动:9}\n> {时长: 99}\n> $$\n> x^2\n> $$',
    '`{时长: 99}`、美元 \\$12 和 $\\frac{1}{2}$。  ',
  ].join('\r\n\r\n')
  const doc = valid.replace(sample.children[0].body, () => body)
  const checked = checkMarkdown(doc, schema)
  assert.deepEqual(checked.diagnostics, [])
  assert.equal(checked.data.children[0].body, body)
  assert.equal(checked.data.children[1].body, sample.children[1].body)
  assert.deepEqual(checkMarkdown(generateMarkdown(checked.data, schema).data, schema).data, checked.data)
})

test('非法文档阻止导出并给出位置和建议', () => {
  const checked = checkMarkdown(file('invalid.md'), schema, { file: 'invalid.md' })
  assert.equal(checked.data, undefined)
  for (const code of ['MATH_RENDER', 'NODE_NUMBER', 'LEVEL_JUMP', 'ATTRIBUTE_MIN', 'ATTRIBUTE_VALUE', 'TEMPLATE_VERSION', 'TITLE_REQUIRED']) {
    const issue = checked.diagnostics.find(item => item.code === code)
    assert.ok(issue?.line && issue.source && issue.suggestion, code)
    assert.equal(issue.file, 'invalid.md')
  }
  assert.ok(codes(checkMarkdown(valid.replace('学习认识直角三角形。', '价格 $12'), schema)).includes('MATH_DELIMITER'))
  assert.ok(codes(checkMarkdown(valid.replace('学习认识直角三角形。', '公式 \\(x\\)'), schema)).includes('MATH_DELIMITER'))
  assert.ok(codes(checkMarkdown(valid.replace('学习认识直角三角形。', '跳转到 [[知识]]'), schema)).includes('WIKILINK'))
  assert.ok(codes(checkMarkdown(valid.replace('学习认识直角三角形。', '正文\n{课程: 晚了}'), schema)).includes('ATTRIBUTE_POSITION'))
  assert.ok(codes(checkMarkdown(valid.replace('# {活动:1}', '# {活动:0}'), schema)).includes('INVALID_NUMBER'))
})

test('资源与引用只在有明确上下文时报告不存在', () => {
  const markdown = valid.replace('学习认识直角三角形。', '见 ![图][t]。\n\n[t]: ./triangle.png')
  assert.ok(checkMarkdown(markdown, schema).data)
  assert.ok(checkMarkdown(markdown, schema, { referenceExists: () => undefined }).data)
  assert.deepEqual(codes(checkMarkdown(markdown, schema, {
    file: 'entry.md',
    referenceExists(attribute, value, fileName) {
      assert.deepEqual([attribute, value, fileName], ['关联知识', 'triangle', 'entry.md'])
      return false
    },
    resourceExists: url => url === './triangle.png' ? false : undefined,
  })).sort(), ['REFERENCE_MISSING', 'RESOURCE_MISSING'])
})

test('模板生成数量、禁用项目与 JSON 形态', () => {
  const richer = parseSchema(toml.replace('[nodes."提示"]\nmax = 1', '[nodes."提示"]\nmax = 0')
    .replace('[attributes."关联知识"]', '[attributes."关联知识"]\nmin = 2')).data
  const blank = blankTemplate(richer)
  assert.match(blank, /# \{活动:1\}/)
  assert.equal((blank.match(/\{关联知识: \}/gu) ?? []).length, 2)
  assert.doesNotMatch(blank, /\{提示\}/)
  assert.ok(codes(checkMarkdown(blank, richer)).includes('ATTRIBUTE_MIN'))
  for (const data of [
    { ...sample, children: [] },
    { ...sample, attributes: { 课程: ['基础数学'] } },
    { ...sample, attributes: { 课程: '基础数学', 已审核: 'false' } },
    { ...sample, body: '\n  ' },
    { ...sample, body: '## {活动:1}' },
    { ...sample, number: 1 },
  ]) {
    assert.equal(generateMarkdown(data, schema).data, undefined)
  }
})

test('文本属性中的 Markdown 定界符独立于正文', () => {
  const markdown = valid.replace('{课程: 基础数学}\n{已审核: false}', () =>
    '{课程: price $ ` 说明}\n{已审核: false}\n正文包含 $x$ 和 `代码`。')
  const checked = checkMarkdown(markdown, schema)
  assert.deepEqual(checked.diagnostics, [])
  assert.deepEqual(checked.data.attributes, { 课程: 'price $ ` 说明', 已审核: false })
  assert.equal(checked.data.body, '正文包含 $x$ 和 `代码`。')
})
