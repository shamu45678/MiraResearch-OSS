#!/usr/bin/env node
/**
 * 把 2026-07-11 封面缺口聚类抓取里"只验证了外链、没有本地文件字节"的 562 条
 * 并入 manifest.json，标记为独立的 cover_role: remote_url_only，
 * 不写 image_path/local_file/bytes/content_type（这些字段的缺失就是"未落地本地文件"的信号），
 * 供 build-integrate-thumbs.js / merge-covers-into-manifest.js 的去重逻辑区分对待。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const MANIFEST = path.join(ROOT, 'miniprogram/images/journals/manifest.json')
const SOURCE = process.argv[2]
const DATE = '2026-07-11'

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
const existingIssn = new Set(manifest.journals.map(j => j.issn).filter(Boolean))
const existingEissn = new Set(manifest.journals.map(j => j.eissn).filter(Boolean))

const entries = JSON.parse(fs.readFileSync(SOURCE, 'utf8'))

let added = 0, skipped = 0
const skippedList = []
for (const e of entries) {
  // issn/eissn 交叉互查：新条目的 issn 可能等于已有条目的 eissn（反之亦然），都算同一刊
  const known = existingIssn.has(e.issn) || existingEissn.has(e.issn) ||
    (e.eissn && (existingIssn.has(e.eissn) || existingEissn.has(e.eissn)))
  if (known) {
    skipped++; skippedList.push(e.issn); continue
  }
  manifest.journals.push({
    issn: e.issn,
    eissn: e.eissn || '',
    title: e.title,
    publisher: e.publisher || '',
    cover_role: 'remote_url_only',
    source_cover_url: e.cover_url,
    source_journal_page_url: e.page_url || '',
    source_strategy: `cover-gap-cluster-20260711:${e.cluster}`,
    source_note: e.verified || '',
    verified_at: DATE
  })
  added++
  existingIssn.add(e.issn)
  if (e.eissn) existingEissn.add(e.eissn)
}

manifest.count = manifest.journals.length
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2))
console.log(`并入完成: 新增 ${added}, 已存在跳过 ${skipped}, manifest 现有 ${manifest.count} 条`)
if (skipped) console.log('跳过的 issn:', skippedList.join(', '))
