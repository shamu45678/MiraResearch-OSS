#!/usr/bin/env node
/** Discover and download AME Publishing covers from each journal's official homepage. */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const INPUT = path.join(ROOT, 'scripts/out/journal-gap-audit-20260710/cover-missing-en.jsonl')
const OUT = path.join(ROOT, 'scripts/out/journal-covers-en-ame-20260710-r2')
const REPORT = path.join(ROOT, 'scripts/out/ame-cover-report-20260710-r2.json')
const SEED = 'https://acr.amegroups.org/'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
const DRY_RUN = process.argv.includes('--dry-run')

function text(value) { return String(value || '').trim() }
function norm(value) { return text(value).toLowerCase().replace(/&amp;/g, 'and').replace(/[^a-z0-9]+/g, '') }
function stripHtml(value) {
  return text(value).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
}
function absolute(value, base) { try { return new URL(value, base).href } catch { return '' } }

async function get(url, accept = 'text/html,*/*;q=0.8', referer = '') {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': UA, accept, ...(referer ? { referer } : {}) }
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response
  } finally {
    clearTimeout(timer)
  }
}

function attrs(tag) {
  const result = {}
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)) result[match[1].toLowerCase()] = match[2]
  return result
}

function imageKind(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
  return ''
}

function imageDim(buffer) {
  if (buffer[0] === 0x89 && buffer[1] === 0x50) return { w: buffer.readUInt32BE(16), h: buffer.readUInt32BE(20) }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset++; continue }
      const marker = buffer[offset + 1]
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { h: buffer.readUInt16BE(offset + 5), w: buffer.readUInt16BE(offset + 7) }
      }
      const length = buffer.readUInt16BE(offset + 2)
      if (!length) break
      offset += 2 + length
    }
  }
  return null
}

function discoverJournalLinks(html) {
  const byTitle = new Map()
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const title = stripHtml(match[2])
    const url = absolute(match[1], SEED)
    if (!title || !/^https:\/\/[^/]+\.amegroups\.(?:org|com)\/?/i.test(url)) continue
    const key = norm(title)
    if (key && !byTitle.has(key)) byTitle.set(key, { title, url })
  }
  return byTitle
}

function findCover(html, pageUrl) {
  const hostSlug = new URL(pageUrl).hostname.split('.')[0].toLowerCase()
  const found = []
  for (const match of html.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    const a = attrs(match[0])
    const srcset = text(a.srcset).split(',')[0].trim().split(/\s+/)[0]
    const raw = a.src || a['data-src'] || a['data-original'] || srcset || ''
    const url = absolute(raw, pageUrl)
    if (!url || !/(cover|cover_issue)/i.test(`${a.alt || ''} ${url}`)) continue
    let score = 0
    if (/cover\s*page/i.test(a.alt || '')) score += 8
    if (/cover_issue/i.test(url)) score += 5
    if (new RegExp(`/journals/${hostSlug}/`, 'i').test(url)) score += 20
    if (/logo|icon|banner|default|placeholder/i.test(url)) score -= 20
    found.push({ url, alt: text(a.alt), score })
  }
  found.sort((a, b) => b.score - a.score)
  return found[0] || null
}

async function inspectOne(item, links) {
  const link = links.get(norm(item.title))
  if (!link) return { ...item, ok: false, stage: 'homepage-map', error: 'exact title not found in AME journal list' }
  try {
    const response = await get(link.url)
    const pageUrl = response.url
    const html = await response.text()
    const cover = findCover(html, pageUrl)
    if (!cover || cover.score < 20) return { ...item, ok: false, stage: 'cover-discovery', page_url: pageUrl, error: 'no page-specific cover image found' }
    const base = { ...item, page_url: pageUrl, cover_url: cover.url, cover_alt: cover.alt, discovery_score: cover.score }
    if (DRY_RUN) return { ...base, ok: true, dry_run: true }
    const imageResponse = await get(cover.url, 'image/*,*/*;q=0.8', pageUrl)
    const buffer = Buffer.from(await imageResponse.arrayBuffer())
    const kind = imageKind(buffer)
    const dim = imageDim(buffer)
    if (!kind) throw new Error(`not an image (${buffer.length} bytes)`)
    if (buffer.length < 5000) throw new Error(`image too small (${buffer.length} bytes)`)
    if (!dim || dim.w < 100 || dim.h < dim.w * 1.05) throw new Error(`invalid cover dimensions (${dim ? `${dim.w}x${dim.h}` : 'unknown'})`)
    const file = path.join(OUT, `${item.issn}.${kind}`)
    fs.writeFileSync(file, buffer)
    return { ...base, ok: true, bytes: buffer.length, dimensions: `${dim.w}x${dim.h}`, local_file: path.relative(ROOT, file).replace(/\\/g, '/') }
  } catch (error) {
    return { ...item, ok: false, stage: 'request-or-validation', page_url: link.url, error: String(error && error.message || error) }
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true })
  const rows = fs.readFileSync(INPUT, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
  const targets = rows.filter((row) => /AME PUBLISHING/i.test(text(row.publisher)))
  const seedResponse = await get(SEED)
  const links = discoverJournalLinks(await seedResponse.text())
  const results = []
  for (let index = 0; index < targets.length; index += 4) {
    const batch = await Promise.all(targets.slice(index, index + 4).map((item) => inspectOne(item, links)))
    results.push(...batch)
    console.log(`processed ${results.length}/${targets.length}; usable ${results.filter((item) => item.ok).length}`)
  }
  const report = {
    generated_at: new Date().toISOString(),
    dry_run: DRY_RUN,
    target_count: targets.length,
    mapped_journal_links: results.filter((item) => item.page_url).length,
    succeeded: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok).length,
    results
  }
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify({ target_count: report.target_count, mapped_journal_links: report.mapped_journal_links, succeeded: report.succeeded, failed: report.failed, report: path.relative(ROOT, REPORT) }, null, 2))
}

main().catch((error) => { console.error(error && error.stack || error); process.exit(1) })
