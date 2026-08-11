#!/usr/bin/env node
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const root = path.resolve(__dirname, '..')
const { cleanJournalTitle } = require(path.join(root, 'miniprogram', 'utils', 'journalTitle.js'))
const inputPath = path.join(root, 'scripts', 'out', 'journals.import.json')
const domesticPath = path.join(root, 'scripts', 'out', 'domestic-indexes', 'domestic_journal_indexes_latest.json')
const metadataPath = path.join(root, 'scripts', 'out', 'domestic-indexes', 'metadata.json')
const summaryPath = path.join(root, 'scripts', 'out', 'domestic-indexes', 'domestic_merge_summary.json')

const INDEX_META = {
  pku_core: { label: '北核', order: 1 },
  cssci: { label: 'CSSCI', order: 2 },
  cscd: { label: 'CSCD', order: 3 },
  cstpcd: { label: '科技核心', order: 4 },
  ami: { label: 'AMI', order: 5 }
}

const CLASSIFICATION_INDEXES = new Set(['pku_core', 'cssci', 'cscd'])
const WEAK_ONLY_INDEXES = new Set(['ami', 'cstpcd'])

function compact(input) {
  return String(input || '').replace(/\s+/g, ' ').trim()
}

function cleanCjkSpaces(input) {
  let text = compact(input)
  let prev = ''
  while (text !== prev) {
    prev = text
    text = text.replace(/([\u4e00-\u9fff、，。；：·])\s+(?=[\u4e00-\u9fff、，。；：·])/g, '$1')
  }
  return text
}

function cleanTitle(input) {
  return cleanJournalTitle(compact(input))
}

function hasCjk(input) {
  return /[\u4e00-\u9fff]/.test(String(input || ''))
}

function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? raw.slice(0, 4) + '-' + raw.slice(4) : ''
}

