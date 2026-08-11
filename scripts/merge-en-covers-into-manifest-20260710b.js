#!/usr/bin/env node
/**
 * 一次性(20260710 第二批):把 journals-integrate-mini-20260710b 里的封面
 * (本批 APA 全量 23 本 + Thieme 补充 24 本 + Intellect 补充 5 本 + 遗留 2 本)
 * 并入 manifest.json。来源判定:按 ISSN 匹配各平台 compact-result 清单。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const STAGING_REL = 'scripts/out/journals-integrate-mini-20260710b'
const STAGING = path.join(ROOT, STAGING_REL)
const MANIFEST = path.join(ROOT, 'miniprogram/images/journals/manifest.json')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
const existing = new Set(manifest.journals.map(j => j.issn).filter(Boolean))

const metaByIssn = new Map()
for (const line of fs.readFileSync(IMPORT, 'utf8').split('\n').filter(Boolean)) {
  let j; try { j = JSON.parse(line) } catch { continue }
  if (j.issn && !metaByIssn.has(j.issn)) metaByIssn.set(j.issn, j)
  if (j.eissn && !metaByIssn.has(j.eissn)) metaByIssn.set(j.eissn, j)
}

function loadSet(rel) {
  const p = path.join(ROOT, 'scripts', rel)
  if (!fs.existsSync(p)) return new Set()
  return new Set(JSON.parse(fs.readFileSync(p, 'utf8')).map(r => r[0]))
}
const apaSet = loadSet('out/apa-compact-result.json')
const thiemeSet = loadSet('out/thieme-compact-result.json')
const intellectSet = loadSet('out/intellect-compact-result.json')

function strategyFor(issn) {
  if (apaSet.has(issn)) return ['apa-official-cover-20260710', 'Merged from apa.org official journal page cover image (/pubs/journals/images/{code}-150.gif).']
  if (thiemeSet.has(issn)) return ['thieme-connect-official-cover-20260710', 'Merged from thieme-connect.de official journal catalog cover_big.jpg.']
  if (intellectSet.has(issn)) return ['intellect-discover-cover-20260710', 'Merged from intellectdiscover.com (Ingenta) official journal browse listing cover image.']
  return ['en-cover-backlog-20260710', 'Merged from journal-covers-cn-batch backlog (pre-existing unmerged file, source unspecified).']
}

const files = fs.readdirSync(STAGING).filter(f => /\.jpg$/i.test(f))
let added = 0, skipped = 0
for (const f of files) {
  const issn = f.replace(/\.jpg$/i, '')
  if (existing.has(issn)) { skipped++; continue }
  const meta = metaByIssn.get(issn) || {}
  const [strategy, note] = strategyFor(issn)
  manifest.journals.push({
    issn,
    eissn: meta.eissn || '',
    title: meta.title || '',
    publisher: meta.publisher || '',
    cover_role: 'publisher_cover',
    image_path: `/images/journals/${issn}.jpg`,
    local_file: `${STAGING_REL}/${issn}.jpg`,
    source_strategy: strategy,
    source_note: note
  })
  added++
  existing.add(issn)
}

manifest.count = manifest.journals.length
manifest.generated_at = process.argv[2] || manifest.generated_at
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2))
console.log(`并入完成: 新增 ${added}, 已存在跳过 ${skipped}, manifest 现有 ${manifest.count} 条`)
