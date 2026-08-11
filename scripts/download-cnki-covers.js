#!/usr/bin/env node
/**
 * download-cnki-covers.js —— 用 CNKI 封面 CDN 批量补中文期刊封面
 * ------------------------------------------------------------------
 * 数据源：scripts/out/cnki-journal-info-2023-11-30.csv（GitHub doublessay/cnki-journal-info
 *         爬取的 CNKI 期刊导航数据，含 ISSN 与 pykm code）。
 * 封面直链：https://c61.cnki.net/CJFD/big/{code}.jpg（实测 277x392 竖版 JPEG）。
 *
 * 流程：读缺失中文刊（按已有封面目录反推）→ CSV 按 ISSN 精确匹配（其次归一化刊名）
 *       → 并发下载 → 竖版/尺寸/字节质量门 → scripts/out/journal-covers-cn-cnki/{ISSN}.jpg
 * 产物：journal-covers-cn-cnki/ + cn-cnki-matched.json + cn-cnki-results.json
 *
 * 用法：node scripts/download-cnki-covers.js
 * 环境：MIN_W(默认240) MIN_BYTES(默认8000) CONC(默认6)
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const CSV = path.join(ROOT, 'scripts/out/cnki-journal-info-2023-11-30.csv')
const DONE_DIRS = ['journal-covers', 'journal-covers-cn-batch', 'journal-covers-cn-pilot', 'journal-covers-cn-cnki']
  .map((d) => path.join(ROOT, 'scripts/out', d))
const OUT_DIR = path.join(ROOT, 'scripts/out/journal-covers-cn-cnki')
const MATCHED = path.join(ROOT, 'scripts/out/cn-cnki-matched.json')
const RESULTS = path.join(ROOT, 'scripts/out/cn-cnki-results.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
const MIN_W = Number(process.env.MIN_W) || 240
const MIN_BYTES = Number(process.env.MIN_BYTES) || 8000
const CONC = Number(process.env.CONC) || 6
const CJK_RE = /[一-鿿]/

function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/[\s　]+/g, '')
    .replace(/[’'"“”·．.,:：;；\-—_()（）\[\]&]/g, '')
    .trim()
}
function normIssn(s) {
  const raw = String(s || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}
// 简易 CSV 解析（支持引号内逗号/换行）
function parseCsv(text) {
  const rows = []
  let row = [], field = '', inQ = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else inQ = false }
      else field += c
    } else if (c === '"') inQ = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = '' }
    else field += c
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row) }
  return rows
}
function imageDim(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let o = 2
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o++; continue }
      const m = b[o + 1]
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(o + 5), w: b.readUInt16BE(o + 7) }
      o += 2 + b.readUInt16BE(o + 2)
    }
  }
  return null
}
async function dl(code) {
  const url = `https://c61.cnki.net/CJFD/big/${code}.jpg`
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 20000)
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': UA, referer: 'https://navi.cnki.net/' } })
      if (res.status === 404) return { ok: false, reason: 'http 404' }
      if (!res.ok) { if (attempt) return { ok: false, reason: 'http ' + res.status }; continue }
      const buf = Buffer.from(await res.arrayBuffer())
      if (!(buf[0] === 0xff && buf[1] === 0xd8) && !(buf[0] === 0x89 && buf[1] === 0x50)) return { ok: false, reason: 'not-image' }
      if (buf.length < MIN_BYTES) return { ok: false, reason: 'too-small ' + buf.length + 'b' }
      const dim = imageDim(buf)
      if (dim && (dim.w < MIN_W || !(dim.h >= dim.w * 1.15))) return { ok: false, reason: `bad-dim ${dim.w}x${dim.h}` }
      return { ok: true, buf, dim, url }
    } catch (e) {
      if (attempt) return { ok: false, reason: String(e && e.message || e) }
    } finally { clearTimeout(t) }
  }
  return { ok: false, reason: 'unreachable' }
}

async function main() {
  // 1) CSV → ISSN/刊名 → code
  const rows = parseCsv(fs.readFileSync(CSV, 'utf8'))
  const header = rows[0]
  const iTitle = header.indexOf('期刊名称'), iIssn = header.indexOf('ISSN'), iCode = header.indexOf('code')
  const byIssn = new Map(), byTitle = new Map()
  for (const r of rows.slice(1)) {
    const code = (r[iCode] || '').trim().toUpperCase()
    if (!/^[A-Z0-9]{2,6}$/.test(code)) continue
    const issn = normIssn(r[iIssn])
    if (issn && !byIssn.has(issn)) byIssn.set(issn, code)
    const t = norm(r[iTitle])
    if (t && !byTitle.has(t)) byTitle.set(t, code)
  }
  console.log(`CSV: ${rows.length - 1} 行, ISSN 映射 ${byIssn.size}, 刊名映射 ${byTitle.size}`)

  // 2) 缺封面中文刊
  const have = new Set(DONE_DIRS.flatMap((d) => fs.existsSync(d) ? fs.readdirSync(d) : [])
    .map((f) => f.replace(/\.(jpg|jpeg|png|webp|gif)$/i, '')))
  const miss = []
  for (const line of fs.readFileSync(IMPORT, 'utf8').split('\n').filter(Boolean)) {
    let j; try { j = JSON.parse(line) } catch { continue }
    if (!CJK_RE.test(j.title || '')) continue
    if (have.has(j.issn) || have.has(j.eissn)) continue
    const coverKey = String(j.issn || j.eissn || '').trim()
    if (!coverKey) continue
    miss.push({ issn: normIssn(j.issn), eissn: normIssn(j.eissn), coverKey, title: j.title })
  }
  console.log(`缺封面中文刊: ${miss.length}`)

  // 3) 匹配 code
  const tasks = [], results = []
  const seenKey = new Set()
  for (const j of miss) {
    if (seenKey.has(j.coverKey)) continue
    seenKey.add(j.coverKey)
    const code = byIssn.get(j.issn) || byIssn.get(j.eissn) || byTitle.get(norm(j.title))
    const via = byIssn.get(j.issn) || byIssn.get(j.eissn) ? 'issn' : (code ? 'title' : '')
    if (!code) { results.push({ ...j, status: 'no-code' }); continue }
    tasks.push({ ...j, code, via })
  }
  console.log(`匹配到 CNKI code: ${tasks.length}（issn 匹配 ${tasks.filter(t => t.via === 'issn').length} / 刊名匹配 ${tasks.filter(t => t.via === 'title').length}）`)

  fs.mkdirSync(OUT_DIR, { recursive: true })

  // 4) 并发下载
  const matched = []
  let idx = 0, ok = 0, fail = 0
  async function worker() {
    while (idx < tasks.length) {
      const t = tasks[idx++]
      const r = await dl(t.code)
      if (!r.ok) { fail++; results.push({ ...t, status: 'dl-fail:' + r.reason }); continue }
      fs.writeFileSync(path.join(OUT_DIR, `${t.coverKey}.jpg`), r.buf)
      ok++
      matched.push({ issn: t.coverKey, title: t.title, code: t.code, via: t.via, cover_url: r.url, dim: r.dim ? `${r.dim.w}x${r.dim.h}` : '?', bytes: r.buf.length })
      if (ok % 50 === 0) console.log(`  ...已下 ${ok} 张`)
      await new Promise((res) => setTimeout(res, 150))
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker))

  fs.writeFileSync(MATCHED, JSON.stringify(matched, null, 2))
  fs.writeFileSync(RESULTS, JSON.stringify(results, null, 2))

  // 5) 占位图检测：同字节大小聚类
  const sizeCount = {}
  matched.forEach((m) => { sizeCount[m.bytes] = (sizeCount[m.bytes] || 0) + 1 })
  const suspicious = Object.entries(sizeCount).filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1])
  console.log(`\n—— 下载成功 ${ok} 张 / 失败 ${fail} / 无 code ${results.filter(r => r.status === 'no-code').length} ——`)
  if (suspicious.length) console.log('⚠ 相同字节大小出现≥5次（疑似占位图，需人工核验）:', suspicious.slice(0, 5).map(([b, n]) => `${b}b x${n}`).join(', '))
  console.log('封面:', path.relative(ROOT, OUT_DIR))
  console.log('明细:', path.relative(ROOT, MATCHED))
}
main()
