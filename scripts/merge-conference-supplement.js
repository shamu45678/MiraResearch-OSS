#!/usr/bin/env node
'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const SUPPLEMENT_DATE = '2026-07-11'
const SUPPLEMENT_NAME = 'CCF_EI_会议补充信息工作包_20260711'

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    out[key.slice(2)] = argv[i + 1]
    i += 1
  }
  return out
}

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function norm(value) {
  return text(value)
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
}

function stableId(type, key) {
  const hash = crypto.createHash('sha1').update(`${type}|${norm(key)}`).digest('hex').slice(0, 24)
  return `conf-${hash}`
}

function normIssn(value) {
  const raw = text(value).toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}

function splitYears(value) {
  return text(value).split(/[,，;；|\s]+/).map(Number).filter((year) => Number.isFinite(year) && year > 1900)
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function readJsonl(file) {
  return fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
}

function uniqueKey(row) {
  return `${norm(row.abbr || row.conference_acronym)}|${norm(row.rank || row.ccf_rank)}`
}

function searchText(doc) {
  return [
    doc.title, doc.abbr, doc.organizer_candidate, doc.publisher,
    doc.issn, doc.eissn, doc.isbn13, doc.ccf_rank, doc.ccf_category,
    doc.frequency, ...(doc.subjects || []), ...(doc.indexed_years || [])
  ].map(text).filter(Boolean).join(' | ')
}

function setText(doc, field, value) {
  const clean = text(value)
  if (clean) doc[field] = clean
}

function addTag(doc, tag) {
  const tags = Array.isArray(doc.source_tags) ? doc.source_tags.slice() : []
  if (!tags.includes(tag)) tags.push(tag)
  doc.source_tags = tags
}

function applySupplement(doc, row, type) {
  const isCcf = type === 'ccf'
  const publisher = isCcf ? (row.publisher_enriched || row.publisher) : row.publisher
  setText(doc, 'organizer_candidate', row.organizer_candidate)
  setText(doc, 'organizer_basis', row.organizer_basis)
  setText(doc, 'organizer_confidence', row.organizer_confidence)
  setText(doc, 'publisher', publisher)
  if (text(row.frequency) && text(row.frequency) !== '未确认') {
    setText(doc, 'frequency', row.frequency)
    setText(doc, 'frequency_basis', row.frequency_basis)
    setText(doc, 'frequency_confidence', row.frequency_confidence)
  }

  const issn = normIssn(row.issn)
  const eissn = normIssn(row.eissn)
  const isbn = text(row.latest_isbn13).replace(/[^0-9X]/gi, '')
  if (issn) doc.issn = issn
  if (eissn) doc.eissn = eissn
  if (isbn) doc.isbn13 = isbn
  setText(doc, 'identifier_note', row.identifier_note)
  setText(doc, 'issn_matched_book_series', row.issn_matched_book_series)
  setText(doc, 'issn_match_confidence', row.issn_match_confidence)

  if (isCcf) {
    const years = splitYears(row.ei_indexed_years_2020_2026)
    if (years.length) doc.ei_indexed_years = years
    if (Number(row.ei_latest_indexed_year)) doc.ei_latest_indexed_year = Number(row.ei_latest_indexed_year)
    setText(doc, 'ei_matched_latest_proceeding', row.ei_matched_latest_proceeding)
    setText(doc, 'ei_match_confidence', row.ei_match_confidence)
    setText(doc, 'matching_note', row.matching_note)
  } else {
    setText(doc, 'latest_isbn_source_title', row.latest_isbn_source_title)
    setText(doc, 'enrichment_method', row.enrichment_method)
  }

  doc.supplement = {
    source: SUPPLEMENT_NAME,
    updated_at: SUPPLEMENT_DATE,
    organizer_is_candidate: !!text(row.organizer_candidate),
    frequency_is_inferred: !!text(row.frequency) && text(row.frequency) !== '未确认'
  }
  addTag(doc, '2026-07-11 补充信息')
  doc.search_text = searchText(doc)
  return doc
}

function mergeConferenceSupplement({ baseFile, supplementDir }) {
  const docs = readJsonl(baseFile)
  const ccfRows = readJson(path.join(supplementDir, 'ccf_conferences_enriched_2026.json'))
  const eiRows = readJson(path.join(supplementDir, 'ei_active_series_enriched_2024_2026.json'))
  const ccfById = new Map(ccfRows.map((row) => [stableId('ccf', row.full_name), row]))
  const eiById = new Map(eiRows.map((row) => [stableId('ei-series', row.representative_name || row.latest_proceeding_title), row]))
  const ccfFallback = new Map()
  ccfRows.forEach((row) => {
    const key = uniqueKey(row)
    const values = ccfFallback.get(key) || []
    values.push(row)
    ccfFallback.set(key, values)
  })
  const eiFallback = new Map()
  eiRows.forEach((row) => {
    const key = norm(row.acronym || row.acronym_enriched)
    if (!key) return
    const values = eiFallback.get(key) || []
    values.push(row)
    eiFallback.set(key, values)
  })

  const stats = {
    base_total: docs.length,
    ccf: { direct: 0, fallback: 0, unmatched: 0 },
    ei_series: { direct: 0, fallback: 0, unmatched: 0 },
    fields: { organizer_candidate: 0, frequency: 0, issn_or_eissn: 0, isbn13: 0 }
  }

  const merged = docs.map((source) => {
    const doc = { ...source }
    let row = null
    let type = ''
    if (doc.catalog_type === 'ccf') {
      type = 'ccf'
      row = ccfById.get(doc._id) || null
      if (row) stats.ccf.direct += 1
      else {
        const candidates = ccfFallback.get(uniqueKey(doc)) || []
        if (candidates.length === 1) {
          row = candidates[0]
          stats.ccf.fallback += 1
        } else {
          stats.ccf.unmatched += 1
        }
      }
    } else if (doc.catalog_type === 'ei_series') {
      type = 'ei_series'
      row = eiById.get(doc._id) || null
      if (row) stats.ei_series.direct += 1
      else {
        const candidates = eiFallback.get(norm(doc.abbr)) || []
        if (candidates.length === 1) {
          row = candidates[0]
          stats.ei_series.fallback += 1
        } else {
          stats.ei_series.unmatched += 1
        }
      }
    }
    if (!row) return doc
    const enriched = applySupplement(doc, row, type)
    if (enriched.organizer_candidate) stats.fields.organizer_candidate += 1
    if (enriched.frequency) stats.fields.frequency += 1
    if (enriched.issn || enriched.eissn) stats.fields.issn_or_eissn += 1
    if (enriched.isbn13) stats.fields.isbn13 += 1
    return enriched
  })
  return { docs: merged, summary: stats }
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (!opts.base || !opts.supplement || !opts.out) {
    throw new Error('usage: node scripts/merge-conference-supplement.js --base <conferences.import.json> --supplement <supplement-dir> --out <output-dir>')
  }
  const { docs, summary } = mergeConferenceSupplement({
    baseFile: path.resolve(opts.base),
    supplementDir: path.resolve(opts.supplement)
  })
  const outDir = path.resolve(opts.out)
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'conferences.import.json'), docs.map((doc) => JSON.stringify(doc)).join('\n') + '\n', 'utf8')
  fs.writeFileSync(path.join(outDir, 'conference-supplement-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(summary, null, 2))
}

if (require.main === module) main()

module.exports = { mergeConferenceSupplement, stableId, normIssn }
