#!/usr/bin/env node
/**
 * 一次性(20260710):把 CN 封面目录里「磁盘有、当前 manifest 无」的封面
 * 统一转成 320x426 jpg 缩略图到 staging,供 upload-cloud-assets.ps1 -CoverDir 上传。
 * 本批次来源:2026-07-10 CNKI CDN 增补 31 张 + 零散刊(中华糖尿病杂志/花城/空间科学与试验学报)。
 * 参照 build-integrate-thumbs-cn-20260708.js。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'scripts/out/journals-integrate-mini-20260710')
const manifest = require(path.join(ROOT, 'miniprogram/images/journals/manifest.json'))
const inManifest = new Set(manifest.journals.map(j => j.issn).filter(Boolean))

// 权威来源优先级(同一 ISSN 取先出现的目录)
const prio = [
  'journal-covers-cn-final-20260710',
  'journal-covers-en-ame-20260710-r2',
  'journal-covers-en-brill-20260710',
  'journal-covers-cn-cnki',
  'journal-covers-cn-pilot',
  'journal-covers-en-benjamins',
  'journal-covers-cn-batch'
]
const pick = new Map()
for (const d of prio) {
  const full = path.join(ROOT, 'scripts/out', d)
  if (!fs.existsSync(full)) continue
  for (const f of fs.readdirSync(full)) {
    const m = f.match(/^(\d{4}-\d{3}[\dXx])\.(jpg|jpeg|png|webp)$/i)
    if (!m) continue
    if (!pick.has(m[1])) pick.set(m[1], path.join(full, f))
  }
}

// 只处理待并入的新集合;先 md5 聚类找占位图(>=4 同图)
const targets = [...pick.entries()].filter(([issn]) => !inManifest.has(issn))
const byHash = new Map()
for (const [issn, fp] of targets) {
  const h = crypto.createHash('md5').update(fs.readFileSync(fp)).digest('hex')
  if (!byHash.has(h)) byHash.set(h, [])
  byHash.get(h).push(issn)
}
const placeholderHashes = new Set([...byHash.entries()].filter(([, v]) => v.length >= 4).map(([h]) => h))
const excluded = []
for (const [h, issns] of byHash) if (placeholderHashes.has(h)) excluded.push(...issns)

fs.mkdirSync(OUT, { recursive: true })
let ok = 0, fail = 0, skip = 0
const failures = []
for (const [issn, fp] of targets) {
  const h = crypto.createHash('md5').update(fs.readFileSync(fp)).digest('hex')
  if (placeholderHashes.has(h)) { skip++; continue }
  const dest = path.join(OUT, `${issn}.jpg`)
  try {
    execFileSync('magick', [fp, '-auto-orient', '-resize', '320x426>', '-background', 'white', '-flatten', '-strip', '-quality', '72', dest], { stdio: 'ignore' })
    ok++
  } catch (e) {
    fail++
    if (failures.length < 30) failures.push({ issn, src: fp, err: String(e.message || e).slice(0, 120) })
  }
}
console.log(`\n新集合: ${targets.length}  转换成功: ${ok}  失败: ${fail}  占位图排除: ${skip}`)
console.log('排除的占位图 ISSN:', excluded.join(', ') || '(无)')
console.log('输出目录:', path.relative(ROOT, OUT))
fs.writeFileSync(path.join(ROOT, 'scripts/out/integrate-thumbs-report-20260710.json'),
  JSON.stringify({ generated: ok, failed: fail, excludedPlaceholders: excluded, failures }, null, 2))
