#!/usr/bin/env node
/**
 * discover-cn-covers.js —— 中文期刊封面「发现 + 下载」试点脚本（零依赖，Node 18+）
 * ------------------------------------------------------------------
 * 背景：中文核心刊在 miniprogram 里大量缺封面（见 scripts/out/chinese-missing.jsonl）。
 * 这些刊没有统一的封面直链，各家官网平台的封面位置都不同。本脚本内置几套已验证的
 * 提取模式，给定 { issn, title, homepage }，自动发现并下载当期封面。
 *
 * 已覆盖的提取模式：
 *   A) 老版 Magtech：{homepage}/catalog/cover/current 直接返回封面图。
 *   B) 首页 HTML 里的封面：<img>/<a> 指向 .jpg/.png，路径含
 *      cover / fengmian / fm / 封面 / catalogfile / fileup / uploadfile / magazine。
 *   C) {{basePath}} 之类的模板占位符 → 用 homepage 作为 base 解析。
 *
 * 用法：
 *   node scripts/discover-cn-covers.js                 # 跑内置 SEED 列表
 *   node scripts/discover-cn-covers.js seeds.json      # 跑外部 [{issn,title,homepage}] 列表
 *
 * 产物：
 *   scripts/out/journal-covers-cn-pilot/{ISSN}.{jpg|png}   下载到的封面
 *   scripts/out/cn-cover-pilot-report.json                 每刊命中/失败明细
 *
 * 说明：只做「发现 + 下载到本地」，不改动 miniprogram、不上传云端、不碰导入库。
 *      版权：封面图可能有复用限制，公开/商用前需确认授权。
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'scripts', 'out', 'journal-covers-cn-pilot')
const REPORT = path.join(ROOT, 'scripts', 'out', 'cn-cover-pilot-report.json')

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const TIMEOUT_MS = 20000
const MIN_BYTES = 12000 // 小于此值大概率是占位图/图标，不算有效封面

// 内置试点列表：flagship 中文核心刊 + 候选官网（host 可能不完整，脚本会兜底解析 HTML）
const SEED = [
  { issn: '1000-3290', title: '物理学报',   homepage: 'http://wulixb.iphy.ac.cn/' },
  { issn: '1000-0569', title: '岩石学报',   homepage: 'http://www.ysxb.ac.cn/' },
  { issn: '0254-4156', title: '自动化学报', homepage: 'http://www.aas.net.cn/' },
  { issn: '1000-9825', title: '软件学报',   homepage: 'http://www.jos.org.cn/' },
  { issn: '0372-2112', title: '电子学报',   homepage: 'http://www.ejournal.org.cn/' },
  { issn: '0258-8013', title: '中国电机工程学报', homepage: 'http://www.pcsee.org/' },
  { issn: '0577-6686', title: '机械工程学报', homepage: 'http://www.cjmenet.com.cn/' },
  { issn: '0253-9993', title: '煤炭学报',   homepage: 'http://www.mtxb.com.cn/' },
  { issn: '1004-4213', title: '光子学报',   homepage: 'http://www.photon.ac.cn/' },
  { issn: '1000-3304', title: '高分子学报', homepage: 'http://www.gfzxb.org/' },
  { issn: '0567-7351', title: '化学学报',   homepage: 'http://sioc-journal.cn/' },
  { issn: '0412-1961', title: '金属学报',   homepage: 'http://www.ams.org.cn/' },
  { issn: '0253-2239', title: '光学学报',   homepage: 'http://www.opticsjournal.net/' },
  { issn: '1000-1239', title: '计算机研究与发展', homepage: 'http://crad.ict.ac.cn/' },
  { issn: '0254-4164', title: '计算机学报', homepage: 'http://cjc.ict.ac.cn/' }
]

const COVER_HINT = /(cover|fengmian|fm[\W_]|封面|catalogfile|fileup|uploadfile|magazine|dqfm)/i
// 占位图直链（如 sciengine 的 errorcover.png）尺寸/竖版都能过门，必须按 URL 拦截
const BAD_COVER_URL_RE = /(errorcover|default(?:cover)?|nocover|no-cover|placeholder)/i
const IMG_EXT = /\.(jpe?g|png)(?:[?#].*)?$/i

function withTimeout(promise, ms) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  return { signal: ctrl.signal, done: () => clearTimeout(t) }
}

async function fetchBuffer(url) {
  const g = withTimeout(null, TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: g.signal,
      headers: { 'user-agent': UA, accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8' }
    })
    const buf = Buffer.from(await res.arrayBuffer())
    return { ok: res.ok, status: res.status, type: res.headers.get('content-type') || '', buf, finalUrl: res.url }
  } catch (e) {
    return { ok: false, status: 0, type: '', buf: Buffer.alloc(0), err: String(e && e.message || e) }
  } finally {
    g.done()
  }
}

async function fetchTextOnce(url) {
  const g = withTimeout(null, TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: g.signal,
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }
    })
    return { ok: res.ok, status: res.status, text: await res.text(), finalUrl: res.url }
  } catch (e) {
    return { ok: false, status: 0, text: '', err: String(e && e.message || e) }
  } finally {
    g.done()
  }
}

// 中文刊站点响应不稳，失败/空内容时重试一次
async function fetchText(url) {
  let r = await fetchTextOnce(url)
  if (!r.ok || !r.text) r = await fetchTextOnce(url)
  return r
}

function imageKind(buf) {
  if (buf.length < 8) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'gif'
  return null
}

// 解析真实像素尺寸（PNG IHDR / JPEG SOF），用于剔除横幅/图标类误报
function imageDim(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let o = 2
    while (o + 9 < buf.length) {
      if (buf[o] !== 0xff) { o++; continue }
      const m = buf[o + 1]
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { h: buf.readUInt16BE(o + 5), w: buf.readUInt16BE(o + 7) }
      }
      o += 2 + buf.readUInt16BE(o + 2)
    }
  }
  return null
}

function resolveUrl(raw, base) {
  let u = String(raw || '').trim().replace(/&amp;/g, '&')
  if (!u) return null
  // 处理模板占位符：{{basePath}}xxx / {basePath}xxx → 用站点根解析
  u = u.replace(/\{\{?\s*basePath\s*\}?\}/gi, '')
  try { return new URL(u, base).href } catch { return null }
}

// 从 HTML 里抽取候选封面图 URL（按「含封面关键词」优先，其余大图兜底）
function extractCandidates(html, base) {
  const urls = new Set()
  const attrRe = /(?:src|href|data-src|data-original)\s*=\s*["']([^"']+)["']/gi
  let m
  const all = []
  while ((m = attrRe.exec(html)) !== null) all.push(m[1])
  const hinted = []
  const plain = []
  for (const raw of all) {
    if (!IMG_EXT.test(raw) && !COVER_HINT.test(raw)) continue
    const abs = resolveUrl(raw, base)
    if (!abs) continue
    if (urls.has(abs)) continue
    urls.add(abs)
    if (COVER_HINT.test(raw)) hinted.push(abs)
    else if (IMG_EXT.test(raw)) plain.push(abs)
  }
  // 优先：命中封面关键词的；其次：普通图片直链（截前若干个，避免把 logo/icon 全试一遍）
  return [...hinted, ...plain.filter((u) => !/logo|icon|qr|erweima|weixin|banner/i.test(u)).slice(0, 6)]
}

async function tryDownload(url) {
  if (BAD_COVER_URL_RE.test(String(url || ''))) return { url, ok: false, reason: 'placeholder-url' }
  const r = await fetchBuffer(url)
  if (r.ok && BAD_COVER_URL_RE.test(String(r.finalUrl || ''))) return { url, ok: false, reason: 'placeholder-url' }
  if (!r.ok) return { url, ok: false, reason: `http ${r.status}${r.err ? ' ' + r.err : ''}` }
  const kind = imageKind(r.buf)
  if (!kind) return { url, ok: false, reason: `not-image (${r.type || 'unknown'}, ${r.buf.length}b)` }
  if (r.buf.length < MIN_BYTES) return { url, ok: false, reason: `too-small ${r.buf.length}b` }
  const dim = imageDim(r.buf)
  // 封面必为竖版：宽>高的横幅广告、正方形 logo 一律剔除（h/w ≥ 1.15）
  if (dim && !(dim.h >= dim.w * 1.15)) {
    return { url, ok: false, reason: `not-portrait ${dim.w}x${dim.h}` }
  }
  return { url, ok: true, kind, bytes: r.buf.length, buf: r.buf, finalUrl: r.finalUrl, dim }
}

async function discoverOne(item) {
  const base = item.homepage
  const attempts = []

  // 模式 A：老版 Magtech 固定端点
  const magtech = resolveUrl('catalog/cover/current', base)
  if (magtech) {
    const a = await tryDownload(magtech)
    attempts.push({ mode: 'magtech-endpoint', ...pick(a) })
    if (a.ok) return finish(item, a, attempts)
  }

  // 模式 B/C：抓首页 + 常见「当期」子页 HTML → 抽候选 → 逐个试
  const SUBPAGES = ['', 'CN/volumn/current.shtml', 'CN/current', 'current', 'cn/current', 'index.shtml']
  const seenCand = new Set()
  for (const sub of SUBPAGES) {
    const pageUrl = resolveUrl(sub, base)
    if (!pageUrl) continue
    const page = await fetchText(pageUrl)
    if (!page.ok || !page.text) {
      if (sub === '') attempts.push({ mode: 'homepage-fetch', ok: false, reason: `http ${page.status}${page.err ? ' ' + page.err : ''}` })
      continue
    }
    const cands = extractCandidates(page.text, page.finalUrl || pageUrl)
    for (const url of cands) {
      if (seenCand.has(url)) continue
      seenCand.add(url)
      const a = await tryDownload(url)
      attempts.push({ mode: `html-candidate${sub ? '@' + sub : ''}`, ...pick(a) })
      if (a.ok) return finish(item, a, attempts)
    }
  }

  return { ...meta(item), found: false, attempts }
}

function pick(a) { const { buf, ...rest } = a; return rest }
function meta(item) { return { issn: item.issn, title: item.title, homepage: item.homepage } }

function finish(item, a, attempts) {
  const file = path.join(OUT_DIR, `${item.issn}.${a.kind}`)
  fs.writeFileSync(file, a.buf)
  return {
    ...meta(item),
    found: true,
    cover_url: a.finalUrl || a.url,
    kind: a.kind,
    bytes: a.bytes,
    dim: a.dim ? `${a.dim.w}x${a.dim.h}` : null,
    saved: path.relative(ROOT, file),
    attempts
  }
}

async function main() {
  const argPath = process.argv[2]
  const seeds = argPath
    ? JSON.parse(fs.readFileSync(path.resolve(argPath), 'utf8'))
    : SEED
  fs.mkdirSync(OUT_DIR, { recursive: true })

  const results = []
  for (const item of seeds) {
    process.stdout.write(`· ${item.issn} ${item.title} … `)
    let r
    try { r = await discoverOne(item) } catch (e) { r = { ...meta(item), found: false, attempts: [{ error: String(e && e.message || e) }] } }
    results.push(r)
    console.log(r.found ? `✓ ${r.kind} ${r.bytes}b  ${r.cover_url}` : '✗ 未找到')
  }

  const hit = results.filter((r) => r.found).length
  fs.writeFileSync(REPORT, JSON.stringify({ generated_for: 'cn-cover-pilot', total: results.length, hit, results }, null, 2))
  console.log('')
  console.log(`—— 试点结果：${hit}/${results.length} 命中 ——`)
  console.log(`封面目录：${path.relative(ROOT, OUT_DIR)}`)
  console.log(`报告：${path.relative(ROOT, REPORT)}`)
}

main()
