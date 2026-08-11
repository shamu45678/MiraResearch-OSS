#!/usr/bin/env node
'use strict'

const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const inputPath = path.join(root, 'scripts', 'out', 'journals.import.json')
const eiPath = path.join(root, 'scripts', 'out', 'ei-compendex', 'ei_compendex_journals_052026.csv')
const chinesePath = path.join(root, 'scripts', 'out', 'ei-compendex', 'ei_compendex_chinese_journals_052026.csv')
const summaryPath = path.join(root, 'scripts', 'out', 'ei-compendex', 'ei_merge_summary.json')

function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? raw.slice(0, 4) + '-' + raw.slice(4) : ''
}

function normTitle(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function compact(input) {
  return String(input || '').replace(/\s+/g, ' ').trim()
}

function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        field += c
      }
    } else if (c === '"') {
      quoted = true
    } else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\r') {
      // Wait for \n.
    } else if (c === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += c
    }
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((v) => compact(v)))
}

function csvObjects(file) {
  const rows = parseCSV(fs.readFileSync(file, 'utf8'))
  const header = rows[0].map((h) => compact(h))
  return rows.slice(1).map((row) => {
    const out = {}
    header.forEach((key, index) => {
      out[key] = compact(row[index])
    })
    return out
  })
}

function loadJsonl(file) {
  return fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function writeJsonl(file, rows) {
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8')
}

function addIndex(map, key, item) {
  if (key && !map.has(key)) map.set(key, item)
}

// 期刊真名只有一个：中文期刊的正式刊名应为中文，英文/罗马化转写只作为检索别名（alt_title）。
function loadChineseTitles() {
  if (!fs.existsSync(chinesePath)) return new Map()
  const rows = csvObjects(chinesePath)
  const map = new Map()
  rows.forEach((row) => {
    const title = compact(row['CHINESE TITLE (中文刊名)'])
    if (!title || /^[-—]+$/.test(title)) return
    ;['PRINT ISSN', 'ONLINE ISSN'].forEach((key) => {
      const issn = normIssn(row[key])
      if (issn) addIndex(map, issn, title)
    })
  })
  return map
}

function eiSubjects(row) {
  const list = []
  for (let i = 1; i <= 8; i += 1) {
    const value = compact(row[`Subject ${i}`])
    if (value && value !== '-') list.push(value)
  }
  return Array.from(new Set(list))
}

function eiMeta(row) {
  return {
    source_title: compact(row['Source title']),
    source_type: compact(row['Source type']),
    issn: normIssn(row.ISSN),
    eissn: normIssn(row.EISSN),
    publisher: compact(row.Publisher),
    country_region: compact(row['Country/Region']),
    language: compact(row.Language),
    subjects: eiSubjects(row),
    source_file: 'CPXSourceList_052026_official.xlsx',
    source_note: 'EI Compendex Source List 05/2026'
  }
}

function mergeEi(doc, meta) {
  const subjects = Array.from(new Set([...(doc.subjects || []), ...meta.subjects].filter(Boolean)))
  const next = {
    ...doc,
    publisher: doc.publisher || meta.publisher,
    subjects: subjects.length ? subjects : doc.subjects,
    ei: true,
    ei_compendex: meta,
    ei_subjects: meta.subjects
  }
  delete next.title_cn
  if (meta.chinese_title && next.title !== meta.chinese_title) {
    next.alt_title = next.alt_title || next.title || ''
    next.title = meta.chinese_title
  } else {
    next.alt_title = next.alt_title || ''
  }
  return next
}

function createEiOnly(meta, now) {
  const primaryId = meta.issn || meta.eissn
  const title = meta.chinese_title || meta.source_title
  const altTitle = meta.chinese_title ? meta.source_title : ''
  return {
    _id: primaryId,
    issn: meta.issn,
    eissn: meta.eissn,
    title,
    alt_title: altTitle,
    abbr: '',
    publisher: meta.publisher,
    if_value: null,
    if_year: null,
    jcr_quartile: '',
    jcr_category: meta.subjects[0] || 'EI Compendex',
    subjects: meta.subjects.length ? meta.subjects : ['EI Compendex'],
    oa: false,
    oa_percent: null,
    jif_5y: null,
    jif_rank: '',
    category_details: '',
    metrics_by_year: [],
    data_source: 'EI Compendex Source List 05/2026',
    source_note: 'For reference only; verify with the official database.',
    updated: '2026-07-04',
    updated_at: now,
    ei: true,
    ei_compendex: meta,
    ei_subjects: meta.subjects
  }
}

function backup(file) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const backupPath = file.replace(/\.json$/, `.pre-ei-${stamp}.json`)
  fs.copyFileSync(file, backupPath)
  return backupPath
}

