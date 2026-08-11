const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const root = __dirname
const port = Number(process.env.PORT || process.argv[2] || 4173)

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.ico': 'image/x-icon'
}

function safeJoin(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '')
  const target = path.resolve(root, clean || 'index.html')
  // 必须带分隔符比较，否则同前缀的兄弟目录（如 webXX）也会通过校验
  if (target !== root && !target.startsWith(root + path.sep)) return null
  return target
}

const server = http.createServer((req, res) => {
  let file = safeJoin(req.url || '/')
  if (!file) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    file = path.join(file, 'index.html')
  }
  if (!fs.existsSync(file)) {
    if (path.extname(file)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not Found')
      return
    }
    file = path.join(root, 'index.html')
  }
  const ext = path.extname(file).toLowerCase()
  res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})

server.listen(port, '127.0.0.1', () => {
  console.log(`MiraResearch web is running at http://127.0.0.1:${port}/`)
})