function normTitle(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/[（）]/g, (m) => (m === '（' ? '(' : ')'))
    .replace(/[·・．]/g, '.')
    .replace(/&/g, 'and')
    .replace(/[\s"'“”‘’《》〈〉【】\[\]{}()（）.,，。:：;；、\-—_/|]+/g, '')
    .trim()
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

function addTitleIndex(map, title, item) {
  const key = normTitle(title)
  if (key) addIndex(map, key, item)
}

function addAltTitle(doc, title) {
  const value = compact(title)
  if (!value || value === doc.title) return
  const list = String(doc.alt_title || '')
    .split(/[;；|｜]/)
    .map(compact)
    .filter(Boolean)
  if (!list.some((item) => normTitle(item) === normTitle(value))) list.push(value)
  doc.alt_title = list.join('; ')
}

function uniqueTexts(list) {
  const seen = new Set()
  return (list || [])
    .map(cleanCjkSpaces)
    .filter(Boolean)
    .filter((item) => {
      const key = item.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

function sameTexts(a, b) {
  if (a.length !== b.length) return false
  return a.every((item, index) => item === b[index])
}

function sourceByKey(metadata) {
  const out = {}
  ;((metadata && metadata.sources) || []).forEach((source) => {
    out[source.key] = source
  })
  return out
}

function hasJcrEvidence(doc) {
  return !!(
    compact(doc && doc.jcr_category) ||
    compact(doc && doc.category_details) ||
    (Array.isArray(doc && doc.metrics_by_year) && doc.metrics_by_year.length) ||
    doc && doc.if_value !== null && doc.if_value !== undefined && doc.if_value !== ''
  )
}

function hasEiEvidence(doc) {
  return !!(doc && (doc.ei || doc.ei_compendex))
}

function isWeakOnlyDomesticDoc(doc) {
  const indexes = Array.isArray(doc && doc.domestic_indexes) ? doc.domestic_indexes : []
  if (!indexes.length) return false
  const codes = Array.from(new Set(indexes.map((item) => item && item.code).filter(Boolean)))
  if (!codes.length || !codes.every((code) => WEAK_ONLY_INDEXES.has(code))) return false
  return !hasJcrEvidence(doc) && !hasEiEvidence(doc)
}

function domesticEntry(row, source) {
  const meta = INDEX_META[row.index] || { label: row.index, order: 99 }
  const title = cleanTitle(row.title)
  const entry = {
    code: row.index,
    label: meta.label,
    version: row.version,
    serial: row.serial,
    title,
    source_url: row.source_url || (source && source.source_url) || ''
  }
  if (title && title !== compact(row.title)) entry.raw_title = compact(row.title)
  if (row.category) entry.category = row.category
  if (row.category_rank) entry.category_rank = row.category_rank
  if (row.subject) entry.subject = row.subject
  if (row.issn) entry.issn = normIssn(row.issn)
  if (row.library) entry.library = row.library
  if (row.grade) entry.grade = row.grade
  if (row.section) entry.section = row.section
  // AMI 外文刊的“中文刊名”仅作参考信息保留在条目里；预公布版存在把别刊
  // 名字印成中文刊名的错误（如 Journal of Urban Management → 城市规划学刊），
  // 因此绝不能拿它参与标题匹配或写入 alt_title。
  if (row.title_cn) entry.title_cn = compact(row.title_cn)
  return entry
}

function classificationValues(entry) {
  if (!entry || !CLASSIFICATION_INDEXES.has(entry.code)) return []
  if (entry.code === 'pku_core') return uniqueTexts([entry.category])
  if (entry.code === 'cssci') return uniqueTexts([entry.subject || entry.category])
  if (entry.code === 'cscd') return uniqueTexts([entry.category || entry.subject || entry.library])
  return []
}

function buildDomesticClassifications(list) {
  const out = {}
  ;(list || []).forEach((entry) => {
    if (!entry || !CLASSIFICATION_INDEXES.has(entry.code)) return
    const values = classificationValues(entry)
    if (!values.length) return
    const meta = INDEX_META[entry.code] || { label: entry.code }
    out[entry.code] = {
      label: meta.label,
      version: compact(entry.version),
      categories: values
    }
    if (entry.category_rank) out[entry.code].category_rank = entry.category_rank
    if (entry.library && entry.code === 'cscd') out[entry.code].library = compact(entry.library)
  })
  return out
}

function applyDomesticClassifications(doc) {
  const list = Array.isArray(doc.domestic_indexes) ? doc.domestic_indexes : []
  const classifications = buildDomesticClassifications(list)
  const subjects = uniqueTexts(Object.keys(classifications)
    .sort((a, b) => (INDEX_META[a] || { order: 99 }).order - (INDEX_META[b] || { order: 99 }).order)
    .flatMap((key) => classifications[key].categories || []))

  if (Object.keys(classifications).length) {
    doc.domestic_classifications = classifications
    doc.domestic_subjects = subjects
    doc.domestic_subject_text = subjects.join(' ')
    const currentSubjects = uniqueTexts(doc.subjects)
    if (!sameTexts(currentSubjects, subjects)) {
      if (!doc.international_subjects && currentSubjects.length) doc.international_subjects = currentSubjects
      doc.subjects = subjects
    }
  } else {
    delete doc.domestic_classifications
    delete doc.domestic_subjects
    delete doc.domestic_subject_text
  }
}

function mergeEntry(doc, entry) {
  const list = Array.isArray(doc.domestic_indexes) ? doc.domestic_indexes.slice() : []
  const index = list.findIndex((item) => item.code === entry.code)
  if (index >= 0) list[index] = { ...list[index], ...entry }
  else list.push(entry)
  list.sort((a, b) => (
    (INDEX_META[a.code] || { order: 99 }).order - (INDEX_META[b.code] || { order: 99 }).order ||
    String(a.label || '').localeCompare(String(b.label || ''))
  ))
  doc.domestic_indexes = list
  doc.domestic_index_labels = list.map((item) => item.label)
  applyDomesticClassifications(doc)
  doc.domestic_index_text = list
    .flatMap((item) => [
      item.label,
      item.code,
      item.version,
      item.title,
      item.category,
      item.subject,
      item.library,
      item.grade,
      item.section
    ])
    .concat(doc.domestic_subjects || [])
    .filter(Boolean)
    .join(' ')
  doc.domestic = true
  doc.domestic_source_note = 'Domestic journal index labels are for reference; verify with the official/current directory and local institution rules.'
}

function subjectFrom(row) {
  return compact(row.category || row.subject || row.library || '中文期刊')
}

function createDomesticOnly(row, entry, now) {
  const issn = normIssn(row.issn)
  const title = cleanTitle(row.title)
  const idBase = `${row.index}-${String(row.version || '').replace(/[^0-9]+/g, '')}-${row.serial || normTitle(title)}`
  const hash = crypto.createHash('sha1').update(`${row.index}|${row.version}|${row.serial}|${row.title}`).digest('hex').slice(0, 8)
  const id = issn || `domestic-${idBase}-${hash}`.replace(/[^a-zA-Z0-9_.-]+/g, '-').toLowerCase()
  const subject = subjectFrom(row)
  const doc = {
    _id: id,
    issn,
    eissn: '',
    title,
    alt_title: '',
    abbr: '',
    publisher: '',
    if_value: null,
    if_year: null,
    jcr_quartile: '',
    jcr_category: '',
    subjects: subject ? [subject] : ['中文期刊'],
    oa: false,
    oa_percent: null,
    jif_5y: null,
    jif_rank: '',
    category_details: '',
    metrics_by_year: [],
    data_source: 'Domestic journal indexes import',
    source_note: '国内期刊目录收录信息仅供参考，请以官方目录及本单位认定为准。',
    updated: '2026-07-09',
    updated_at: now,
    category: '中文期刊'
  }
  if (row.sponsor) doc.sponsor = compact(row.sponsor)
  mergeEntry(doc, entry)
  return doc
}

function maybePreferChineseTitle(doc, domesticTitle) {
  const title = cleanTitle(domesticTitle)
  if (!title || !hasCjk(title) || normTitle(title) === normTitle(doc.title)) return
  if (!hasCjk(doc.title)) {
    // 先改名再登记旧名：addAltTitle 会跳过与当前 title 相同的值，
    // 顺序反了会把原英文刊名静默弄丢。
    const previous = doc.title
    doc.title = title
    addAltTitle(doc, previous)
  } else {
    addAltTitle(doc, title)
  }
}

function backup(file) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const backupPath = file.replace(/\.json$/, `.pre-domestic-${stamp}.json`)
  fs.copyFileSync(file, backupPath)
  return backupPath
}

function refreshClassificationsOnly() {
  const journals = loadJsonl(inputPath)
  let domesticRows = 0
  let classifiedRows = 0
  const counts = {}

  journals.forEach((doc) => {
    const before = JSON.stringify({
      domestic_classifications: doc.domestic_classifications,
      domestic_subjects: doc.domestic_subjects,
      domestic_subject_text: doc.domestic_subject_text
    })
    applyDomesticClassifications(doc)
    if (doc.domestic_indexes && doc.domestic_indexes.length) domesticRows += 1
    if (doc.domestic_classifications) {
      classifiedRows += 1
      Object.keys(doc.domestic_classifications).forEach((key) => {
        counts[key] = (counts[key] || 0) + 1
      })
    }
    const after = JSON.stringify({
      domestic_classifications: doc.domestic_classifications,
      domestic_subjects: doc.domestic_subjects,
      domestic_subject_text: doc.domestic_subject_text
    })
    if (before !== after) doc.updated_at = Date.now()
  })

  const backupPath = backup(inputPath)
  writeJsonl(inputPath, journals)
  const summary = {
    input: path.relative(root, inputPath),
    mode: 'classifications-only',
    backup: path.relative(root, backupPath),
    rows: journals.length,
    domestic_rows: domesticRows,
    classified_rows: classifiedRows,
    counts,
    updated_at: new Date().toISOString()
  }
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(summary, null, 2))
}

function pruneWeakOnlyRows() {
  const journals = loadJsonl(inputPath)
  const kept = []
  const removedByCode = {}
  const removedExamples = []

  journals.forEach((doc) => {
    if (!isWeakOnlyDomesticDoc(doc)) {
      kept.push(doc)
      return
    }
    const codes = Array.from(new Set((doc.domestic_indexes || []).map((item) => item.code).filter(Boolean))).sort()
    const key = codes.join('+') || '(unknown)'
    removedByCode[key] = (removedByCode[key] || 0) + 1
    if (removedExamples.length < 20) {
      removedExamples.push({
        id: doc._id,
        title: doc.title,
        issn: doc.issn,
        indexes: codes
      })
    }
  })

  const backupPath = backup(inputPath)
  writeJsonl(inputPath, kept)
  const summary = {
    input: path.relative(root, inputPath),
    mode: 'prune-weak-only',
    backup: path.relative(root, backupPath),
    before_rows: journals.length,
    after_rows: kept.length,
    removed_rows: journals.length - kept.length,
    removed_by_code: removedByCode,
    removed_examples: removedExamples,
    updated_at: new Date().toISOString()
  }
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(summary, null, 2))
}

function main() {
  if (!fs.existsSync(inputPath)) throw new Error(`Missing ${inputPath}`)
  if (process.argv.includes('--prune-weak-only')) {
    pruneWeakOnlyRows()
    return
  }
  if (process.argv.includes('--classifications-only')) {
    refreshClassificationsOnly()
    return
  }
  if (!fs.existsSync(domesticPath)) throw new Error(`Missing ${domesticPath}; run scripts/fetch-domestic-journal-indexes.py first`)

  const journals = loadJsonl(inputPath)
  const domesticRows = JSON.parse(fs.readFileSync(domesticPath, 'utf8'))
  const metadata = fs.existsSync(metadataPath) ? JSON.parse(fs.readFileSync(metadataPath, 'utf8')) : {}
  const sources = sourceByKey(metadata)
  const byIssn = new Map()
  const byTitle = new Map()

  journals.forEach((doc) => {
    const cleaned = cleanTitle(doc.title)
    if (cleaned && cleaned !== compact(doc.title) && hasCjk(doc.title)) {
      addAltTitle(doc, doc.title)
      doc.title = cleaned
    }
    addIndex(byIssn, normIssn(doc.issn), doc)
    addIndex(byIssn, normIssn(doc.eissn), doc)
    addTitleIndex(byTitle, doc.title, doc)
    addTitleIndex(byTitle, doc.alt_title, doc)
    ;(doc.domestic_indexes || []).forEach((entry) => addTitleIndex(byTitle, entry.title, doc))
  })

  const now = Date.now()
  const counts = {}
  let matchedByIssn = 0
  let matchedByTitle = 0
  let added = 0
  let skippedWeakOnly = 0

  domesticRows.forEach((row) => {
    const title = cleanTitle(row.title)
    const entry = domesticEntry(row, sources[row.index])
    const issn = normIssn(row.issn)
    let doc = issn ? byIssn.get(issn) : null
    if (doc) matchedByIssn += 1
    if (!doc) {
      doc = byTitle.get(normTitle(title))
      if (doc) matchedByTitle += 1
    }
    if (!doc) {
      if (WEAK_ONLY_INDEXES.has(row.index)) {
        skippedWeakOnly += 1
        counts[row.index] = counts[row.index] || { total: 0, matched: 0, added: 0, skipped_weak_only: 0 }
        counts[row.index].total += 1
        counts[row.index].skipped_weak_only += 1
        return
      }
      doc = createDomesticOnly(row, entry, now)
      journals.push(doc)
      added += 1
    } else {
      maybePreferChineseTitle(doc, title)
      mergeEntry(doc, entry)
      if (!doc.category && doc.domestic_indexes && doc.domestic_indexes.length) doc.category = '中文期刊'
      if ((!doc.subjects || !doc.subjects.length) && subjectFrom(row)) doc.subjects = [subjectFrom(row)]
    }
    if (row.sponsor && !compact(doc.sponsor)) doc.sponsor = compact(row.sponsor)

    counts[row.index] = counts[row.index] || { total: 0, matched: 0, added: 0, skipped_weak_only: 0 }
    counts[row.index].total += 1
    if (doc._id && String(doc._id).startsWith('domestic-') && doc.updated_at === now) counts[row.index].added += 1
    else counts[row.index].matched += 1

    addIndex(byIssn, normIssn(doc.issn), doc)
    addIndex(byIssn, normIssn(doc.eissn), doc)
    addTitleIndex(byTitle, doc.title, doc)
    addTitleIndex(byTitle, doc.alt_title, doc)
    addTitleIndex(byTitle, title, doc)
  })

  const beforePruneRows = journals.length
  const prunedWeakOnly = []
  const keptJournals = journals.filter((doc) => {
    if (!isWeakOnlyDomesticDoc(doc)) return true
    prunedWeakOnly.push(doc)
    return false
  })

  const backupPath = backup(inputPath)
  writeJsonl(inputPath, keptJournals)

  const summary = {
    input: path.relative(root, inputPath),
    domestic_input: path.relative(root, domesticPath),
    metadata: path.relative(root, metadataPath),
    backup: path.relative(root, backupPath),
    before_rows: journals.length - added,
    before_prune_rows: beforePruneRows,
    after_rows: keptJournals.length,
    domestic_rows: domesticRows.length,
    matched_by_issn: matchedByIssn,
    matched_by_title: matchedByTitle,
    added_domestic_only: added,
    skipped_weak_only_new_rows: skippedWeakOnly,
    pruned_weak_only_existing_rows: prunedWeakOnly.length,
    counts,
    updated_at: new Date().toISOString()
  }
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(summary, null, 2))
}

main()