function main() {
  if (!fs.existsSync(inputPath)) throw new Error(`Missing ${inputPath}`)
  if (!fs.existsSync(eiPath)) throw new Error(`Missing ${eiPath}`)

  const journals = loadJsonl(inputPath)
  const eiRows = csvObjects(eiPath)
  const chineseTitles = loadChineseTitles()
  const byIssn = new Map()
  const byTitle = new Map()
  journals.forEach((doc) => {
    addIndex(byIssn, normIssn(doc.issn), doc)
    addIndex(byIssn, normIssn(doc.eissn), doc)
    addIndex(byTitle, normTitle(doc.title), doc)
  })

  const now = Date.now()
  const seenEi = new Set()
  let matched = 0
  let added = 0
  let duplicateEiRows = 0
  let skippedNoId = 0
  let chineseTitlesApplied = 0

  eiRows.forEach((row) => {
    const meta = eiMeta(row)
    meta.chinese_title = chineseTitles.get(meta.issn) || chineseTitles.get(meta.eissn) || ''
    if (meta.chinese_title) chineseTitlesApplied += 1
    const titleKey = normTitle(meta.source_title)
    const ids = [meta.issn, meta.eissn].filter(Boolean)
    const key = ids.length ? ids.join('|') : titleKey
    if (!key) {
      skippedNoId += 1
      return
    }
    if (seenEi.has(key)) {
      duplicateEiRows += 1
      return
    }
    seenEi.add(key)

    let target = ids.map((id) => byIssn.get(id)).find(Boolean)
    if (!target && titleKey) target = byTitle.get(titleKey)

    if (target) {
      const merged = mergeEi(target, meta)
      Object.keys(target).forEach((field) => delete target[field])
      Object.assign(target, merged)
      ids.forEach((id) => addIndex(byIssn, id, target))
      matched += 1
      return
    }

    const created = createEiOnly(meta, now)
    journals.push(created)
    addIndex(byIssn, created.issn, created)
    addIndex(byIssn, created.eissn, created)
    addIndex(byTitle, titleKey, created)
    added += 1
  })

  // 一个期刊只有一个真名：title_cn 从未被填过，直接淘汰；alt_title 只在存在别名（如中文期刊的
  // EI 英文/罗马化转写名）时才有值，仅用于检索匹配，不作为展示名称。
  journals.forEach((doc) => {
    delete doc.title_cn
    if (doc.alt_title === undefined) doc.alt_title = ''
  })

  const backupPath = backup(inputPath)
  writeJsonl(inputPath, journals)

  const summary = {
    input: path.relative(root, inputPath),
    ei_input: path.relative(root, eiPath),
    chinese_input: path.relative(root, chinesePath),
    backup: path.relative(root, backupPath),
    before_rows: journals.length - added,
    after_rows: journals.length,
    ei_rows: eiRows.length,
    matched_existing: matched,
    added_ei_only: added,
    duplicate_ei_rows: duplicateEiRows,
    skipped_no_id_or_title: skippedNoId,
    chinese_titles_applied: chineseTitlesApplied,
    updated_at: new Date().toISOString()
  }
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(summary, null, 2))
}

if (require.main === module) main()

module.exports = { createEiOnly }
