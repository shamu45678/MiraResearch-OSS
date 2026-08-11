#!/usr/bin/env node
/**
 * Audit journal-cover and journal-detail gaps against the live JSONL catalog.
 *
 * Usage:
 *   node scripts/audit-journal-gaps.js [output-directory] [--repair-local-files]
 *
 * The detail page resolves a cover with `journal.issn || journal.eissn`, so a
 * cover only counts as present when the manifest contains that exact key.
 * Manifest entries are also checked against their recorded local staging file;
 * a ledger entry without a real source file is reported separately.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const MANIFEST = path.join(ROOT, 'miniprogram/images/journals/manifest.json')
const ARGS = process.argv.slice(2)
const REPAIR_LOCAL_FILES = ARGS.includes('--repair-local-files')
const outputArg = ARGS.find((arg) => !arg.startsWith('--'))
const OUT = path.resolve(outputArg || path.join(ROOT, 'scripts/out/journal-gap-audit-20260710'))
const IMAGE_RE = /\.(?:jpe?g|png|webp|gif)$/i
const CJK_RE = /[\u3400-\u9fff]/
const IMAGE_PRIORITY = new Map([
  ['.jpg', 0],
  ['.jpeg', 1],
  ['.png', 2],
  ['.webp', 3],
  ['.gif', 4]
])

function normIssn(value) {
  const raw = String(value || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}

function text(value) {
  return String(value || '').trim()
}

function firstField(doc, fields) {
  for (const field of fields) {
    if (text(doc[field])) return text(doc[field])
  }
  return ''
}

function coverKey(doc) {
  return normIssn(doc.issn) || normIssn(doc.eissn)
}

function isChineseTitle(doc) {
  return CJK_RE.test(text(doc.title))
}

function visibleClassificationCount(doc) {
  let count = 0
  if (text(doc.jcr_category)) count++
  const details = doc.domestic_classifications
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    for (const [code, item] of Object.entries(details)) {
      if (String(code).toLowerCase() === 'cscd') continue
      const categories = item && Array.isArray(item.categories) ? item.categories.filter(text) : []
      if (categories.length) count += categories.length
    }
  }
  const seen = new Set()
  for (const item of Array.isArray(doc.domestic_indexes) ? doc.domestic_indexes : []) {
    const code = text(item && item.code).toLowerCase()
    if (code === 'cscd') continue
    const name = text(item && (item.category || item.subject))
    if (!name) continue
    const key = `${code}|${name}`
    if (!seen.has(key)) {
      seen.add(key)
      count++
    }
  }
  return count
}

function hasMetricRows(doc) {
  const rows = Array.isArray(doc.metrics_by_year)
    ? doc.metrics_by_year
    : (Array.isArray(doc.metricsByYear) ? doc.metricsByYear : [])
  if (rows.some((item) => item && typeof item === 'object' && (
    text(item.year || item.if_year || item.data_year) ||
    item.if_value !== null && item.if_value !== undefined ||
    text(item.jcr_quartile || item.quartile)
  ))) return true
  return doc.if_value !== null && doc.if_value !== undefined ||
    text(doc.jcr_quartile) ||
    doc.jif_5y !== null && doc.jif_5y !== undefined
}

function readJsonl(file) {
  const rows = []
  for (const [index, line] of fs.readFileSync(file, 'utf8').split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    try {
      rows.push(JSON.parse(line))
    } catch (error) {
      throw new Error(`Invalid JSONL at ${path.relative(ROOT, file)}:${index + 1}: ${error.message}`)
    }
  }
  return rows
}

function writeJsonl(file, rows) {
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : ''), 'utf8')
}

function listImages(directory) {
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory).filter((name) => IMAGE_RE.test(name))
}

function imageMapByIssn(files) {
  const result = new Map()
  for (const name of [...files].sort()) {
    const key = normIssn(name.replace(IMAGE_RE, ''))
    if (!key) continue
    const current = result.get(key)
    const nextPriority = IMAGE_PRIORITY.get(path.extname(name).toLowerCase()) ?? 99
    const currentPriority = current
      ? (IMAGE_PRIORITY.get(path.extname(current).toLowerCase()) ?? 99)
      : Infinity
    if (!current || nextPriority < currentPriority) result.set(key, name)
  }
  return result
}

function main() {
  const journals = readJsonl(IMPORT)
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
  const entries = Array.isArray(manifest.journals) ? manifest.journals : []
  const standardOriginal = listImages(path.join(ROOT, 'scripts/out/journal-covers'))
  const standardMini = listImages(path.join(ROOT, 'scripts/out/journal-covers-mini'))
  const standardMiniByIssn = imageMapByIssn(standardMini)
  const manifestKeys = new Set(entries.map((item) => normIssn(item && item.issn)).filter(Boolean))
  const duplicateManifestKeys = []
  const seenManifest = new Set()
  const missingManifestFiles = []
  const repairedManifestFiles = []

  fs.mkdirSync(OUT, { recursive: true })

  for (const item of entries) {
    const key = normIssn(item && item.issn)
    if (key && seenManifest.has(key)) duplicateManifestKeys.push(key)
    if (key) seenManifest.add(key)
    const localFile = text(item && item.local_file)
    if (!localFile || !fs.existsSync(path.resolve(ROOT, localFile))) {
      const recoveryName = key ? standardMiniByIssn.get(key) : ''
      if (REPAIR_LOCAL_FILES && recoveryName) {
        const repairedFile = path.posix.join('scripts/out/journal-covers-mini', recoveryName)
        item.local_file = repairedFile
        repairedManifestFiles.push({
          issn: key,
          title: text(item && item.title),
          previous_local_file: localFile,
          local_file: repairedFile
        })
        continue
      }
      missingManifestFiles.push({
        issn: key,
        title: text(item && item.title),
        local_file: localFile,
        reason: localFile ? 'file-not-found' : 'local-file-empty'
      })
    }
  }

  let manifestBackup = ''
  if (REPAIR_LOCAL_FILES && repairedManifestFiles.length) {
    manifestBackup = path.join(OUT, 'manifest.pre-local-file-repair.json')
    fs.copyFileSync(MANIFEST, manifestBackup)
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  }

  const standardOriginalKeys = new Set(standardOriginal.map((name) => normIssn(name.replace(IMAGE_RE, ''))).filter(Boolean))
  const standardMiniKeys = new Set(standardMini.map((name) => normIssn(name.replace(IMAGE_RE, ''))).filter(Boolean))
  const miniOnly = [...standardMiniKeys].filter((key) => !manifestKeys.has(key)).sort()
  const manifestOnlyVsMini = [...manifestKeys].filter((key) => !standardMiniKeys.has(key)).sort()
  const missingManifestFilesRecoverableFromStandardMini = missingManifestFiles
    .filter((item) => standardMiniKeys.has(item.issn))
  const missingManifestFilesWithoutAnyLocalSource = missingManifestFiles
    .filter((item) => !standardMiniKeys.has(item.issn) && !standardOriginalKeys.has(item.issn))

  const coverMissing = []
  const detailMissing = []
  const noCoverKey = []
  for (const doc of journals) {
    const key = coverKey(doc)
    const base = {
      _id: text(doc._id || doc.id),
      issn: normIssn(doc.issn),
      eissn: normIssn(doc.eissn),
      cover_key: key,
      title: text(doc.title),
      publisher: text(doc.publisher),
      data_source: text(doc.data_source)
    }
    if (!key) {
      noCoverKey.push(base)
    } else if (!manifestKeys.has(key)) {
      coverMissing.push(base)
    }

    const missing = []
    if (!normIssn(doc.issn)) missing.push('issn')
    if (!normIssn(doc.eissn)) missing.push('eissn')
    if (isChineseTitle(doc)) {
      if (!firstField(doc, ['supervisor', 'supervising_unit', 'competent_authority'])) missing.push('supervisor')
      if (!firstField(doc, ['sponsor', 'organizer', 'host_unit'])) missing.push('sponsor')
      if (!visibleClassificationCount(doc)) missing.push('classification')
    } else {
      if (!text(doc.publisher)) missing.push('publisher')
      if (!text(doc.abbr)) missing.push('abbr')
      if (!text(doc.jcr_category) && !text(doc.category_details)) missing.push('classification')
      if (!hasMetricRows(doc)) missing.push('metrics')
    }
    if (missing.length) detailMissing.push({ ...base, missing })
  }

  const split = (rows) => ({
    chinese_title: rows.filter((row) => CJK_RE.test(row.title)),
    other_title: rows.filter((row) => !CJK_RE.test(row.title))
  })
  const coverSplit = split(coverMissing)
  const detailSplit = split(detailMissing)

  const fieldCounts = {}
  for (const row of detailMissing) {
    for (const field of row.missing) fieldCounts[field] = (fieldCounts[field] || 0) + 1
  }

  writeJsonl(path.join(OUT, 'cover-missing-cn.jsonl'), coverSplit.chinese_title)
  writeJsonl(path.join(OUT, 'cover-missing-en.jsonl'), coverSplit.other_title)
  writeJsonl(path.join(OUT, 'detail-missing-cn.jsonl'), detailSplit.chinese_title)
  writeJsonl(path.join(OUT, 'detail-missing-en.jsonl'), detailSplit.other_title)
  writeJsonl(path.join(OUT, 'records-without-cover-key.jsonl'), noCoverKey)
  fs.writeFileSync(path.join(OUT, 'manifest-missing-local-files.json'), JSON.stringify(missingManifestFiles, null, 2), 'utf8')
  fs.writeFileSync(path.join(OUT, 'manifest-missing-recorded-file-but-standard-mini-exists.json'), JSON.stringify(missingManifestFilesRecoverableFromStandardMini, null, 2), 'utf8')
  fs.writeFileSync(path.join(OUT, 'manifest-missing-any-local-source.json'), JSON.stringify(missingManifestFilesWithoutAnyLocalSource, null, 2), 'utf8')
  fs.writeFileSync(path.join(OUT, 'manifest-repaired-local-files.json'), JSON.stringify(repairedManifestFiles, null, 2), 'utf8')
  fs.writeFileSync(path.join(OUT, 'manifest-duplicate-keys.json'), JSON.stringify([...new Set(duplicateManifestKeys)], null, 2), 'utf8')
  fs.writeFileSync(path.join(OUT, 'standard-mini-only-keys.json'), JSON.stringify(miniOnly, null, 2), 'utf8')
  fs.writeFileSync(path.join(OUT, 'manifest-only-vs-standard-mini.json'), JSON.stringify(manifestOnlyVsMini, null, 2), 'utf8')

  const summary = {
    generated_at: new Date().toISOString(),
    catalog_rows: journals.length,
    manifest_declared_count: manifest.count,
    manifest_entries: entries.length,
    manifest_unique_issn: manifestKeys.size,
    manifest_duplicate_key_count: new Set(duplicateManifestKeys).size,
    manifest_missing_recorded_local_file_count: missingManifestFiles.length,
    manifest_missing_recorded_file_but_standard_mini_exists: missingManifestFilesRecoverableFromStandardMini.length,
    manifest_missing_any_local_source_count: missingManifestFilesWithoutAnyLocalSource.length,
    manifest_local_file_repair_requested: REPAIR_LOCAL_FILES,
    manifest_local_file_repaired_count: repairedManifestFiles.length,
    manifest_backup: manifestBackup ? path.relative(ROOT, manifestBackup).replace(/\\/g, '/') : '',
    standard_original_images: standardOriginal.length,
    standard_original_unique_issn: standardOriginalKeys.size,
    standard_mini_images: standardMini.length,
    standard_mini_unique_issn: standardMiniKeys.size,
    standard_mini_only_vs_manifest: miniOnly.length,
    manifest_only_vs_standard_mini: manifestOnlyVsMini.length,
    records_without_cover_key: noCoverKey.length,
    cover_missing: coverMissing.length,
    cover_missing_cn: coverSplit.chinese_title.length,
    cover_missing_en: coverSplit.other_title.length,
    detail_missing_records: detailMissing.length,
    detail_missing_cn: detailSplit.chinese_title.length,
    detail_missing_en: detailSplit.other_title.length,
    detail_missing_field_counts: fieldCounts
  }
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8')
  console.log(JSON.stringify(summary, null, 2))
  console.log(`Audit output: ${path.relative(ROOT, OUT)}`)
}

main()
