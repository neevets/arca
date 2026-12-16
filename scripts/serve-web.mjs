// Serves dist-web/ with the headers from vercel.json, so the browser tests run under the
// same Content-Security-Policy as the deployed site. Usage: node scripts/serve-web.mjs <port>
import { createServer } from 'node:http'
import { readFileSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'

const root = join(import.meta.dirname, '..', 'dist-web')
const config = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'vercel.json'), 'utf8'))
const port = Number(process.argv[2] ?? 4174)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}

function headersFor(path) {
  const out = {}
  for (const rule of config.headers) {
    const pattern = new RegExp(`^${rule.source.replace('(.*)', '.*')}$`)
    if (pattern.test(path)) for (const h of rule.headers) out[h.key] = h.value
  }
  return out
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  let file = normalize(join(root, path))
  if (!file.startsWith(root)) {
    res.writeHead(403).end()
    return
  }
  try {
    if (statSync(file).isDirectory()) file = join(file, 'index.html')
  } catch {
    file = join(root, 'index.html')
  }
  res.writeHead(200, {
    'Content-Type': types[extname(file)] ?? 'application/octet-stream',
    ...headersFor(path),
  })
  res.end(readFileSync(file))
}).listen(port, () => console.log(`listening on http://localhost:${port}`))
