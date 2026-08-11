#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const MANIFEST = path.join(ROOT, 'miniprogram/images/journals/manifest.json')
const LOCAL_CONFIG = path.join(ROOT, 'miniprogram/config/localJournalCovers.js')
const OUT_DIR = path.join(ROOT, 'scripts/out/journal-covers')
const REPORT = path.join(ROOT, 'scripts/out/kbart-page-cover-report-20260707.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'

const opts = parseArgs(process.argv.slice(2))

function parseArgs(argv) {
  const out = {
    files: [],
    report: REPORT,
    maxDownloads: 250,
    concurrency: 8,
    timeoutMs: 20000,
    minBytes: 2500,
    minWidth: 80
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--report') out.report = path.resolve(next())
    else if (arg === '--max-downloads') out.maxDownloads = Number(next()) || 0
    else if (arg === '--concurrency') out.concurrency = Math.min(Math.max(Number(next()) || 8, 1), 24)
    else if (arg === '--timeout-ms') out.timeoutMs = Number(next()) || 20000
    else if (arg === '--min-bytes') out.minBytes = Number(next()) || 2500
    else if (arg === '--min-width') out.minWidth = Number(next()) || 80
    else out.files.push(path.resolve(arg))
  }
  if (!out.files.length) {
    console.error('usage: node scripts/fetch-kbart-page-covers.js <kbart.tsv/csv> [...]')
    process.exit(1)
  }
  return out
}

function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}

function imageKind(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (b[0] === 0x89 && b[1] === 0x50) return 'png'
  if (b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP') return 'webp'
  return ''
}

function imageDim(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let o = 2
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o++; continue }
      const m = b[o + 1]
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { h: b.readUInt16BE(o + 5), w: b.readUInt16BE(o + 7) }
      }
      o += 2 + b.readUInt16BE(o + 2)
    }
  }
  return null
}

function htmlDecode(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&#x3D;/gi, '=')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function splitLine(line, delimiter) {
  if (delimiter === '\t') return line.split('\t')
  const cells = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i++ } else quoted = !quoted
    } else if (ch === ',' && !quoted) {
      cells.push(cur); cur = ''
    } else cur += ch
  }
  cells.push(cur)
  return cells
}

function xmlText(value) {
  return htmlDecode(String(value || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim())
}

function colIndex(ref) {
  const letters = String(ref || '').replace(/[^A-Z]/gi, '').toUpperCase()
  let out = 0
  for (const ch of letters) out = out * 26 + ch.charCodeAt(0) - 64
  return out - 1
}

function readSharedStrings(file) {
  const shared = path.join(path.dirname(file), 'xl', 'sharedStrings.xml')
  if (!fs.existsSync(shared)) return []
  const xml = fs.readFileSync(shared, 'utf8')
  const out = []
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>/gi
  let m
  while ((m = re.exec(xml))) out.push(xmlText(m[1]))
  return out
}

function readXlsxExtract(file) {
  const base = file.replace(/\.xlsx$/i, '')
  const extractDir = fs.existsSync(`${base}-xlsx`) ? `${base}-xlsx` : base
  const sheet = path.join(extractDir, 'xl', 'worksheets', 'sheet1.xml')
  if (!fs.existsSync(sheet)) return []
  const shared = readSharedStrings(path.join(extractDir, 'dummy.xlsx'))
  const xml = fs.readFileSync(sheet, 'utf8')
  const rows = []
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi
  let rowMatch
  while ((rowMatch = rowRe.exec(xml))) {
    const row = []
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi
    let cellMatch
    while ((cellMatch = cellRe.exec(rowMatch[1]))) {
      const attrs = cellMatch[1]
      const body = cellMatch[2]
      const ref = (attrs.match(/\br=["']([^"']+)["']/i) || [])[1] || ''
      const type = (attrs.match(/\bt=["']([^"']+)["']/i) || [])[1] || ''
      const value = (body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i) || [])[1]
      const inline = (body.match(/<is\b[^>]*>([\s\S]*?)<\/is>/i) || [])[1]
      let text = ''
      if (type === 's') text = shared[Number(value)] || ''
      else if (inline) text = xmlText(inline)
      else text = htmlDecode(value || '')
      const idx = colIndex(ref)
      if (idx >= 0) row[idx] = text
    }
    rows.push(row.map((v) => v || ''))
  }
  const headerIndex = rows.findIndex((row) => {
    const lower = row.join('\t').toLowerCase()
    return lower.includes('publication_title') ||
      lower.includes('print_identifier') ||
      lower.includes('electronic issn') ||
      lower.includes('print issn') ||
      lower.includes('title_url')
  })
  if (headerIndex < 0) return []
  const headers = rows[headerIndex].map((h) => String(h || '').trim())
  return rows.slice(headerIndex + 1)
    .filter((cells) => cells.some(Boolean))
    .map((cells) => {
      const row = {}
      headers.forEach((h, i) => { row[h] = cells[i] || '' })
      return row
    })
}

