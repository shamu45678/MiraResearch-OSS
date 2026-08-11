#!/usr/bin/env node
/**
 * 一次性(20260708):把已上传的 CN 封面(journals-integrate-mini-20260708/{ISSN}.jpg)
 * 并入 miniprogram/images/journals/manifest.json。
 * 参照 merge-covers-into-manifest.js,但 local_file/source_strategy 按本批次记录。
 * 用法: node scripts/merge-cn-covers-into-manifest-20260708.js [YYYY-MM-DD]
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const STAGING_REL = 'scripts/out/journals-integrate-mini-20260708'
const STAGING = path.join(ROOT, STAGING_REL)
const MANIFEST = path.join(ROOT, 'miniprogram/images/journals/manifest.json')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
const existing = new Set(manifest.journals.map(j => j.issn).filter(Boolean))

// 建 ISSN -> 期刊元数据索引（issn 与 eissn 都可命中）
const metaByIssn = new Map()
for (const line of fs.readFileSync(IMPORT, 'utf8').split('\n').filter(Boolean)) {
  let j; try { j = JSON.parse(line) } catch { continue }
  if (j.issn && !metaByIssn.has(j.issn)) metaByIssn.set(j.issn, j)
  if (j.eissn && !metaByIssn.has(j.eissn)) metaByIssn.set(j.eissn, j)
}

const files = fs.readdirSync(STAGING).filter(f => /\.jpg$/i.test(f))
let added = 0, skipped = 0
for (const f of files) {
  const issn = f.replace(/\.jpg$/i, '')
  if (existing.has(issn)) { skipped++; continue }
  const meta = metaByIssn.get(issn) || {}
  manifest.journals.push({
    issn,
    eissn: meta.eissn || '',
    title: meta.title || '',
    publisher: meta.publisher || '',
    cover_role: 'publisher_cover',
    image_path: `/images/journals/${issn}.jpg`,
    local_file: `${STAGING_REL}/${issn}.jpg`,
    source_strategy: 'cnki-cdn-20260708',
    source_note: 'Merged from 2026-07-08 CNKI cover CDN batch (CN journals).'
  })
  added++
  existing.add(issn)
}

manifest.count = manifest.journals.length
manifest.generated_at = process.argv[2] || manifest.generated_at // 由调用方传入日期，避免脚本内取时间
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2))
console.log(`并入完成: 新增 ${added}, 已存在跳过 ${skipped}, manifest 现有 ${manifest.count} 条`)
