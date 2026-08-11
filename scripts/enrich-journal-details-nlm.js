#!/usr/bin/env node
/** Fill missing journal abbreviations, publishers, and typed ISSNs from NLM Catalog. */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const INPUT = path.join(ROOT, 'scripts/out/journals.import.json')
const reportIndex = process.argv.indexOf('--report')
const REPORT = path.resolve(reportIndex >= 0 && process.argv[reportIndex + 1]
  ? process.argv[reportIndex + 1]
  : path.join(ROOT, 'scripts/out/nlm-detail-enrich-report-20260710.json'))
const applyIndex = process.argv.indexOf('--apply-report')
const APPLY_REPORT = applyIndex >= 0 && process.argv[applyIndex + 1] ? path.resolve(process.argv[applyIndex + 1]) : ''
const WRITE = process.argv.includes('--write')
const CJK_RE = /[\u3400-\u9fff]/
const BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'

function text(value) { return String(value || '').trim() }
function normIssn(value) {
  const raw = text(value).toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}
function cleanPublisher(value) { return text(value).replace(/[\s,;:.]+$/g, '').trim() }
function readJsonl(file) { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)) }
function writeJsonl(file, rows) { fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8') }
function chunks(values, size) {
  const result = []
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size))
  return result
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

async function getJson(endpoint, params) {
  const url = `${BASE}${endpoint}?${new URLSearchParams({ ...params, retmode: 'json', tool: 'MiraResearch' })}`
  let lastError = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } })
      if (response.status === 429 || response.status >= 500) {
        lastError = `HTTP ${response.status}`
        await sleep(1000 * (attempt + 1))
        continue
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
      return { ok: true, body: await response.json() }
    } catch (error) {
      lastError = String(error && error.message || error)
      await sleep(1000 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  return { ok: false, error: lastError || 'request-failed' }
}

function summaryIssns(summary) {
  const values = []
  for (const item of Array.isArray(summary && summary.issnlist) ? summary.issnlist : []) {
    const issn = normIssn(item && item.issn)
    if (issn) values.push({ issn, type: text(item.issntype) })
  }
  return values
}

function proposalFor(doc, key, summary) {
  summary = summary || {}
  const typed = summaryIssns(summary)
  const printIssn = typed.find((item) => /^print$/i.test(item.type))
  const electronicIssn = typed.find((item) => /^electronic$/i.test(item.type))
  const publicationInfo = Array.isArray(summary.publicationinfolist) ? summary.publicationinfolist : []
  const latestPublisher = [...publicationInfo].reverse().map((item) => cleanPublisher(item && item.publisher)).find(Boolean) || ''
  const abbr = text(summary.medlineta) || text(summary.isoabbreviation)
  const fields = {}
  if (!text(doc.abbr) && abbr) fields.abbr = abbr
  if (!text(doc.publisher) && latestPublisher) fields.publisher = latestPublisher
  if (!normIssn(doc.issn) && printIssn) fields.issn = printIssn.issn
  if (!normIssn(doc.eissn) && electronicIssn) fields.eissn = electronicIssn.issn
  if (!Object.keys(fields).length) return null
  return {
    _id: text(doc._id || doc.id), title: text(doc.title), queried_issn: key, fields,
    nlm_id: text(summary.nlmuniqueid || summary.uid), nlm_title: text(summary.titlemainlist && summary.titlemainlist[0] && summary.titlemainlist[0].title),
    nlm_record_revised: text(summary.daterevised)
  }
}

function applyProposals(journals, proposals) {
  const byId = new Map(journals.map((doc) => [text(doc._id || doc.id), doc]))
  const applied = []
  const skipped = []
  const fieldFillCounts = {}
  for (const proposal of proposals) {
    const doc = byId.get(text(proposal._id))
    const currentKey = doc ? (normIssn(doc.issn) || normIssn(doc.eissn)) : ''
    if (!doc || currentKey !== normIssn(proposal.queried_issn)) {
      skipped.push({ _id: text(proposal._id), queried_issn: normIssn(proposal.queried_issn), reason: 'record-missing-or-key-changed' })
      continue
    }
    const appliedFields = {}
    for (const [field, value] of Object.entries(proposal.fields || {})) {
      const missing = field === 'issn' || field === 'eissn' ? !normIssn(doc[field]) : !text(doc[field])
      if (!missing || !text(value)) continue
      doc[field] = value
      appliedFields[field] = value
      fieldFillCounts[field] = (fieldFillCounts[field] || 0) + 1
    }
    if (!Object.keys(appliedFields).length) {
      skipped.push({ _id: text(proposal._id), queried_issn: normIssn(proposal.queried_issn), reason: 'fields-already-present' })
      continue
    }
    doc.nlm_catalog_source = `https://www.ncbi.nlm.nih.gov/nlmcatalog/${proposal.nlm_id}`
    doc.nlm_catalog_updated = new Date().toISOString().slice(0, 10)
    applied.push({ ...proposal, fields: appliedFields })
  }
  return { applied, skipped, fieldFillCounts }
}

async function main() {
  const journals = readJsonl(INPUT)
  if (APPLY_REPORT) {
    const sourceReport = JSON.parse(fs.readFileSync(APPLY_REPORT, 'utf8'))
    const proposals = Array.isArray(sourceReport.updates) ? sourceReport.updates : []
    const { applied, skipped, fieldFillCounts } = applyProposals(journals, proposals)
    let backup = ''
    if (WRITE && applied.length) {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      backup = path.join(ROOT, `scripts/out/journals.import.pre-nlm-enrich-${stamp}.json`)
      fs.copyFileSync(INPUT, backup)
      writeJsonl(INPUT, journals)
    }
    const report = {
      generated_at: new Date().toISOString(), mode: WRITE ? 'write-from-report' : 'dry-run-from-report',
      input: path.relative(ROOT, INPUT), source_report: path.relative(ROOT, APPLY_REPORT), proposed_records: proposals.length,
      updated_records: applied.length, field_fill_counts: fieldFillCounts, skipped, updates: applied,
      backup: backup ? path.relative(ROOT, backup) : ''
    }
    fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
    console.log(JSON.stringify({ mode: report.mode, proposed_records: proposals.length, updated_records: applied.length, field_fill_counts: fieldFillCounts, skipped: skipped.length, backup: report.backup, report: path.relative(ROOT, REPORT) }, null, 2))
    return
  }

  const candidates = journals.filter((doc) => {
    const key = normIssn(doc.issn) || normIssn(doc.eissn)
    return key && !CJK_RE.test(text(doc.title)) && (!text(doc.abbr) || !text(doc.publisher) || !normIssn(doc.issn) || !normIssn(doc.eissn))
  })
  const uniqueKeys = [...new Set(candidates.map((doc) => normIssn(doc.issn) || normIssn(doc.eissn)))]
  const summaryByIssn = new Map()
  const ambiguous = new Set()
  const failures = []
  const batches = chunks(uniqueKeys, 40)

  for (let index = 0; index < batches.length; index++) {
    const keys = batches[index]
    const term = keys.map((key) => `${key}[issn]`).join(' OR ')
    const search = await getJson('esearch.fcgi', { db: 'nlmcatalog', term, retmax: '200' })
    if (!search.ok) {
      failures.push({ batch: index + 1, stage: 'esearch', issns: keys, error: search.error })
      continue
    }
    const ids = Array.isArray(search.body && search.body.esearchresult && search.body.esearchresult.idlist)
      ? search.body.esearchresult.idlist : []
    await sleep(380)
    if (!ids.length) {
      console.log(`batch ${index + 1}/${batches.length}: 0 records`)
      continue
    }
    const summaryResponse = await getJson('esummary.fcgi', { db: 'nlmcatalog', id: ids.join(','), version: '2.0' })
    if (!summaryResponse.ok) {
      failures.push({ batch: index + 1, stage: 'esummary', issns: keys, ids, error: summaryResponse.error })
      continue
    }
    const result = summaryResponse.body && summaryResponse.body.result || {}
    for (const id of Array.isArray(result.uids) ? result.uids : []) {
      const summary = result[id]
      for (const item of summaryIssns(summary)) {
        if (!keys.includes(item.issn)) continue
        if (summaryByIssn.has(item.issn) && text(summaryByIssn.get(item.issn).uid) !== text(summary.uid)) ambiguous.add(item.issn)
        else summaryByIssn.set(item.issn, summary)
      }
    }
    console.log(`batch ${index + 1}/${batches.length}: ${ids.length} records`)
    await sleep(380)
  }

  const updates = []
  const fieldFillCounts = {}
  for (const doc of candidates) {
    const key = normIssn(doc.issn) || normIssn(doc.eissn)
    const proposal = ambiguous.has(key) ? null : proposalFor(doc, key, summaryByIssn.get(key))
    if (!proposal) continue
    updates.push(proposal)
    for (const field of Object.keys(proposal.fields)) fieldFillCounts[field] = (fieldFillCounts[field] || 0) + 1
  }
  const report = {
    generated_at: new Date().toISOString(), mode: 'dry-run', input: path.relative(ROOT, INPUT), candidates: candidates.length,
    unique_issns: uniqueKeys.length, request_batches: batches.length, matched_issns: summaryByIssn.size,
    ambiguous_issns: [...ambiguous], proposed_records: updates.length, field_fill_counts: fieldFillCounts, failures, updates
  }
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify({ mode: report.mode, candidates: candidates.length, matched_issns: summaryByIssn.size, ambiguous_issns: ambiguous.size, proposed_records: updates.length, field_fill_counts: fieldFillCounts, failures: failures.length, report: path.relative(ROOT, REPORT) }, null, 2))
}

main().catch((error) => { console.error(error && error.stack || error); process.exit(1) })