function readKbart(file) {
  if (/\.xlsx$/i.test(file)) return readXlsxExtract(file)
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/).filter(Boolean)
  if (!lines.length) return []
  const headerIndex = lines.findIndex((line) => {
    const lower = line.toLowerCase()
    return lower.includes('publication_title') ||
      lower.includes('print_identifier') ||
      lower.includes('electronic issn') ||
      lower.includes('print issn') ||
      lower.includes('title,url')
  })
  if (headerIndex < 0) return []
  const delimiter = lines[headerIndex].includes('\t') ? '\t' : ','
  const headers = splitLine(lines[headerIndex], delimiter).map((h) => h.trim())
  const out = []
  for (const line of lines.slice(headerIndex + 1)) {
    const cells = splitLine(line, delimiter)
    const row = {}
    headers.forEach((h, i) => { row[h] = cells[i] || '' })
    out.push(row)
  }
  return out
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function sortManifest(a, b) {
  return String(a.title || '').localeCompare(String(b.title || '')) ||
    String(a.issn || '').localeCompare(String(b.issn || ''))
}

function writeLocalConfig(file, manifest) {
  const rows = []
  for (const item of manifest.journals || []) {
    const issn = normIssn(item.issn)
    const imagePath = String(item.image_path || `/images/journals/${issn}.jpg`)
    const ext = path.extname(imagePath).toLowerCase()
    if (!issn || ext === '.jpg') continue
    const local = imagePath.charAt(0) === '/' ? imagePath : `/${imagePath}`
    const cloud = local.replace(/^\/+/, '')
    rows.push(`  '${issn}': { path: '${local}', cloudPath: '${cloud}' }`)
  }
  const text = `// Auto-generated from miniprogram/images/journals/manifest.json
// ISSNs whose cover filenames need explicit cloud-path mapping (for example png files).
// Bulk jpg covers are addressed by config/assets.js as images/journals/{ISSN}.jpg.
module.exports = {
${rows.sort().join(',\n')}
}
`
  fs.writeFileSync(file, text, 'utf8')
}

async function fetchBuf(url) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs)
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: {
        'user-agent': UA,
        accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      }
    })
    if (!res.ok) return { ok: false, error: `http ${res.status}` }
    return { ok: true, url: res.url, contentType: res.headers.get('content-type') || '', buf: Buffer.from(await res.arrayBuffer()) }
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) }
  } finally {
    clearTimeout(timer)
  }
}

async function fetchText(url) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs)
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8' }
    })
    if (!res.ok) return { ok: false, error: `http ${res.status}` }
    return { ok: true, url: res.url, text: await res.text() }
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) }
  } finally {
    clearTimeout(timer)
  }
}

function absUrl(url, base) {
  try { return new URL(htmlDecode(url), base).href } catch { return '' }
}

