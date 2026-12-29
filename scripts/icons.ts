import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const source = resolve(root, 'public/favicon.svg')
const chrome = process.env.CHROME_PATH || 'google-chrome'

const outputs = [
  { file: 'favicon-32.png', size: 32 },
  { file: 'apple-touch-icon.png', size: 180 },
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-512.png', size: 512 },
] as const

function page(size: number, svg: string): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; width: ${size}px; height: ${size}px; overflow: hidden; background: #0E1B38; }
      img { display: block; width: ${size}px; height: ${size}px; }
    </style>
  </head>
  <body>
    <img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${size}" height="${size}" alt="" />
  </body>
</html>`
}

function runChrome(args: string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(chrome, args, { stdio: 'ignore' })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
    }, 8000)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('exit', () => {
      clearTimeout(timer)
      resolvePromise()
    })
  })
}

async function render(size: number, dest: string, svg: string, work: string) {
  const htmlPath = join(work, `icon-${size}.html`)
  const shotPath = join(work, `icon-${size}.png`)
  writeFileSync(htmlPath, page(size, svg))
  await runChrome([
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    `--window-size=${size},${size}`,
    `--screenshot=${shotPath}`,
    `file://${htmlPath}`,
  ])
  if (!existsSync(shotPath)) throw new Error(`Chrome did not write ${shotPath}`)
  writeFileSync(dest, readFileSync(shotPath))
}

const svg = readFileSync(source, 'utf8')
const work = mkdtempSync(join(tmpdir(), 'talos-icons-'))
try {
  for (const output of outputs) {
    const dest = resolve(root, 'public', output.file)
    await render(output.size, dest, svg, work)
    console.log(`wrote ${output.file} (${output.size}x${output.size})`)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
