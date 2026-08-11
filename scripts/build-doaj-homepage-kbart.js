#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const OUT = path.join(ROOT, 'scripts/out/kbart/doaj-homepages-20260708.tsv')
const UA = 'MiraResearch journal-cover enrichment (DOAJ journal homepage lookup)'

const opts = parseArgs(process.argv.slice(2))

function parseArgs(argv) {
  const out = {
    output: OUT,
    report: path.join(ROOT, 'scripts/out/doaj-homepages-20260708-report.json'),
    max: 500,
    offset: 0,
    timeoutMs: 15000,
    publisherRegex: '.*',
    excludeFailuresDir: ''
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--output') out.output = path.resolve(next())
    else if (arg === '--report') out.report = path.resolve(next())
    else if (arg === '--max') out.max = Number(next()) || 0
    else if (arg === '--offset') out.offset = Number(next()) || 0
    else if (arg === '--timeout-ms') out.timeoutMs = Number(next()) || out.timeoutMs
    else if (arg === '--publisher-regex') out.publisherRegex = next()
    else if (arg === '--exclude-failures-dir') out.excludeFailuresDir = path.resolve(next())
  }
  return out
}

function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}

function existingCoverKeys() {
  const keys = new Set()
  for (const dir of [path.join(ROOT, 'scripts/out/journal-covers'), path.join(ROOT, 'scripts/out/journal-covers-mini')]) {
    if (!fs.existsSync(dir)) continue
    for (const file of fs.readdirSync(dir)) {
      const m = file.match(/^(\d{4}-[\dX]{4})\.(?:jpe?g|png|webp)$/i)
      if (m) keys.add(m[1].toUpperCase())
    }
  }
  return keys
}

function failedCoverKeys(dir) {
  const keys = new Set()
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return keys
  for (const file of fs.readdirSync(dir)) {
    if (!/^kbart-page-cover-report-.*\.json$/i.test(file)) continue
    const full = path.join(dir, file)
    try {
      const report = JSON.parse(fs.readFileSync(full, 'utf8'))
      for (const failure of report.failures || []) {
        for (const value of [failure.key, failure.issn, failure.eissn]) {
          const id = normIssn(value)
          if (id) keys.add(id.toUpperCase())
        }
      }
    } catch {
      // Ignore partial report files from interrupted runs.
    }
  }
  return keys
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchJson(url) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs)
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'user-agent': UA, accept: 'application/json' }
    })
    if (!res.ok) return { ok: false, error: `http ${res.status}` }
    return { ok: true, json: await res.json() }
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) }
  } finally {
    clearTimeout(timer)
  }
}