function candidateImages(html, baseUrl) {
  const candidates = []
  const add = (url, why) => {
    const absolute = absUrl(url, baseUrl)
    if (!absolute) return
    if (/(favicon|sprite|logo|icon|placeholder|blank|spacer|avatar|banner|og_image_white|defaultIssueCover|defaultArticle)/i.test(absolute)) return
    candidates.push({ url: absolute, why })
  }
  const addSet = (value, why) => {
    for (const part of String(value || '').split(',')) {
      const url = part.trim().replace(/\s+\d+(?:x|w)\s*$/i, '')
      if (url) add(url, why)
    }
  }
  for (const re of [
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["'][^>]*>/gi,
    /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["'][^>]*>/gi,
    /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["'][^>]*>/gi
  ]) {
    let m
    while ((m = re.exec(html))) add(m[1], 'meta')
  }
  for (const re of [
    /<source[^>]+srcset=["']([^"']*(?:cover|covers|journal|%2Fcover%2F|%252Fcover%252F)[^"']*)["'][^>]*>/gi,
    /<img[^>]+srcset=["']([^"']*(?:cover|covers|journal|%2Fcover%2F|%252Fcover%252F)[^"']*)["'][^>]*>/gi,
    /<img[^>]+(?:src|data-src)=["']([^"']*(?:cover|covers|journal)[^"']*\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["'][^>]*>/gi,
    /["']([^"']*(?:cover|covers|journal|%2Fcover%2F|%252Fcover%252F)[^"']*\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["']/gi
  ]) {
    let m
    while ((m = re.exec(html))) addSet(m[1], 'html')
  }
  const seen = new Set()
  return candidates.filter((c) => {
    if (seen.has(c.url)) return false
    seen.add(c.url)
    return true
  })
}

function buildCatalog() {
  const byId = new Map()
  for (const line of fs.readFileSync(IMPORT, 'utf8').split(/\r?\n/).filter(Boolean)) {
    const j = JSON.parse(line)
    const primary = normIssn(j.issn || j.eissn || j._id)
    if (!primary) continue
    for (const id of [j.issn, j.eissn, j._id].map(normIssn).filter(Boolean)) {
      if (!byId.has(id)) byId.set(id, { ...j, coverKey: primary })
    }
  }
  return byId
}

function existingCoverKeys() {
  const keys = new Set()
  for (const dir of [OUT_DIR, path.join(ROOT, 'scripts/out/journal-covers-mini')]) {
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(/^(\d{4}-[\dX]{4})\.(?:jpe?g|png|webp)$/i)
      if (m) keys.add(m[1].toUpperCase())
    }
  }
  return keys
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.mkdirSync(path.dirname(opts.report), { recursive: true })
  const catalog = buildCatalog()
  const have = existingCoverKeys()
  const manifestRaw = readJson(MANIFEST, { journals: [] })
  const byIssn = new Map((manifestRaw.journals || []).map((j) => [normIssn(j.issn), j]).filter(([id]) => id))
  const tasks = []
  const taskKeys = new Set()

  for (const file of opts.files) {
    for (const row of readKbart(file)) {
      const ids = [
        row.print_identifier,
        row.online_identifier,
        row.issn,
        row.eissn,
        row.Print_ISSN,
        row.Online_ISSN,
        row['Print ISSN'],
        row['Electronic ISSN'],
        row['ISSN'],
        row['EISSN']
      ]
        .map(normIssn)
        .filter(Boolean)
      const journal = ids.map((id) => catalog.get(id)).find(Boolean)
      if (!journal) continue
      const key = normIssn(journal.coverKey)
      if (!key || have.has(key.toUpperCase()) || taskKeys.has(key)) continue
      const titleUrl = row.title_url || row.URL || row.url || row.JournalURL || row['Journal URL']
      if (!titleUrl) continue
      taskKeys.add(key)
      tasks.push({
        key,
        title: journal.title || row.publication_title || row.Title || '',
        publisher: journal.publisher || row.publisher_name || '',
        page: titleUrl,
        kbart: path.relative(ROOT, file).replace(/\\/g, '/')
      })
    }
  }

  const report = {
    generated_at: new Date().toISOString(),
    inputs: opts.files.map((f) => path.relative(ROOT, f).replace(/\\/g, '/')),
    candidates: tasks.length,
    attempted: 0,
    downloaded: 0,
    failed: 0,
    failures: []
  }
  console.log(`KBART page-cover candidates: ${tasks.length}`)

  let index = 0
  let stop = false
  async function worker() {
    while (!stop) {
      const current = index++
      if (current >= tasks.length) return
      if (opts.maxDownloads > 0 && report.downloaded >= opts.maxDownloads) { stop = true; return }
      const task = tasks[current]
      report.attempted++
      const page = await fetchText(task.page)
      if (!page.ok) {
        report.failed++
        if (report.failures.length < 200) report.failures.push({ ...task, error: page.error })
        continue
      }
      const images = candidateImages(page.text, page.url)
      let saved = null
      const errors = []
      for (const img of images.slice(0, 8)) {
        const got = await fetchBuf(img.url)
        if (!got.ok) { errors.push(`${img.why}: ${got.error}`); continue }
        const kind = imageKind(got.buf)
        if (!kind) { errors.push(`${img.why}: not-image`); continue }
        if (got.buf.length < opts.minBytes) { errors.push(`${img.why}: too-small ${got.buf.length}`); continue }
        const dim = imageDim(got.buf)
        if (dim && (dim.w < opts.minWidth || dim.h < opts.minWidth)) { errors.push(`${img.why}: bad-dim ${dim.w}x${dim.h}`); continue }
        if (dim && dim.w > dim.h * 2.2) { errors.push(`${img.why}: banner ${dim.w}x${dim.h}`); continue }
        const fileName = `${task.key}.${kind === 'webp' ? 'webp' : kind}`
        const filePath = path.join(OUT_DIR, fileName)
        fs.writeFileSync(filePath, got.buf)
        saved = { fileName, filePath, imageUrl: got.url || img.url, dim, bytes: got.buf.length, kind }
        break
      }
      if (!saved) {
        report.failed++
        if (report.failures.length < 200) report.failures.push({ ...task, error: errors.join('; ') || 'no cover candidate' })
        continue
      }
      byIssn.set(task.key, {
        ...(byIssn.get(task.key) || {}),
        issn: task.key,
        title: task.title,
        publisher: task.publisher,
        cover_role: 'publisher_page_cover',
        image_path: `/images/journals/${saved.fileName}`,
        local_file: path.relative(ROOT, saved.filePath).replace(/\\/g, '/'),
        source_cover_url: saved.imageUrl,
        source_journal_page_url: page.url || task.page,
        source_strategy: 'kbart-page-og-image',
        source_note: `Discovered from KBART title_url page (${task.kbart}).`,
        content_type: saved.kind === 'png' ? 'image/png' : saved.kind === 'webp' ? 'image/webp' : 'image/jpeg',
        bytes: saved.bytes,
        fetched_at: new Date().toISOString()
      })
      report.downloaded++
      console.log(`OK ${report.downloaded}: ${task.key} ${task.title} (${saved.bytes} bytes)`)
      if (report.attempted % 100 === 0) {
        console.log(`Progress attempted=${report.attempted} downloaded=${report.downloaded} failed=${report.failed}`)
      }
    }
  }

  await Promise.all(Array.from({ length: opts.concurrency }, () => worker()))
  const journals = Array.from(byIssn.values()).sort(sortManifest)
  const manifest = {
    generated_at: new Date().toISOString().slice(0, 10),
    image_source: 'Mixed publisher static images, page-discovered covers, and curated fallback sources.',
    usage_note: 'Cover images may have reuse restrictions; verify permission before public/commercial reuse.',
    count: journals.length,
    journals
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  writeLocalConfig(LOCAL_CONFIG, manifest)
  report.manifest_after = manifest.count
  fs.writeFileSync(opts.report, JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log(`Manifest covers after: ${manifest.count}`)
  console.log(`Downloaded: ${report.downloaded}`)
  console.log(`Failed: ${report.failed}`)
  console.log(`Report: ${path.relative(ROOT, opts.report)}`)
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err)
  process.exit(1)
})
