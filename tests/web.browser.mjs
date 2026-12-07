import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { createServer as createVite } from 'vite'

const root = resolve('dist/web')
const prefix = '/tools/structured-markdown/'
const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }
const files = ['examples/valid.md', 'examples/invalid.md']

test('Chromium 实测开发入口、静态子路径、下载、批量选择、拖放及模板故障', async t => {
  const browser = await chromium.launch({
    executablePath: process.env.SMD_CHROMIUM ?? '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox'],
  })
  t.after(() => browser.close())
  const vite = await createVite({ configFile: 'vite.config.ts', server: { port: 0, host: '127.0.0.1' } })
  await vite.listen()
  t.after(() => vite.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 750 } })
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const devPort = vite.httpServer.address().port
  await page.goto(`http://127.0.0.1:${devPort}/`)
  await page.getByText(/教学笔记.*版本 1\.0\.0/u).waitFor()
  await page.locator('#files').setInputFiles(files[0])
  await page.getByText('检查通过', { exact: true }).waitFor()

  const server = createServer(async (request, response) => {
    const path = request.url
    if (!path?.startsWith(prefix)) {
      response.writeHead(404).end()
      return
    }
    const file = resolve(root, path.slice(prefix.length) || 'index.html')
    if (!file.startsWith(root + sep)) {
      response.writeHead(404).end()
      return
    }
    try {
      const body = await readFile(file)
      response.writeHead(200, { 'content-type': contentTypes[extname(file)] ?? 'text/plain; charset=utf-8' }).end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const address = `http://127.0.0.1:${server.address().port}${prefix}`
  await page.goto(address)
  await page.getByText(/教学笔记.*版本 1\.0\.0/u).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  for (const [label, file] of [['下载 Markdown 模板', 'template.md'], ['下载完整示例', 'example.md']]) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: label }).click()])
    assert.equal(download.suggestedFilename(), file)
    assert.deepEqual(await readFile(await download.path()), await readFile('dist/web/' + file))
  }

  const requests = []
  page.on('request', request => requests.push({ method: request.method(), url: request.url() }))
  await page.context().setOffline(true)
  await page.locator('#files').setInputFiles(files)
  await page.getByText(/已检查 2 个文件，1 个通过，1 个未通过/u).waitFor()
  await page.getByText(/第 2 行，第 1 列.*版本/u).waitFor()
  const markdown = await readFile(files[0], 'utf8')
  const dataTransfer = await page.evaluateHandle(text => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([text], 'dragged.md', { type: 'text/markdown' }))
    return transfer
  }, markdown)
  await page.locator('#drop').dispatchEvent('drop', { dataTransfer })
  await page.getByText('dragged.md').waitFor()
  await page.getByText(/已检查 1 个文件，1 个通过/u).waitFor()
  assert.deepEqual(requests, [])
  assert.deepEqual(pageErrors, [])
  await page.context().setOffline(false)

  for (const failure of [{ status: 404 }, { status: 200, body: '[template]' }]) {
    await page.route('**/schema.toml', route => route.fulfill(failure))
    await page.reload()
    await page.getByText(/无法加载模板/u).waitFor()
    assert.equal(await page.locator('#files').isDisabled(), true)
    assert.equal(await page.getByRole('link', { name: '下载 Markdown 模板' }).isVisible(), false)
    assert.equal(await page.getByText('检查通过', { exact: true }).count(), 0)
    await page.unroute('**/schema.toml')
  }
})
