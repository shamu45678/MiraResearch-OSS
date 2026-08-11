#!/usr/bin/env node
/**
 * gen-sage-tasks.js —— 复用 download-en-covers.js 的匹配逻辑，只产出任务清单不下载。
 * 用法：node scripts/gen-sage-tasks.js <harvest1.json> [harvest2.json ...]
 * 产物：scripts/out/sage-tasks.json  [{issn,title,url,page}]
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.resolve(__dirname, '..')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const COVER_DONE = path.join(ROOT, 'scripts/out/journal-covers')
const OUT_DIR = path.join(ROOT, 'scripts/out/journal-covers-cn-batch')
const OUT = path.join(ROOT, 'scripts/out/sage-tasks.json')

function norm(s){return String(s||'').toLowerCase().replace(/[\s　]+/g,'').replace(/[’'"“”·．.,:：;；\-—_()（）\[\]&]/g,'').replace(/journal|thejournalof|zhongguo/g,'').trim()}

const files = process.argv.slice(2)
if (!files.length) { console.error('usage: node scripts/gen-sage-tasks.js <harvest.json> ...'); process.exit(1) }
let harvest = []
for (const f of files) { const j = JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')); harvest.push(...(Array.isArray(j) ? j : (j.rows || []))) }

const have = new Set(fs.readdirSync(COVER_DONE).map(f => f.replace(/\.(jpg|jpeg|png|webp|gif)$/i, '')))
const idx = new Map()
for (const line of fs.readFileSync(IMPORT, 'utf8').split('\n').filter(Boolean)) {
  let j; try { j = JSON.parse(line) } catch { continue }
  const coverKey = String(j.issn || j.eissn || '').trim(); if (!coverKey) continue
  if (have.has(j.issn) || have.has(j.eissn)) continue
  for (const k of [j.title, j.alt_title, j.abbr]) { const n = norm(k); if (n && !idx.has(n)) idx.set(n, { coverKey, title: j.title }) }
}

const tasks = []; const usedKey = new Set()
for (const h of harvest) {
  const j = idx.get(norm(h.title)); if (!j) continue
  if (usedKey.has(j.coverKey)) continue; usedKey.add(j.coverKey)
  if (fs.existsSync(path.join(OUT_DIR, j.coverKey + '.jpg')) || fs.existsSync(path.join(OUT_DIR, j.coverKey + '.png'))) continue
  tasks.push({ issn: j.coverKey, title: j.title, url: h.url, page: h.page })
}
fs.writeFileSync(OUT, JSON.stringify(tasks, null, 1))
console.log(`待下载任务: ${tasks.length} → ${path.relative(ROOT, OUT)}`)
