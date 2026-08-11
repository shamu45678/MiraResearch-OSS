#!/usr/bin/env node
/**
 * 把已上传的新封面(staging 目录里的 {ISSN}.jpg)并入 miniprogram/images/journals/manifest.json。
 * manifest 仅作台账(App 运行时不读它);字段从 journals.import.json 回填。
 * 用法: node scripts/merge-covers-into-manifest.js [stagingDir]
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const STAGING = process.argv[2] || path.join(ROOT, 'scripts/out/journals-integrate-mini-20260706')
const MANIFEST = path.join(ROOT, 'miniprogram/images/journals/manifest.json')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
// 同一 ISSN 只允许一条台账：有 local_file 的视为已存在直接跳过；
// cover_role === 'remote_url_only'（2026-07-11 封面缺口聚类抓取，只验证了外链、没有本地文件字节）
// 的条目在真实文件并入时"原地升级"该条记录，而不是追加第二条重复记录。
const entryByIssn = new Map()
for (const j of manifest.journals) {
  if (j.issn && !entryByIssn.has(j.issn)) entryByIssn.set(j.issn, j)
}

// 建 ISSN -> 期刊元数据索引（issn 与 eissn 都可命中）
const metaByIssn = new Map()
for (const line of fs.readFileSync(IMPORT, 'utf8').split('\n').filter(Boolean)) {
  let j; try { j = JSON.parse(line) } catch { continue }
  if (j.issn && !metaByIssn.has(j.issn)) metaByIssn.set(j.issn, j)
  if (j.eissn && !metaByIssn.has(j.eissn)) metaByIssn.set(j.eissn, j)
}

const files = fs.readdirSync(STAGING).filter(f => /\.jpg$/i.test(f))
let added = 0, upgraded = 0, skipped = 0
for (const f of files) {
  const issn = f.replace(/\.jpg$/i, '')
  const prev = entryByIssn.get(issn)
  if (prev && prev.local_file) { skipped++; continue }
  const meta = metaByIssn.get(issn) || {}
  const patch = {
    issn,
    eissn: (prev && prev.eissn) || meta.eissn || '',
    title: (prev && prev.title) || meta.title || '',
    publisher: (prev && prev.publisher) || meta.publisher || '',
    cover_role: 'publisher_cover',
    image_path: `/images/journals/${issn}.jpg`,
    local_file: `scripts/out/journals-integrate-mini-20260706/${issn}.jpg`,
    source_strategy: 'batch-harvest-20260706',
    source_note: 'Merged from 2026-07-06 publisher/CN harvest batch.'
  }
  if (prev) {
    Object.assign(prev, patch) // 保留原条目的 source_cover_url/verified_at 等溯源字段
    upgraded++
  } else {
    manifest.journals.push(patch)
    entryByIssn.set(issn, patch)
    added++
  }
}

manifest.count = manifest.journals.length
manifest.generated_at = process.argv[3] || manifest.generated_at // 由调用方传入日期，避免脚本内取时间
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2))
console.log(`并入完成: 新增 ${added}, 升级 ${upgraded}, 已存在跳过 ${skipped}, manifest 现有 ${manifest.count} 条`)
