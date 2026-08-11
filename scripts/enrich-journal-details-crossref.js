#!/usr/bin/env node
/**
 * Fill missing publisher and print/electronic ISSNs from Crossref journal data.
 *
 * Dry-run by default. Crossref's public pool is used sequentially at <=4 rps;
 * responses are cached so retries do not repeat successful requests.
 *
 * Examples:
 *   node scripts/enrich-journal-details-crossref.js --limit 100 --report scripts/out/crossref-detail-enrich-report-20260710-r1.json
 *   node scripts/enrich-journal-details-crossref.js --write --report scripts/out/crossref-detail-enrich-report-20260710-r2.json
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const INPUT = path.join(ROOT, 'scripts/out/journals.import.json')
const CACHE = path.join(ROOT, 'scripts/out/crossref-journal-cache-20260710.jsonl')
const API = 'https://api.crossref.org/v1/journals/'
const UA = 'MiraResearch-journal-enrichment/1.0'
const CJK_RE = /[\u3400-\u9fff]/

function argValue(name, fallback = '') {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const WRITE = process.argv.includes('--write')
const LIMIT = Number(argValue('--limit', '0')) || 0
const REPORT = path.resolve(argValue(
  '--report',
  path.join(ROOT, 'scripts/out/crossref-detail-enrich-report-20260710.json')
))

function normIssn(value) {
  const raw = String(value || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}

function text(value) {
  return String(value || '').trim()
}

function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
}

function writeJsonl(file, rows) {
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8')
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function loadCache() {
  const cache = new Map()
  if (!fs.existsSync(CACHE)) return cache
  for (const line of fs.readFileSync(CACHE, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row.issn) cache.set(row.issn, row)
    } catch {}
  }
  return cache
}

async function fetchJournal(issn) {
  let lastError = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 25000)
    try {
      const response = await fetch(API + encodeURIComponent(issn), {
        signal: controller.signal,
        headers: { 'user-agent': UA, accept: 'application/json' }
      })
      if (response.status === 404) return { issn, ok: false, status: 404, error: 'not-found' }
      if (response.status === 429 || response.status >= 500) {
        lastError = `HTTP ${response.status}`
        await sleep(1000 * (attempt + 1))
        continue
      }
      if (!response.ok) return { issn, ok: false, status: response.status, error: `HTTP ${response.status}` }
      const body = await response.json()
      return { issn, ok: true, status: response.status, message: body && body.message || {} }
    } catch (error) {
      lastError = String(error && error.message || error)
      await sleep(1000 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  return { issn, ok: false, status: 0, error: lastError || 'request-failed' }
}

function issnTypes(message) {
  const result = { print: '', electronic: '', all: [] }
  const typed = Array.isArray(message['issn-type']) ? message['issn-type'] : []
  for (const item of typed) {
    const value = normIssn(item && item.value)
    const type = text(item && item.type).toLowerCase()
    if (!value) continue
    if (!result.all.includes(value)) result.all.push(value)
    if (type === 'print' && !result.print) result.print = value
    if (type === 'electronic' && !result.electronic) result.electronic = value
  }
  for (const value of Array.isArray(message.ISSN) ? message.ISSN.map(normIssn).filter(Boolean) : []) {
    if (!result.all.includes(value)) result.all.push(value)
  }
  return result
}

function applyCrossref(doc, cached) {
  if (!cached || !cached.ok || !cached.message) return []
  const filled = []
  const message = cached.message
  const types = issnTypes(message)
  if (!text(doc.publisher) && text(message.publisher)) {
    doc.publisher = text(message.publisher)
    filled.push('publisher')
  }
  if (!normIssn(doc.issn) && types.print) {
    doc.issn = types.print
    filled.push('issn')
  }
  if (!normIssn(doc.eissn) && types.electronic) {
    doc.eissn = types.electronic
    filled.push('eissn')
  }
  if (filled.length) {
    doc.crossref_journal_source = `Crossref REST API /journals/${cached.issn}`
    doc.crossref_journal_updated = new Date().toISOString().slice(0, 10)
  }
  return filled
}

async function main() {
  const journals = readJsonl(INPUT)
  const candidates = journals.filter((doc) => {
    const key = normIssn(doc.issn) || normIssn(doc.eissn)
    if (!key) return false
    const visiblePublisherMissing = !CJK_RE.test(text(doc.title)) && !text(doc.publisher)
    return visiblePublisherMissing || !normIssn(doc.issn) || !normIssn(doc.eissn)
  })
  const selected = LIMIT ? candidates.slice(0, LIMIT) : candidates
  const cache = loadCache()
  let requested = 0
  let cacheHits = 0
  const requestFailures = []

  for (let index = 0; index < selected.length; index++) {
    const doc = selected[index]
    const key = normIssn(doc.issn) || normIssn(doc.eissn)
    if (cache.has(key)) {
      cacheHits++
      const cached = cache.get(key)
      if (!cached.ok) requestFailures.push({ issn: key, title: text(doc.title), error: cached.error, status: cached.status, cached: true })
    } else {
      const result = await fetchJournal(key)
      cache.set(key, result)
      fs.appendFileSync(CACHE, JSON.stringify(result) + '\n', 'utf8')
      requested++
      if (!result.ok) requestFailures.push({ issn: key, title: text(doc.title), error: result.error, status: result.status })
      await sleep(250)
    }
    if ((index + 1) % 50 === 0) console.log(`${index + 1}/${selected.length} requested=${requested} cache=${cacheHits}`)
  }

  const updates = []
  const selectedSet = new Set(selected)
  const fieldFillCounts = {}
  for (const doc of journals) {
    if (!selectedSet.has(doc)) continue
    const key = normIssn(doc.issn) || normIssn(doc.eissn)
    const before = { publisher: text(doc.publisher), issn: normIssn(doc.issn), eissn: normIssn(doc.eissn) }
    const filled = applyCrossref(doc, cache.get(key))
    if (!filled.length) continue
    for (const field of filled) fieldFillCounts[field] = (fieldFillCounts[field] || 0) + 1
    updates.push({
      _id: text(doc._id || doc.id),
      title: text(doc.title),
      queried_issn: key,
      filled,
      before,
      after: { publisher: text(doc.publisher), issn: normIssn(doc.issn), eissn: normIssn(doc.eissn) }
    })
  }

  let backup = ''
  if (WRITE && updates.length) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    backup = path.join(ROOT, `scripts/out/journals.import.pre-crossref-enrich-${stamp}.json`)
    fs.copyFileSync(INPUT, backup)
    writeJsonl(INPUT, journals)
  }

  const report = {
    generated_at: new Date().toISOString(),
    mode: WRITE ? 'write' : 'dry-run',
    input: path.relative(ROOT, INPUT),
    cache: path.relative(ROOT, CACHE),
    total_candidates: candidates.length,
    selected_candidates: selected.length,
    requested,
    cache_hits: cacheHits,
    updated_records: updates.length,
    field_fill_counts: fieldFillCounts,
    request_failures: requestFailures,
    updates,
    backup: backup ? path.relative(ROOT, backup) : ''
  }
  fs.mkdirSync(path.dirname(REPORT), { recursive: true })
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify({
    mode: report.mode,
    total_candidates: report.total_candidates,
    selected_candidates: report.selected_candidates,
    requested: report.requested,
    cache_hits: report.cache_hits,
    updated_records: report.updated_records,
    field_fill_counts: report.field_fill_counts,
    failures: report.request_failures.length,
    report: path.relative(ROOT, REPORT),
    backup: report.backup
  }, null, 2))
}

main().catch((error) => {
  console.error(error && error.stack || error)
  process.exit(1)
})