function loadImport() {
  return fs.readFileSync(IMPORT, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function cleanUrl(value) {
  const raw = String(value || '').trim()
  if (!/^https?:\/\//i.test(raw)) return ''
  try {
    const url = new URL(raw)
    url.hash = ''
    const parts = url.pathname.split('/').filter(Boolean)
    const about = parts.findIndex((part) => part.toLowerCase() === 'about')
    if (about >= 0) url.pathname = '/' + parts.slice(0, about).join('/')
    const pages = parts.findIndex((part) => part.toLowerCase() === 'pages')
    if (pages >= 1) url.pathname = '/' + parts.slice(0, pages).join('/')
    return url.toString()
  } catch {
    return ''
  }
}

function pushLink(links, url, source, weight = 0) {
  const cleaned = cleanUrl(url)
  if (!cleaned) return
  links.push({ url: cleaned, source, weight })
}

function collectLinks(bibjson) {
  const links = []
  const ref = bibjson.ref || {}
  pushLink(links, ref.journal, 'ref.journal', 100)
  pushLink(links, ref.homepage, 'ref.homepage', 95)
  pushLink(links, ref.aims_scope, 'ref.aims_scope', 55)
  pushLink(links, bibjson.editorial && bibjson.editorial.review_url, 'editorial.review_url', 45)
  pushLink(links, bibjson.editorial && bibjson.editorial.board_url, 'editorial.board_url', 40)
  pushLink(links, bibjson.apc && bibjson.apc.url, 'apc.url', 25)
  pushLink(links, bibjson.copyright && bibjson.copyright.url, 'copyright.url', 20)
  pushLink(links, bibjson.deposit_policy && bibjson.deposit_policy.url, 'deposit_policy.url', 15)
  for (const link of bibjson.link || []) {
    const type = String(link.type || link.title || '').toLowerCase()
    const weight = type.includes('homepage') ? 90 : type.includes('journal') ? 70 : 30
    pushLink(links, link.url, `link.${type || 'url'}`, weight)
  }
  return links
}

function scoreLink(link) {
  let score = link.weight || 0
  const value = link.url.toLowerCase()
  if (/\/index\.php\/[^/]+\/?$/.test(value)) score += 25
  if (/(journal|revista|ejournal|periodicos|ojs)/.test(value)) score += 10
  if (/(editorial|policy|policies|submission|login|register|privacy|contact|copyright|apc)/.test(value)) score -= 45
  if (/\.(pdf|docx?|xlsx?)($|\?)/.test(value)) score -= 100
  return score
}

function bestHomepage(bibjson) {
  const byUrl = new Map()
  for (const link of collectLinks(bibjson)) {
    const prev = byUrl.get(link.url)
    if (!prev || scoreLink(link) > scoreLink(prev)) byUrl.set(link.url, link)
  }
  const ranked = [...byUrl.values()].sort((a, b) => scoreLink(b) - scoreLink(a))
  return ranked[0] || null
}

function sameIssn(result, ids) {
  const bib = result.bibjson || {}
  const found = new Set([bib.pissn, bib.eissn].map(normIssn).filter(Boolean))
  for (const id of ids) if (found.has(id)) return true
  return found.size === 0
}

async function lookupDoaj(journal) {
  const ids = [journal.eissn, journal.issn].map(normIssn).filter(Boolean)
  const unique = [...new Set(ids)]
  const tried = []
  for (const id of unique) {
    const url = `https://doaj.org/api/search/journals/issn:${encodeURIComponent(id)}`
    tried.push(id)
    const got = await fetchJson(url)
    if (!got.ok) return { ok: false, error: got.error, tried }
    const results = got.json && Array.isArray(got.json.results) ? got.json.results : []
    const match = results.find((result) => sameIssn(result, unique)) || results[0]
    if (match && match.bibjson) {
      const homepage = bestHomepage(match.bibjson)
      if (homepage) return { ok: true, id, bibjson: match.bibjson, homepage, tried }
    }
    await sleep(80)
  }
  return { ok: true, homepage: null, tried }
}

function tsvCell(value) {
  return String(value || '').replace(/[\t\r\n]+/g, ' ').trim()
}

async function main() {
  const have = existingCoverKeys()
  const failed = failedCoverKeys(opts.excludeFailuresDir)
  const publisherRe = new RegExp(opts.publisherRegex, 'i')
  const missing = []
  for (const journal of loadImport()) {
    if (!publisherRe.test(String(journal.publisher || ''))) continue
    const ids = [journal.issn, journal.eissn].map(normIssn).filter(Boolean)
    if (!ids.length || ids.some((id) => have.has(id.toUpperCase()))) continue
    if (ids.some((id) => failed.has(id.toUpperCase()))) continue
    missing.push(journal)
  }

  const slice = missing.slice(opts.offset, opts.max > 0 ? opts.offset + opts.max : undefined)
  const rows = ['publication_title\tprint_identifier\tonline_identifier\ttitle_url\ttitle_id\tpublisher_name']
  const report = {
    generated_at: new Date().toISOString(),
    offset: opts.offset,
    max: opts.max,
    publisher_regex: opts.publisherRegex,
    exclude_failures_dir: opts.excludeFailuresDir ? path.relative(ROOT, opts.excludeFailuresDir).replace(/\\/g, '/') : '',
    excluded_failed_keys: failed.size,
    missing_candidates: missing.length,
    queried: 0,
    rows: 0,
    no_match: 0,
    failed: 0,
    failures: []
  }

  for (const journal of slice) {
    report.queried++
    const got = await lookupDoaj(journal)
    if (!got.ok) {
      report.failed++
      if (report.failures.length < 100) report.failures.push({ issn: journal.issn, eissn: journal.eissn, title: journal.title, error: got.error, tried: got.tried })
      continue
    }
    if (!got.homepage) {
      report.no_match++
      continue
    }
    rows.push([
      tsvCell(journal.title || got.bibjson.title),
      normIssn(journal.issn),
      normIssn(journal.eissn),
      tsvCell(got.homepage.url),
      tsvCell(`doaj:${got.id || got.tried.join(',')}:${got.homepage.source}`),
      tsvCell(journal.publisher || (got.bibjson.publisher && got.bibjson.publisher.name) || '')
    ].join('\t'))
    report.rows++
    if (report.queried % 100 === 0) console.log(`DOAJ queried=${report.queried} rows=${report.rows}`)
    await sleep(120)
  }

  fs.mkdirSync(path.dirname(opts.output), { recursive: true })
  fs.writeFileSync(opts.output, rows.join('\n') + '\n', 'utf8')
  fs.writeFileSync(opts.report, JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log(`DOAJ queried: ${report.queried}`)
  console.log(`Rows: ${report.rows}`)
  console.log(`No match: ${report.no_match}`)
  console.log(`Failed: ${report.failed}`)
  console.log(`Output: ${path.relative(ROOT, opts.output)}`)
  console.log(`Report: ${path.relative(ROOT, opts.report)}`)
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err)
  process.exit(1)
})
