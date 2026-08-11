#!/usr/bin/env node
/** Fill missing non-Chinese journal abbreviations from OpenAlex Source data. */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const INPUT = path.join(ROOT, 'scripts/out/journals.import.json')
const reportIndex = process.argv.indexOf('--report')
const reportArg = reportIndex >= 0 ? process.argv[reportIndex + 1] : ''
const REPORT = path.resolve(reportArg || path.join(ROOT, 'scripts/out/openalex-abbr-enrich-report-20260710.json'))
const applyReportIndex = process.argv.indexOf('--apply-report')
const APPLY_REPORT = applyReportIndex >= 0 && process.argv[applyReportIndex + 1]
  ? path.resolve(process.argv[applyReportIndex + 1])
  : ''
const WRITE = process.argv.includes('--write')
const CJK_RE = /[\u3400-\u9fff]/
const UA = 'MiraResearch-journal-enrichment/1.0'

function text(value) {
  return String(value || '').trim()
}

function normIssn(value) {
  const raw = text(value).toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}

function normTitle(value) {
  return text(value).toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g, '')
}

function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
}

function writeJsonl(file, rows) {
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8')
}

function chunks(values, size) {
  const result = []
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size))
  return result
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchSources(issns) {
  const params = new URLSearchParams({
    filter: `issn:${issns.join('|')}`,
    per_page: '100',
    select: 'id,display_name,abbreviated_title,alternate_titles,issn'
  })
  const url = `https://api.openalex.org/sources?${params}`
  let lastError = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'user-agent': UA, accept: 'application/json' }
      })
      if (response.status === 429 || response.status >= 500) {
        lastError = `HTTP ${response.status}`
        await sleep(1000 * (attempt + 1))
        continue
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = await response.json()
      return {
        ok: true,
        results: Array.isArray(body.results) ? body.results : [],
        cost_usd: Number(body && body.meta && body.meta.cost_usd) || 0
      }
    } catch (error) {
      lastError = String(error && error.message || error)
      await sleep(1000 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  return { ok: false, error: lastError || 'request-failed', results: [], cost_usd: 0 }
}

async function main() {
  const journals = readJsonl(INPUT)
  if (APPLY_REPORT) {
    const sourceReport = JSON.parse(fs.readFileSync(APPLY_REPORT, 'utf8'))
    const proposals = Array.isArray(sourceReport.updates) ? sourceReport.updates : []
    const byId = new Map(journals.map((doc) => [text(doc._id || doc.id), doc]))
    const applied = []
    const skipped = []
    for (const proposal of proposals) {
      const doc = byId.get(text(proposal._id))
      const currentKey = doc ? (normIssn(doc.issn) || normIssn(doc.eissn)) : ''
      if (!doc || currentKey !== normIssn(proposal.queried_issn) || text(doc.abbr) || !text(proposal.abbr)) {
        skipped.push({ _id: text(proposal._id), queried_issn: normIssn(proposal.queried_issn), reason: 'record-missing-key-changed-or-abbr-present' })
        continue
      }
      doc.abbr = text(proposal.abbr)
      doc.openalex_abbr_source = text(proposal.openalex_source_id)
      doc.openalex_abbr_updated = new Date().toISOString().slice(0, 10)
      applied.push(proposal)
    }
    let backup = ''
    if (WRITE && applied.length) {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      backup = path.join(ROOT, `scripts/out/journals.import.pre-openalex-abbr-${stamp}.json`)
      fs.copyFileSync(INPUT, backup)
      writeJsonl(INPUT, journals)
    }
    const report = {
      generated_at: new Date().toISOString(),
      mode: WRITE ? 'write-from-report' : 'dry-run-from-report',
      input: path.relative(ROOT, INPUT),
      source_report: path.relative(ROOT, APPLY_REPORT),
      proposed_records: proposals.length,
      updated_records: applied.length,
      skipped,
      updates: applied,
      backup: backup ? path.relative(ROOT, backup) : ''
    }
    fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
    console.log(JSON.stringify({
      mode: report.mode,
      proposed_records: report.proposed_records,
      updated_records: report.updated_records,
      skipped: report.skipped.length,
      report: path.relative(ROOT, REPORT),
      backup: report.backup
    }, null, 2))
    return
  }
  const candidates = journals.filter((doc) => {
    const key = normIssn(doc.issn) || normIssn(doc.eissn)
    return key && !CJK_RE.test(text(doc.title)) && !text(doc.abbr)
  })
  const uniqueKeys = [...new Set(candidates.map((doc) => normIssn(doc.issn) || normIssn(doc.eissn)))]
  const uniqueKeySet = new Set(uniqueKeys)
  const sourceByIssn = new Map()
  const ambiguous = new Set()
  const failures = []
  let costUsd = 0

  const batches = chunks(uniqueKeys, 100)
  for (let index = 0; index < batches.length; index++) {
    const response = await fetchSources(batches[index])
    costUsd += response.cost_usd
    if (!response.ok) {
      failures.push({ batch: index + 1, issns: batches[index], error: response.error })
      continue
    }
    for (const source of response.results) {
      for (const value of Array.isArray(source.issn) ? source.issn : []) {
        const key = normIssn(value)
        if (!key || !uniqueKeySet.has(key)) continue
        if (sourceByIssn.has(key) && sourceByIssn.get(key).id !== source.id) ambiguous.add(key)
        else sourceByIssn.set(key, source)
      }
    }
    console.log(`batch ${index + 1}/${batches.length}: ${response.results.length} sources`)
    await sleep(150)
  }

  const updates = []
  for (const doc of candidates) {
    const key = normIssn(doc.issn) || normIssn(doc.eissn)
    if (ambiguous.has(key)) continue
    const source = sourceByIssn.get(key)
    const officialAbbr = text(source && source.abbreviated_title)
    const title = text(doc.title)
    const alternates = Array.isArray(source && source.alternate_titles) ? source.alternate_titles.map(text).filter(Boolean) : []
    const conservativeAlternates = [...new Set(alternates.filter((value) => {
      if (CJK_RE.test(value) || normTitle(value) === normTitle(title) || normTitle(value) === normTitle(source.display_name)) return false
      if (value.length < 2 || value.length > 40 || value.length >= title.length * 0.85) return false
      const words = value.split(/\s+/).filter(Boolean)
      if (words.length > 6) return false
      const letters = value.match(/[A-Za-z]/g) || []
      const uppercase = value.match(/[A-Z]/g) || []
      const uppercaseRatio = letters.length ? uppercase.length / letters.length : 0
      return /\./.test(value) || uppercaseRatio >= 0.6
    }))]
    const abbr = officialAbbr || (conservativeAlternates.length === 1 ? conservativeAlternates[0] : '')
    if (!abbr || normTitle(abbr) === normTitle(doc.title)) continue
    doc.abbr = abbr
    doc.openalex_abbr_source = source.id
    doc.openalex_abbr_updated = new Date().toISOString().slice(0, 10)
    updates.push({
      _id: text(doc._id || doc.id),
      title: text(doc.title),
      queried_issn: key,
      abbr,
      source_field: officialAbbr ? 'abbreviated_title' : 'alternate_titles_conservative',
      alternate_candidates: conservativeAlternates,
      openalex_source_id: source.id,
      openalex_display_name: text(source.display_name)
    })
  }

  let backup = ''
  if (WRITE && updates.length) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    backup = path.join(ROOT, `scripts/out/journals.import.pre-openalex-abbr-${stamp}.json`)
    fs.copyFileSync(INPUT, backup)
    writeJsonl(INPUT, journals)
  }

  const report = {
    generated_at: new Date().toISOString(),
    mode: WRITE ? 'write' : 'dry-run',
    input: path.relative(ROOT, INPUT),
    candidates: candidates.length,
    unique_issns: uniqueKeys.length,
    request_batches: batches.length,
    estimated_cost_usd: costUsd,
    matched_sources: sourceByIssn.size,
    ambiguous_issns: [...ambiguous],
    updated_records: updates.length,
    failures,
    updates,
    backup: backup ? path.relative(ROOT, backup) : ''
  }
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify({
    mode: report.mode,
    candidates: report.candidates,
    unique_issns: report.unique_issns,
    request_batches: report.request_batches,
    estimated_cost_usd: report.estimated_cost_usd,
    matched_sources: report.matched_sources,
    ambiguous_issns: report.ambiguous_issns.length,
    updated_records: report.updated_records,
    failures: report.failures.length,
    report: path.relative(ROOT, REPORT),
    backup: report.backup
  }, null, 2))
}

main().catch((error) => {
  console.error(error && error.stack || error)
  process.exit(1)
})
