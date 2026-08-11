#!/usr/bin/env node
'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const SOURCE_DATE = '2026-07-11'
const UPDATED_AT = Date.parse(`${SOURCE_DATE}T00:00:00Z`)

function parseArgs(argv) {
  const out = { source: '', out: '' }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source') out.source = argv[++i] || ''
    else if (argv[i] === '--out') out.out = argv[++i] || ''
  }
  if (!out.source) throw new Error('缺少 --source，须指向会议目录工作包解压目录')
  return out
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
}

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function norm(value) {
  return text(value).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
}

function splitPipe(value) {
  return text(value).split(/\s*\|\s*/).map(text).filter(Boolean)
}

function splitYears(value) {
  return text(value).split(/\s*,\s*/).map(Number).filter((year) => year >= 1900 && year <= 2100)
}

function stableId(type, key) {
  const hash = crypto.createHash('sha1').update(`${type}|${key}`).digest('hex').slice(0, 24)
  return `conf-${hash}`
}

function searchText(doc) {
  return [
    doc.title, doc.abbr, doc.publisher, doc.ccf_rank, doc.ccf_category,
    doc.isbn13, ...(doc.subjects || []), ...(doc.indexed_years || [])
  ].map(text).filter(Boolean).join(' | ')
}

function mergeUseful(base, next) {
  const out = { ...base }
  for (const [key, value] of Object.entries(next)) {
    if ((out[key] === '' || out[key] === null || out[key] === undefined) && value !== '' && value !== null && value !== undefined) {
      out[key] = value
    }
  }
  return out
}

function dedupe(rows, keyOf) {
  const byKey = new Map()
  let removed = 0
  for (const row of rows) {
    const key = keyOf(row)
    if (!byKey.has(key)) byKey.set(key, row)
    else {
      byKey.set(key, mergeUseful(byKey.get(key), row))
      removed += 1
    }
  }
  return { rows: [...byKey.values()], removed }
}

function buildCcf(rows) {
  return rows.map((row) => {
    const title = text(row.full_name)
    const doc = {
      _id: stableId('ccf', norm(title)),
      record_type: 'conference',
      catalog_type: 'ccf',
      catalog_label: 'CCF 推荐会议',
      title,
      abbr: text(row.abbr),
      publisher: text(row.publisher),
      subjects: [text(row.category)].filter(Boolean),
      ccf_rank: text(row.rank).toUpperCase(),
      ccf_category: text(row.category),
      ccf_edition: text(row.edition),
      homepage_url: text(row.url),
      source_url: text(row.official_source_url),
      source_note: '中国计算机学会 2026 年第七版推荐目录；等级与 EI 收录状态是不同维度。',
      source_tags: ['CCF'],
      updated_at: UPDATED_AT
    }
    doc.search_text = searchText(doc)
    return doc
  })
}

function buildEiSeries(rows) {
  return rows.map((row) => {
    const title = text(row.representative_name) || text(row.latest_proceeding_title)
    const years = splitYears(row.indexed_years_2020_2026)
    const doc = {
      _id: stableId('ei-series', norm(title)),
      record_type: 'conference',
      catalog_type: 'ei_series',
      catalog_label: 'EI 活跃系列',
      title,
      abbr: text(row.acronym),
      publisher: text(row.publisher_mode),
      country_region: text(row.country_region_mode),
      language: text(row.language_mode),
      subjects: splitPipe(row.top_subjects),
      ei_indexed: true,
      latest_indexed_year: Number(row.latest_indexed_year) || null,
      indexed_years: years,
      indexed_record_count: Number(row.indexed_record_count_2020_2026) || 0,
      latest_proceeding_title: text(row.latest_proceeding_title),
      source_url: text(row.source_url),
      source_note: '基于 Compendex 官方届次记录按简称与规范化标题启发式聚类；最终应回查具体届次。',
      source_tags: ['EI'],
      updated_at: UPDATED_AT
    }
    doc.search_text = searchText(doc)
    return doc
  })
}

function buildEiProceedings(rows) {
  return rows.map((row) => {
    const title = text(row.source_title)
    const years = splitYears(row.detected_years)
    const isbn = text(row.isbn13).replace(/[^0-9X]/gi, '')
    const doc = {
      _id: stableId('ei-proceeding', `${norm(title)}|${isbn}`),
      record_type: 'conference',
      catalog_type: 'ei_proceeding',
      catalog_label: 'EI 会议届次',
      title,
      abbr: '',
      isbn13: isbn,
      publisher: text(row.publisher),
      country_region: text(row.country_region),
      language: text(row.language),
      subjects: splitPipe(row.subjects),
      ei_indexed: true,
      latest_indexed_year: Number(row.latest_detected_year) || null,
      indexed_years: years,
      active_window_label: text(row.active_window_flag),
      source_list_updated: text(row.source_list_updated),
      source_url: text(row.source_url),
      source_note: 'Compendex Source List 的会议论文集来源记录；具体论文是否入库仍需在 Engineering Village 核验。',
      source_tags: ['EI'],
      updated_at: UPDATED_AT
    }
    doc.search_text = searchText(doc)
    return doc
  })
}

function buildCatalog(sourceDir) {
  const ccfRaw = readJson(path.join(sourceDir, 'ccf_conferences_2026.json'))
  const seriesRaw = readJson(path.join(sourceDir, 'ei_active_series_2024_2026.json'))
  const proceedingsRaw = readJson(path.join(sourceDir, 'ei_proceedings_2020_2026.json'))
  const ccf = dedupe(buildCcf(ccfRaw), (row) => `${row.catalog_type}|${norm(row.title)}`)
  const series = dedupe(buildEiSeries(seriesRaw), (row) => `${row.catalog_type}|${norm(row.title)}`)
  const proceedings = dedupe(buildEiProceedings(proceedingsRaw), (row) => `${row.catalog_type}|${norm(row.title)}|${row.isbn13}`)
  const docs = [...ccf.rows, ...series.rows, ...proceedings.rows]
  return {
    docs,
    summary: {
      generated_at: SOURCE_DATE,
      input: { ccf: ccfRaw.length, ei_series: seriesRaw.length, ei_proceedings: proceedingsRaw.length },
      output: { ccf: ccf.rows.length, ei_series: series.rows.length, ei_proceedings: proceedings.rows.length, total: docs.length },
      duplicates_removed: { ccf: ccf.removed, ei_series: series.removed, ei_proceedings: proceedings.removed },
      excluded: { ei_current_book_series: 1274, reason: 'Book-Series 可能包含非会议丛书，未直接并入会议集合。' },
      collection: 'conferences',
      import_file: 'conferences.import.json'
    }
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const sourceDir = path.resolve(opts.source)
  const outDir = path.resolve(opts.out || path.join(__dirname, 'out', 'conference-catalog-20260711'))
  const { docs, summary } = buildCatalog(sourceDir)
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'conferences.import.json'), docs.map((doc) => JSON.stringify(doc)).join('\n') + '\n', 'utf8')
  fs.writeFileSync(path.join(outDir, 'conference-catalog-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(summary, null, 2))
}

if (require.main === module) main()

module.exports = { buildCatalog, norm, stableId }
