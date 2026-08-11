#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const OUT = path.join(ROOT, 'scripts/out/kbart/openalex-homepages-20260707.tsv')
const UA = 'MiraResearch journal-cover enrichment (OpenAlex source homepage lookup)'

const opts = parseArgs(process.argv.slice(2))

function parseArgs(argv) {
  const out = {
    output: OUT,
    report: path.join(ROOT, 'scripts/out/openalex-homepages-20260707-report.json'),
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
        const id = normIssn(failure.key || failure.issn || failure.eissn)
        if (id) keys.add(id.toUpperCase())
      }
    } catch {
      // Ignore partial or non-JSON report files from interrupted runs.
    }
  }
  return keys
}

async function fetchJson(url) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': UA, accept: 'application/json' } })
    if (!res.ok) return { ok: false, error: `http ${res.status}` }
    return { ok: true, json: await res.json() }
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) }
  } finally {
    clearTimeout(timer)
  }
}

function tsvCell(value) {
  return String(value || '').replace(/[\t\r\n]+/g, ' ').trim()
}

async function main() {
  const have = existingCoverKeys()
  const failed = failedCoverKeys(opts.excludeFailuresDir)
  const publisherRe = new RegExp(opts.publisherRegex, 'i')
  const missing = []
  for (const line of fs.readFileSync(IMPORT, 'utf8').split(/\r?\n/).filter(Boolean)) {
    const journal = JSON.parse(line)
    if (!publisherRe.test(String(journal.publisher || ''))) continue
    const ids = [journal.issn, journal.eissn].map(normIssn).filter(Boolean)
    if (!ids.length || ids.some((id) => have.has(id.toUpperCase()))) continue
    const primary = normIssn(journal.issn || journal.eissn)
    if (primary && failed.has(primary.toUpperCase())) continue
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
    failed: 0,
    failures: []
  }

  for (const journal of slice) {
    const id = normIssn(journal.eissn || journal.issn)
    if (!id) continue
    report.queried++
    const url = `https://api.openalex.org/sources/issn:${encodeURIComponent(id)}`
    const got = await fetchJson(url)
    if (!got.ok) {
      report.failed++
      if (report.failures.length < 100) report.failures.push({ issn: journal.issn, eissn: journal.eissn, title: journal.title, error: got.error })
      continue
    }
    const source = got.json || {}
    const homepage = source.homepage_url || ''
    if (!homepage || !/^https?:\/\//i.test(homepage)) continue
    rows.push([
      tsvCell(journal.title || source.display_name),
      normIssn(journal.issn),
      normIssn(journal.eissn),
      tsvCell(homepage),
      tsvCell(source.id || ''),
      tsvCell(journal.publisher || source.host_organization_name || '')
    ].join('\t'))
    report.rows++
    if (report.queried % 100 === 0) console.log(`OpenAlex queried=${report.queried} rows=${report.rows}`)
  }

  fs.mkdirSync(path.dirname(opts.output), { recursive: true })
  fs.writeFileSync(opts.output, rows.join('\n') + '\n', 'utf8')
  fs.writeFileSync(opts.report, JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log(`OpenAlex queried: ${report.queried}`)
  console.log(`Rows: ${report.rows}`)
  console.log(`Output: ${path.relative(ROOT, opts.output)}`)
  console.log(`Report: ${path.relative(ROOT, opts.report)}`)
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err)
  process.exit(1)
})
