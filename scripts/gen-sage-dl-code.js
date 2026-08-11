#!/usr/bin/env node
/**
 * gen-sage-dl-code.js —— 生成供 Playwright run_code 执行的 SAGE 封面下载代码。
 * 读 scripts/out/sage-tasks.json，跳过 scripts/out/sage-dl/ 已有文件，
 * 取前 N 本（默认 200）嵌入代码 → scripts/out/sage-dl-code.js
 * 用法：node scripts/gen-sage-dl-code.js [N]
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.resolve(__dirname, '..')
const TASKS = path.join(ROOT, 'scripts/out/sage-tasks.json')
const DL_DIR = path.join(ROOT, 'scripts/out/sage-dl')
const CODE = path.join(ROOT, 'scripts/out/sage-dl-code.js')
const N = Number(process.argv[2]) || 200

fs.mkdirSync(DL_DIR, { recursive: true })
const all = JSON.parse(fs.readFileSync(TASKS, 'utf8'))
const have = new Set(fs.readdirSync(DL_DIR).map(f => f.replace(/\.(jpg|png)$/i, '')))
const fails = fs.existsSync(path.join(ROOT, 'scripts/out/sage-dl-fails.json'))
  ? new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/out/sage-dl-fails.json'), 'utf8')))
  : new Set()
const remain = all.filter(t => !have.has(t.issn) && !fails.has(t.issn))
const batch = remain.slice(0, N).map(t => ({ issn: t.issn, url: t.url }))

const code = `async (page) => {
  const tasks = ${JSON.stringify(batch)}
  const outDir = ${JSON.stringify(DL_DIR.replace(/\\/g, '/') + '/')}
  const CONC = 6, WAVE_TIMEOUT = 25000, POLL = 400
  const pending = new Map() // blobUrl -> issn
  const done = new Map()    // issn -> 'ok' | 'savefail...'
  page.on('download', async (d) => {
    const issn = pending.get(d.url())
    if (!issn) return
    pending.delete(d.url())
    try { await d.saveAs(outDir + issn + '.jpg'); done.set(issn, 'ok') }
    catch (e) { done.set(issn, 'savefail:' + String(e).slice(0, 60)) }
  })
  const results = { ok: [], fail: [] }
  for (let i = 0; i < tasks.length; i += CONC) {
    const wave = tasks.slice(i, i + CONC)
    let fetched
    try {
      // 页内并发 fetch → 仅图片响应转 blob URL（点击 blob 链接只会下载，绝不导航）
      fetched = await page.evaluate(async (urls) => {
        return Promise.all(urls.map(async (u) => {
          try {
            const res = await fetch(u, { credentials: 'include', redirect: 'follow' })
            const type = res.headers.get('content-type') || ''
            if (!res.ok || !type.startsWith('image/')) return { u, err: 'not-image:' + res.status + ':' + type.slice(0, 30) }
            const buf = await res.arrayBuffer()
            if (buf.byteLength < 3000) return { u, err: 'too-small:' + buf.byteLength }
            return { u, blobUrl: URL.createObjectURL(new Blob([buf], { type })), bytes: buf.byteLength }
          } catch (e) { return { u, err: 'fetch:' + String(e).slice(0, 50) } }
        }))
      }, wave.map(t => t.url))
    } catch (e) {
      for (const t of wave) results.fail.push(t.issn + ':evaluate:' + String(e).slice(0, 50))
      continue
    }
    const clickables = []
    for (let k = 0; k < wave.length; k++) {
      const f = fetched[k]
      if (f.err) { done.set(wave[k].issn, f.err); results.fail.push(wave[k].issn + ':' + f.err); continue }
      pending.set(f.blobUrl, wave[k].issn)
      clickables.push(f.blobUrl)
    }
    if (clickables.length) {
      try {
        await page.evaluate((blobUrls) => {
          for (const b of blobUrls) {
            const a = document.createElement('a')
            a.href = b; a.download = 'c.jpg'
            document.body.appendChild(a); a.click(); a.remove()
          }
        }, clickables)
      } catch (e) { /* 页面意外导航等，靠下方超时兜底 */ }
      let waited = 0
      while (waited < WAVE_TIMEOUT && wave.some(t => !done.has(t.issn))) {
        await page.waitForTimeout(POLL); waited += POLL
      }
      try { await page.evaluate((blobUrls) => { for (const b of blobUrls) URL.revokeObjectURL(b) }, clickables) } catch (e) {}
    }
    for (const t of wave) {
      if (!done.has(t.issn)) { done.set(t.issn, 'timeout'); results.fail.push(t.issn + ':timeout') }
      else if (done.get(t.issn) === 'ok') results.ok.push(t.issn)
      else if (!results.fail.some(x => x.startsWith(t.issn + ':'))) results.fail.push(t.issn + ':' + done.get(t.issn))
    }
    for (const [b, issn] of [...pending]) { if (wave.some(t => t.issn === issn)) pending.delete(b) }
  }
  return { ok: results.ok.length, fail: results.fail }
}`
fs.writeFileSync(CODE, code)
console.log(`剩余 ${remain.length} 本，本批 ${batch.length} 本 → ${path.relative(ROOT, CODE)}`)
