#!/usr/bin/env node
/**
 * 一次性:把「磁盘有、当前 manifest 无」的新封面统一转成 jpg 缩略图到 staging，
 * 供 upload-cloud-assets.ps1 -CoverDir 上传。排除 md5 重复>=4 的占位图家族。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'scripts/out/journals-integrate-mini-20260706')
const manifest = require(path.join(ROOT, 'miniprogram/images/journals/manifest.json'))
// 只把"已有本地文件"的条目算作已处理；cover_role === 'remote_url_only'（2026-07-11 封面缺口聚类抓取，
// 只验证了外链、没有本地文件字节）仍应被当作待下载目标，否则以后真的抓到文件也会被这里静默跳过。
const inManifest = new Set(manifest.journals.filter(j => j.local_file).map(j => j.issn).filter(Boolean))

// 权威来源优先级（同一 ISSN 取先出现的目录），排除 mini/测试目录
const prio = [
  'journal-covers', 'journal-covers-cn-batch',
  'journal-covers-cn-batch-noncn-20260706-continue',
  'journal-covers-cn-batch-noncn-20260706-130434',
  'journal-covers-cn-pilot', 'sage-dl', 'sage-dl2'
]
const pick = new Map()
for (const d of prio) {
  const full = path.join(ROOT, 'scripts/out', d)
  if (!fs.existsSync(full)) continue
  for (const f of fs.readdirSync(full)) {
    const m = f.match(/^(.+?)\.(jpg|jpeg|png|webp)$/i)
    if (!m) continue
    if (!pick.has(m[1])) pick.set(m[1], path.join(full, f))
  }
}

// 只处理待并入的新集合；先 md5 聚类找占位图（>=4 同图）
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
  if ((ok + fail) % 500 === 0) console.log(`  ${ok + fail}/${targets.length}  ok=${ok} fail=${fail}`)
}
console.log(`\n新集合: ${targets.length}  转换成功: ${ok}  失败: ${fail}  占位图排除: ${skip}`)
console.log('排除的占位图 ISSN:', excluded.join(', ') || '(无)')
console.log('输出目录:', path.relative(ROOT, OUT))
fs.writeFileSync(path.join(ROOT, 'scripts/out/integrate-thumbs-report-20260706.json'),
  JSON.stringify({ generated: ok, failed: fail, excludedPlaceholders: excluded, failures }, null, 2))
