#!/usr/bin/env node
/**
 * 一次性(20260710):把本批 CN 封面(journals-integrate-mini-20260710/{ISSN}.jpg)
 * 并入 miniprogram/images/journals/manifest.json。
 * 本批来源:CNKI CDN ISSN 精确匹配 31 张 + yiigle 官网 2 张(中华糖尿病/中华烧伤与创面修复)
 * + 维普 CDN 1 张(花城) + 官网 Magtech 1 张(空间科学与试验学报)
 * + 中国作家网 2 张(长城/山花) + iPress 1 张(航空太空及民航学刊)。
 * 参照 merge-cn-covers-into-manifest-20260708.js。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const STAGING_REL = 'scripts/out/journals-integrate-mini-20260710'
const STAGING = path.join(ROOT, STAGING_REL)
const MANIFEST = path.join(ROOT, 'miniprogram/images/journals/manifest.json')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const CLOUD_RECOVERY_REPORT = path.join(ROOT, 'scripts/out/cloud-cover-recovery-report-20260710.json')

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
const existing = new Set(manifest.journals.map(j => j.issn).filter(Boolean))

const metaByIssn = new Map()
for (const line of fs.readFileSync(IMPORT, 'utf8').split('\n').filter(Boolean)) {
  let j; try { j = JSON.parse(line) } catch { continue }
  if (j.issn && !metaByIssn.has(j.issn)) metaByIssn.set(j.issn, j)
  if (j.eissn && !metaByIssn.has(j.eissn)) metaByIssn.set(j.eissn, j)
}

const BENJAMINS_DIR = path.join(ROOT, 'scripts/out/journal-covers-en-benjamins')
const benjamins = new Set(
  fs.existsSync(BENJAMINS_DIR)
    ? fs.readdirSync(BENJAMINS_DIR).map(f => f.replace(/\.\w+$/, ''))
    : []
)

function directoryStems(relative) {
  const directory = path.join(ROOT, 'scripts/out', relative)
  return new Set(
    fs.existsSync(directory)
      ? fs.readdirSync(directory)
        .map((file) => file.match(/^(\d{4}-\d{3}[\dXx])\.(?:jpe?g|png|webp)$/i))
        .filter(Boolean)
        .map((match) => match[1].toUpperCase())
      : []
  )
}

const brill = directoryStems('journal-covers-en-brill-20260710')
const ame = directoryStems('journal-covers-en-ame-20260710-r2')
const finalCn = directoryStems('journal-covers-cn-final-20260710')
const igiResult = path.join(ROOT, 'scripts/out/igi-compact-result.json')
const igi = new Set(
  fs.existsSync(igiResult)
    ? JSON.parse(fs.readFileSync(igiResult, 'utf8'))
      .filter((item) => Array.isArray(item) && item[1] === 1)
      .map((item) => String(item[0] || '').toUpperCase())
    : []
)
const intellectResult = path.join(ROOT, 'scripts/out/intellect-compact-result.json')
const intellect = new Set(
  fs.existsSync(intellectResult)
    ? JSON.parse(fs.readFileSync(intellectResult, 'utf8'))
      .filter((item) => Array.isArray(item) && item[0])
      .map((item) => String(item[0]).toUpperCase())
    : []
)
function compactResultIssns(fileName) {
  const file = path.join(ROOT, 'scripts/out', fileName)
  return new Set(
    fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
        .filter((item) => Array.isArray(item) && item[0])
        .map((item) => String(item[0]).toUpperCase())
      : []
  )
}
const edinburgh = compactResultIssns('edinburgh-compact-result.json')
const thieme = compactResultIssns('thieme-compact-result.json')

function sourceInfo(issn) {
  const key = String(issn || '').toUpperCase()
  if (ame.has(key)) return {
    strategy: 'ame-official-homepage-cover-20260710-r2',
    note: 'Merged from the exact AME Publishing journal homepage and its page-specific official CDN cover; journal slug, visible title, and printed ISSN were verified.'
  }
  if (edinburgh.has(key)) return {
    strategy: 'edinburgh-university-press-official-cover-20260710',
    note: 'Merged from the exact Edinburgh University Press issue cover path recorded in edinburgh-compact-result.json; title samples were visually verified.'
  }
  if (thieme.has(key)) return {
    strategy: 'thieme-connect-official-cover-20260710',
    note: 'Merged from the exact Thieme Connect journal cover path recorded in thieme-compact-result.json; downloaded samples were visually verified.'
  }
  if (brill.has(key)) return {
    strategy: 'brill-coverimage-20260710',
    note: 'Merged from Brill public coverimage endpoint using journal codes recovered from the existing OpenAlex/KBART homepage map.'
  }
  if (benjamins.has(key)) return {
    strategy: 'benjamins-storefront-20260710',
    note: 'Merged from 2026-07-10 John Benjamins storefront covers (benjamins.com catalog, 338x450).'
  }
  if (igi.has(key)) return {
    strategy: 'igi-global-cover-20260710',
    note: 'Merged from verified IGI Global compact cover results using journal slug and ISSN mappings.'
  }
  if (intellect.has(key)) return {
    strategy: 'intellect-discover-cover-20260710',
    note: 'Merged from verified Intellect Discover issue-cover assets recorded in intellect-compact-result.json.'
  }
  if (finalCn.has(key)) return {
    strategy: 'cn-curated-final-20260710',
    note: 'Merged from verified China Writer or Airiti journal cover pages; includes one documented exact-ISSN low-resolution historical cover.'
  }
  return {
    strategy: 'cn-mixed-20260710',
    note: 'Merged from 2026-07-10 CN cover batch (CNKI CDN / yiigle / VIP CDN / official Magtech / China Writer / Airiti).'
  }
}

const files = fs.readdirSync(STAGING).filter(f => /\.jpg$/i.test(f))
const existingByIssn = new Map(manifest.journals.map((item) => [item.issn, item]))
let added = 0, skipped = 0, corrected = 0
for (const f of files) {
  const issn = f.replace(/\.jpg$/i, '')
  const meta = metaByIssn.get(issn) || {}
  const source = sourceInfo(issn)
  if (existing.has(issn)) {
    const current = existingByIssn.get(issn)
    if (current && current.local_file === `${STAGING_REL}/${issn}.jpg` && (
      current.source_strategy !== source.strategy || current.source_note !== source.note
    )) {
      current.source_strategy = source.strategy
      current.source_note = source.note
      corrected++
    }
    skipped++
    continue
  }
  manifest.journals.push({
    issn,
    eissn: meta.eissn || '',
    title: meta.title || '',
    publisher: meta.publisher || '',
    cover_role: 'publisher_cover',
    image_path: `/images/journals/${issn}.jpg`,
    local_file: `${STAGING_REL}/${issn}.jpg`,
    source_strategy: source.strategy,
    source_note: source.note
  })
  added++
  existing.add(issn)
}

// Some older manifest entries pointed at source files that were no longer on
// disk even though their deployed assets still existed. Keep those exact cloud
// copies in a dated local recovery directory so the manifest is rebuildable.
if (fs.existsSync(CLOUD_RECOVERY_REPORT)) {
  const recovery = JSON.parse(fs.readFileSync(CLOUD_RECOVERY_REPORT, 'utf8').replace(/^\uFEFF/, ''))
  for (const item of Array.isArray(recovery.results) ? recovery.results.filter((entry) => entry && entry.ok) : []) {
    const issn = String(item.issn || '').toUpperCase()
    const current = existingByIssn.get(issn)
    const recoveredFile = String(item.local_file || '').replace(/\\/g, '/')
    if (!current || !recoveredFile || !fs.existsSync(path.resolve(ROOT, recoveredFile))) continue
    const currentFile = String(current.local_file || '')
    if (currentFile && fs.existsSync(path.resolve(ROOT, currentFile))) continue
    current.local_file = recoveredFile
    current.source_strategy = 'cloudbase-recovery-20260710'
    current.source_note = 'Recovered the exact deployed cover from the configured CloudBase images/journals path on 2026-07-10 to restore a local rebuildable source.'
    corrected++
  }
}

manifest.count = manifest.journals.length
manifest.generated_at = process.argv[2] || manifest.generated_at // 由调用方传入日期，避免脚本内取时间
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2))
console.log(`并入完成: 新增 ${added}, 来源修正 ${corrected}, 已存在跳过 ${skipped}, manifest 现有 ${manifest.count} 条`)
