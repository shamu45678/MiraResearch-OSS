#!/usr/bin/env node
/** Fill missing non-Chinese journal publishers from exact-ISSN OpenAlex Sources. */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const INPUT = path.join(ROOT, 'scripts/out/journals.import.json')
const reportIndex = process.argv.indexOf('--report')
const REPORT = path.resolve(reportIndex >= 0 && process.argv[reportIndex + 1]
  ? process.argv[reportIndex + 1]
  : path.join(ROOT, 'scripts/out/openalex-publisher-enrich-report-20260710.json'))
const applyIndex = process.argv.indexOf('--apply-report')
const APPLY_REPORT = applyIndex >= 0 && process.argv[applyIndex + 1] ? path.resolve(process.argv[applyIndex + 1]) : ''
const WRITE = process.argv.includes('--write')
const CJK_RE = /[\u3400-\u9fff]/
const UA = 'MiraResearch-journal-enrichment/1.0'

function text(value) { return String(value || '').trim() }
function normIssn(value) {
  const raw = text(value).toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}
function readJsonl(file) { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)) }
function writeJsonl(file, rows) { fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8') }
function chunks(values, size) {
  const result = []
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size))
  return result
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

async function fetchSources(issns) {
  const params = new URLSearchParams({
    filter: `issn:${issns.join('|')}`,
    per_page: '100',
    select: 'id,display_name,host_organization,host_organization_name,issn,type,homepage_url'
  })
  const url = `https://api.openalex.org/sources?${params}`
  let lastError = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { 'user-agent': UA, accept: 'application/json' } })
      if (response.status === 429 || response.status >= 500) {
        lastError = `HTTP ${response.status}`
        await sleep(1000 * (attempt + 1))
        continue
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
      const body = await response.json()
      return { ok: true, results: Array.isArray(body.results) ? body.results : [], cost_usd: Number(body && body.meta && body.meta.cost_usd) || 0 }
    } catch (error) {
      lastError = String(error && error.message || error)
      await sleep(1000 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  return { ok: false, results: [], error: lastError || 'request-failed', cost_usd: 0 }
}

function applyProposals(journals, proposals) {
  const byId = new Map(journals.map((doc) => [text(doc._id || doc.id), doc]))
  const applied = []
  const skipped = []
  for (const proposal of proposals) {
    const doc = byId.get(text(proposal._id))
    const key = doc ? (normIssn(doc.issn) || normIssn(doc.eissn)) : ''
    if (!doc || key !== normIssn(proposal.queried_issn) || text(doc.publisher) || !text(proposal.publisher)) {
      skipped.push({ _id: text(proposal._id), queried_issn: normIssn(proposal.queried_issn), reason: 'record-missing-key-changed-or-publisher-present' })
      continue
    }
    doc.publisher = text(proposal.publisher)
    doc.openalex_publisher_source = text(proposal.openalex_source_id)
    doc.openalex_publisher_updated = new Date().toISOString().slice(0, 10)
    applied.push(proposal)
  }
  return { applied, skipped }
}

async function main() {
  const journals = readJsonl(INPUT)
  if (APPLY_REPORT) {
    const sourceReport = JSON.parse(fs.readFileSync(APPLY_REPORT, 'utf8'))
    const proposals = Array.isArray(sourceReport.updates) ? sourceReport.updates : []
    const { applied, skipped } = applyProposals(journals, proposals)
    let backup = ''
    if (WRITE && applied.length) {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      backup = path.join(ROOT, `scripts/out/journals.import.pre-openalex-publisher-${stamp}.json`)
      fs.copyFileSync(INPUT, backup)
      writeJsonl(INPUT, journals)
    }
    const report = {
      generated_at: new Date().toISOString(), mode: WRITE ? 'write-from-report' : 'dry-run-from-report',
      input: path.relative(ROOT, INPUT), source_report: path.relative(ROOT, APPLY_REPORT),
      proposed_records: proposals.length, updated_records: applied.length, skipped, updates: applied,
      backup: backup ? path.relative(ROOT, backup) : ''
    }
    fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
    console.log(JSON.stringify({ mode: report.mode, proposed_records: proposals.length, updated_records: applied.length, skipped: skipped.length, backup: report.backup, report: path.relative(ROOT, REPORT) }, null, 2))
    return
  }

  const candidates = journals.filter((doc) => {
    const key = normIssn(doc.issn) || normIssn(doc.eissn)
    return key && !CJK_RE.test(text(doc.title)) && !text(doc.publisher)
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
      if (text(source.type) !== 'journal') continue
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
    const source = ambiguous.has(key) ? null : sourceByIssn.get(key)
    const publisher = text(source && source.host_organization_name)
    if (!publisher) continue
    updates.push({
      _id: text(doc._id || doc.id), title: text(doc.title), queried_issn: key, publisher,
      openalex_source_id: text(source.id), openalex_display_name: text(source.display_name),
      host_organization_id: text(source.host_organization), homepage_url: text(source.homepage_url)
    })
  }

  const report = {
    generated_at: new Date().toISOString(), mode: 'dry-run', input: path.relative(ROOT, INPUT),
    candidates: candidates.length, unique_issns: uniqueKeys.length, request_batches: batches.length,
    estimated_cost_usd: costUsd, matched_sources: sourceByIssn.size, ambiguous_issns: [...ambiguous],
    proposed_records: updates.length, failures, updates
  }
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify({ mode: report.mode, candidates: candidates.length, matched_sources: sourceByIssn.size, ambiguous_issns: ambiguous.size, proposed_records: updates.length, failures: failures.length, report: path.relative(ROOT, REPORT) }, null, 2))
}

main().catch((error) => { console.error(error && error.stack || error); process.exit(1) })
