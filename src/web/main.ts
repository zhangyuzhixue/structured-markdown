import { checkMarkdown, parseSchema } from '../core/index.js'
import type { Diagnostic, Schema } from '../core/index.js'
import './style.css'

const status = document.querySelector<HTMLParagraphElement>('#schema-status')!
const downloads = document.querySelector<HTMLElement>('#downloads')!
const input = document.querySelector<HTMLInputElement>('#files')!
const drop = document.querySelector<HTMLElement>('#drop')!
const checkStatus = document.querySelector<HTMLParagraphElement>('#check-status')!
const results = document.querySelector<HTMLElement>('#results')!
let schema: Schema | undefined
let batch = 0

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}

function showDiagnostic(diagnostic: Diagnostic) {
  const item = element('li')
  item.append(element('strong', `第 ${diagnostic.line} 行，第 ${diagnostic.column} 列 · ${diagnostic.message}`))
  if (diagnostic.source !== undefined) item.append(element('pre', diagnostic.source))
  item.append(element('p', diagnostic.suggestion))
  return item
}

async function loadSchema() {
  try {
    const response = await fetch(new URL('./schema.toml', document.baseURI), { cache: 'no-cache' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const checked = parseSchema(await response.text(), 'schema.toml')
    if (!checked.data) {
      const issues = element('ul')
      issues.append(...checked.diagnostics.map(showDiagnostic))
      status.after(issues)
      throw new Error('规则文件存在错误。')
    }
    schema = checked.data
    status.textContent = `${schema.template.name} · 版本 ${schema.template.version}`
    downloads.hidden = false
    input.disabled = false
  } catch (error) {
    status.textContent = `无法加载模板，文件检查暂不可用。${(error as Error).message}`
    status.classList.add('failure')
  }
}

async function checkFiles(files: File[]) {
  if (!schema || !files.length) return
  const rules = schema
  const current = ++batch
  results.replaceChildren()
  checkStatus.textContent = `正在检查 ${files.length} 个文件…`
  let passed = 0
  for (const file of files) {
    const card = element('article')
    card.append(element('h3', file.name))
    try {
      if (!/\.md$/iu.test(file.name)) throw new Error('请选择扩展名为 .md 的文件。')
      const data = await file.text()
      if (current !== batch) return
      const checked = checkMarkdown(data, rules, { file: file.name })
      if (checked.data) passed++
      card.className = checked.data ? 'result success' : 'result failure'
      const count = checked.diagnostics.filter(item => item.severity === 'error').length
      card.append(element('p', checked.data ? '检查通过' : `检查未通过 · ${count} 个错误`))
      if (checked.diagnostics.length) {
        const issues = element('ul')
        issues.append(...checked.diagnostics.map(showDiagnostic))
        card.append(issues)
      }
    } catch (error) {
      if (current !== batch) return
      card.className = 'result failure'
      card.append(element('p', `无法检查文件。${(error as Error).message}`))
    }
    results.append(card)
  }
  checkStatus.textContent = `已检查 ${files.length} 个文件，${passed} 个通过，${files.length - passed} 个未通过。`
}

input.addEventListener('change', () => {
  const files = Array.from(input.files ?? [])
  input.value = ''
  void checkFiles(files)
})
for (const name of ['dragover', 'drop'] as const) {
  document.addEventListener(name, event => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
  })
}
drop.addEventListener('dragover', event => {
  event.preventDefault()
  if (schema) drop.classList.add('dragging')
})
drop.addEventListener('dragleave', () => drop.classList.remove('dragging'))
drop.addEventListener('drop', event => {
  event.preventDefault()
  drop.classList.remove('dragging')
  void checkFiles(Array.from(event.dataTransfer?.files ?? []))
})

void loadSchema()
