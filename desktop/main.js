const { app, BrowserWindow } = require('electron')
const path = require('node:path')
const http = require('node:http')
const fs = require('node:fs')

const WEB_ROOT = path.join(__dirname, 'web')

const MIME = {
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
  const target = path.resolve(WEB_ROOT, clean || 'index.html')
  // 必须带分隔符比较，否则同前缀的兄弟目录（如 webXX）也会通过校验
  if (target !== WEB_ROOT && !target.startsWith(WEB_ROOT + path.sep)) return null
  return target
}

function startServer() {
  return new Promise((resolve, reject) => {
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
        file = path.join(WEB_ROOT, 'index.html')
      }
      const ext = path.extname(file).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      fs.createReadStream(file).pipe(res)
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

let mainWindow = null
let server = null

async function createWindow() {
  server = await startServer()
  const { port } = server.address()

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    autoHideMenuBar: true,
    title: 'MiraResearch',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.loadURL(`http://127.0.0.1:${port}/`)
  console.log(`[MiraResearch] local server on http://127.0.0.1:${port}/`)

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

app.whenReady().then(createWindow)

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

app.on('window-all-closed', () => {
  if (server) server.close()
  if (process.platform !== 'darwin') app.quit()
})
