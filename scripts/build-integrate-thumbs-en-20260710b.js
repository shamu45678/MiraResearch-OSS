#!/usr/bin/env node
/**
 * 一次性(20260710 第二批):把本次英文长尾封面(IGI Global/Intellect/Edinburgh UP/
 * Thieme/APA,经浏览器验证 ISSN 后落盘于 journal-covers-cn-batch)统一转成
 * 320x426 jpg 缩略图到 staging,供 upload-cloud-assets.ps1 -CoverDir 上传。
 * 与 build-integrate-thumbs-cn-20260710.js 的区别:识别 gif 源文件。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'scripts/out/journals-integrate-mini-20260710b')
const manifest = require(path.join(ROOT, 'miniprogram/images/journals/manifest.json'))
const inManifest = new Set(manifest.journals.map(j => j.issn).filter(Boolean))

const SRC_DIR = path.join(ROOT, 'scripts/out/journal-covers-cn-batch')
const pick = new Map()
for (const f of fs.readdirSync(SRC_DIR)) {
  const m = f.match(/^(\d{4}-\d{3}[\dXx])\.(jpg|jpeg|png|webp|gif)$/i)
  if (!m) continue
  pick.set(m[1], path.join(SRC_DIR, f))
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
fs.writeFileSync(path.join(ROOT, 'scripts/out/integrate-thumbs-report-20260710b.json'),
  JSON.stringify({ generated: ok, failed: fail, excludedPlaceholders: excluded, failures }, null, 2))
