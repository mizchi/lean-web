import {createReadStream} from 'node:fs'
import {readFile, realpath, stat} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, sep} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {DIST, resolvePaths} from './paths.mjs'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.lean': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

export async function serveStatic(req, res, dist = DIST, transformHtml) {
  try {
    const [rawPath] = req.url.split('?', 1)
    const pathname = decodeURIComponent(rawPath)
    if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('\\') ||
        pathname.split('/').includes('..')) return res.writeHead(404).end()
    const file = await realpath(join(dist, pathname, pathname.endsWith('/') ? 'index.html' : ''))
    if (!file.startsWith(dist + sep)) return res.writeHead(404).end()
    const info = await stat(file)
    if (info.isDirectory() && !pathname.endsWith('/')) {
      const query = req.url.slice(rawPath.length)
      return res.writeHead(301, {Location: rawPath + '/' + query}).end()
    }
    if (!info.isFile()) return res.writeHead(404).end()
    if (transformHtml && extname(file) === '.html') {
      const html = transformHtml(await readFile(file, 'utf8'))
      res.writeHead(200, {
        'Content-Type': MIME['.html'], 'Content-Length': Buffer.byteLength(html), 'Cache-Control': 'no-store',
      })
      return res.end(req.method === 'HEAD' ? undefined : html)
    }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Content-Length': info.size,
    })
    if (req.method === 'HEAD') return res.end()
    await pipeline(createReadStream(file), res)
  } catch {
    if (!res.headersSent) res.writeHead(404).end()
  }
}

export function listenFromCLI(server) {
  server.listen(Number(process.argv[2] ?? 0), '127.0.0.1', () => {
    const {address, port} = server.address()
    console.log(`http://${address}:${port}/lean-web/`)
  })
}

if (import.meta.main) {
  const {dist} = resolvePaths()
  const server = createServer((req, res) => {
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, dist)
    res.writeHead(405, {Allow: 'GET, HEAD'}).end()
  })
  listenFromCLI(server)
}
