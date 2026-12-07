import { copyFile, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

await mkdir('public', { recursive: true })
const cli = 'dist/cli/smd.js'
const schema = 'examples/schema.toml'
await copyFile(schema, 'public/schema.toml')
await copyFile('examples/guide.html', 'public/guide.html')
execFileSync(process.execPath, [cli, 'template', schema, '-o', 'public/template.md', '--force'], { stdio: 'inherit' })
execFileSync(process.execPath, [cli, 'generate', 'examples/example.json', '--schema', schema, '-o', 'public/example.md', '--force'], { stdio: 'inherit' })
