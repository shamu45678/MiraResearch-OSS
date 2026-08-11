#!/usr/bin/env node
/**
 * gen-sage-upgrade-code.js —— 对未过质量门的 SAGE 刊，从期刊主页提取 largecover 大图。
 * 读 scripts/out/sage-tasks.json（当前仍缺封面的 SAGE 刊，含 page 主页地址），
 * 跳过 scripts/out/sage-dl2/ 已有文件，生成 Playwright run_code 代码。
 * 产物代码：页内 fetch 主页 HTML → 抽 /cms/asset/... largecover → fetch 图片 → blob 下载到 sage-dl2/。
 * 用法：node scripts/gen-sage-upgrade-code.js [N]
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.resolve(__dirname, '..')
const TASKS = path.join(ROOT, 'scripts/out/sage-tasks.json')
const DL_DIR = path.join(ROOT, 'scripts/out/sage-dl2')
const CODE = path.join(ROOT, 'scripts/out/sage-upgrade-code.js')
const N = Number(process.argv[2]) || 200

fs.mkdirSync(DL_DIR, { recursive: true })
const all = JSON.parse(fs.readFileSync(TASKS, 'utf8'))
const have = new Set(fs.readdirSync(DL_DIR).map(f => f.replace(/\.(jpg|png)$/i, '')))
const remain = all.filter(t => t.page && !have.has(t.issn))
const batch = remain.slice(0, N).map(t => ({ issn: t.issn, page: t.page }))

const code = `async (page) => {
  const tasks = ${JSON.stringify(batch)}
  const outDir = ${JSON.stringify(DL_DIR.replace(/\\/g, '/') + '/')}
  const CONC = 5, WAVE_TIMEOUT = 30000, POLL = 400
  const pending = new Map() // blobUrl -> {issn, ext}
  const done = new Map()    // issn -> 'ok' | reason
  page.on('download', async (d) => {
    const t = pending.get(d.url())
    if (!t) return
    pending.delete(d.url())
    try { await d.saveAs(outDir + t.issn + '.' + t.ext); done.set(t.issn, 'ok') }
    catch (e) { done.set(t.issn, 'savefail:' + String(e).slice(0, 60)) }
  })
  const results = { ok: [], fail: [] }
  for (let i = 0; i < tasks.length; i += CONC) {
    const wave = tasks.slice(i, i + CONC)
    let fetched
    try {
      fetched = await page.evaluate(async (ts) => {
        return Promise.all(ts.map(async (t) => {
          try {
            const hr = await fetch(t.page, { credentials: 'include', redirect: 'follow' })
            if (!hr.ok) return { issn: t.issn, err: 'page:' + hr.status }
            const html = await hr.text()
            let m = html.match(/\\/cms\\/asset\\/[^"'\\s)]+\\.largecover\\.(?:png|jpe?g)/i)
              || html.match(/\\/cms\\/asset\\/[^"'\\s)]*cover[^"'\\s)]*\\.(?:png|jpe?g)/i)
            if (!m) return { issn: t.issn, err: 'no-cover-in-page' }
            const iu = new URL(m[0], 'https://journals.sagepub.com').href
            const res = await fetch(iu, { credentials: 'include' })
            const type = res.headers.get('content-type') || ''
            if (!res.ok || !type.startsWith('image/')) return { issn: t.issn, err: 'img:' + res.status + ':' + type.slice(0, 20) }
            const buf = await res.arrayBuffer()
            if (buf.byteLength < 3000) return { issn: t.issn, err: 'too-small:' + buf.byteLength }
            const ext = type.includes('png') ? 'png' : 'jpg'
            return { issn: t.issn, blobUrl: URL.createObjectURL(new Blob([buf], { type })), ext, bytes: buf.byteLength, src: iu }
          } catch (e) { return { issn: t.issn, err: 'fetch:' + String(e).slice(0, 50) } }
        }))
      }, wave)
    } catch (e) {
      for (const t of wave) results.fail.push(t.issn + ':evaluate:' + String(e).slice(0, 50))
      continue
    }
    const clickables = []
    for (const f of fetched) {
      if (f.err) { done.set(f.issn, f.err); continue }
      pending.set(f.blobUrl, { issn: f.issn, ext: f.ext })
      clickables.push(f.blobUrl)
    }
    if (clickables.length) {
      try {
        await page.evaluate((blobUrls) => {
          for (const b of blobUrls) {
            const a = document.createElement('a')
            a.href = b; a.download = 'c'
            document.body.appendChild(a); a.click(); a.remove()
          }
        }, clickables)
      } catch (e) {}
      let waited = 0
      while (waited < WAVE_TIMEOUT && wave.some(t => !done.has(t.issn))) {
        await page.waitForTimeout(POLL); waited += POLL
      }
      try { await page.evaluate((blobUrls) => { for (const b of blobUrls) URL.revokeObjectURL(b) }, clickables) } catch (e) {}
    }
    for (const t of wave) {
      if (!done.has(t.issn)) done.set(t.issn, 'timeout')
      const r = done.get(t.issn)
      if (r === 'ok') results.ok.push(t.issn)
      else results.fail.push(t.issn + ':' + r)
    }
  }
  return { ok: results.ok.length, fail: results.fail }
}`
fs.writeFileSync(CODE, code)
console.log(`待升级 ${remain.length} 本，本批 ${batch.length} 本 → ${path.relative(ROOT, CODE)}`)
