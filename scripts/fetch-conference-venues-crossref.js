#!/usr/bin/env node
'use strict'

// 用 Crossref REST API 为会议目录逐会查询近几届论文集的 event 元数据（年份/届次序数/线上/举办地）。
//   node scripts/fetch-conference-venues-crossref.js \
//     --catalog "scripts/out/conference-series-20260712/conferences.import.json" \
//     --out "scripts/out/conference-venues-crossref-20260712" [--limit N] [--concurrency 3]
// 断点续跑：out 目录下 venues.jsonl 里已有的 _id 自动跳过，可随时中断后重跑同一命令。
// 匹配守卫：简称须以独立词出现在 event 名/文集名中，且目录标题显著词包含度达标，防止共简称会议串线。

const fs = require('fs')
const path = require('path')

const MAILTO = String(process.env.CROSSREF_MAILTO || '').trim()
const API = 'https://api.crossref.org/works'
const FROM_DATE = '2021-06-01'
const YEAR_MIN = 2020
const YEAR_MAX = 2027
const ROWS = 20
const MAX_EVENT_YEARS = 6

function parseArgs(argv) {
  const out = { catalog: '', out: '', limit: 0, concurrency: 3 }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--catalog') out.catalog = argv[++i] || ''
    else if (argv[i] === '--out') out.out = argv[++i] || ''
    else if (argv[i] === '--limit') out.limit = Number(argv[++i]) || 0
    else if (argv[i] === '--concurrency') out.concurrency = Math.max(1, Number(argv[++i]) || 3)
  }
  if (!out.catalog) throw new Error('缺少 --catalog，须指向 conferences.import.json')
  if (!out.out) throw new Error('缺少 --out 输出目录')
  return out
}

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const GENERIC_TOKENS = new Set([
  'of', 'the', 'on', 'and', 'for', 'in', 'with', 'a', 'an', 'to', 'at', 'its',
  'proceedings', 'proceeding', 'conference', 'international', 'national', 'annual',
  'ieee', 'acm', 'ifip', 'joint'
])

function tokens(value) {
  return new Set(text(value).toLowerCase().split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !GENERIC_TOKENS.has(token) &&
      !/^20\d\d$/.test(token) && !/^\d+(st|nd|rd|th)$/.test(token)))
}

function containment(docTokens, eventTokens) {
  if (!docTokens.size) return 0
  let hit = 0
  for (const token of docTokens) if (eventTokens.has(token)) hit++
  return hit / docTokens.size
}

function hasWord(haystack, word) {
  const w = text(word).toLowerCase()
  if (!w) return false
  return new RegExp(`(^|[^a-z0-9])${escapeReg(w)}([^a-z0-9]|$)`, 'i').test(text(haystack).toLowerCase())
}

const WORD_ORDINALS = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50
}
const WORD_TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50 }

function parseOrdinal(name) {
  const numeric = text(name).match(/\b(\d+)(?:st|nd|rd|th)\b/i)
  if (numeric) {
    const value = Number(numeric[1])
    return value >= 1 && value <= 500 ? value : null
  }
  const lower = text(name).toLowerCase()
  const compound = lower.match(/\b(twenty|thirty|forty|fifty)[\s-]+(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b/)
  if (compound) return WORD_TENS[compound[1]] + WORD_ORDINALS[compound[2]]
  const single = lower.match(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth|fiftieth)\b/)
  return single ? WORD_ORDINALS[single[1]] : null
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function crossrefQuery(query) {
  const url = `${API}?filter=type:proceedings,from-issued-date:${FROM_DATE}` +
    `&query.bibliographic=${encodeURIComponent(query)}&rows=${ROWS}` +
    `&select=event,container-title,issued` +
    (MAILTO ? `&mailto=${encodeURIComponent(MAILTO)}` : '')
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 30000)
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': MAILTO ? `MiraResearch/1.0 (mailto:${MAILTO})` : 'MiraResearch/1.0' }
      })
      clearTimeout(timer)
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`)
      if (!res.ok) return { items: [], error: `HTTP ${res.status}` }
      const json = await res.json()
      return { items: (json.message && json.message.items) || [] }
    } catch (e) {
      if (attempt === 3) return { items: [], error: e.message }
      await sleep(2000 * Math.pow(3, attempt))
    }
  }
  return { items: [] }
}

function matchEvents(doc, items) {
  const docTokens = tokens(doc.title)
  const events = new Map()
  for (const item of items) {
    const event = item.event || {}
    const eventName = text(event.name)
    const containerTitle = text((item['container-title'] || [])[0])
    const haystack = `${eventName} | ${containerTitle}`
    if (!eventName && !containerTitle) continue
    const year = (event.start && event.start['date-parts'] && event.start['date-parts'][0] && event.start['date-parts'][0][0]) ||
      (item.issued && item.issued['date-parts'] && item.issued['date-parts'][0] && item.issued['date-parts'][0][0]) || null
    if (!year || year < YEAR_MIN || year > YEAR_MAX) continue

    const abbrHit = doc.abbr ? hasWord(haystack, doc.abbr) : false
    const cover = containment(docTokens, tokens(haystack))
    // 有简称：简称词命中且标题包含度≥0.6；无简称：仅凭标题包含度≥0.75
    const accepted = doc.abbr ? (abbrHit && cover >= 0.6) : cover >= 0.75
    if (!accepted) continue

    const score = cover + (abbrHit ? 1 : 0)
    const location = text(event.location)
    const online = /\b(virtual|online)\b/i.test(`${haystack} ${location}`)
    const candidate = {
      year,
      edition: parseOrdinal(eventName) || parseOrdinal(containerTitle),
      online,
      location: online && /^virtual\b/i.test(location) ? '' : location,
      event_name: eventName || containerTitle,
      score: Number(score.toFixed(3))
    }
    const existing = events.get(year)
    if (!existing || candidate.score > existing.score ||
      (candidate.score === existing.score && !existing.location && candidate.location)) {
      events.set(year, candidate)
    }
  }
  return [...events.values()].sort((a, b) => b.year - a.year).slice(0, MAX_EVENT_YEARS)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const outDir = path.resolve(opts.out)
  fs.mkdirSync(outDir, { recursive: true })
  const outFile = path.join(outDir, 'venues.jsonl')
  const logFile = path.join(outDir, 'fetch.log')

  const docs = fs.readFileSync(path.resolve(opts.catalog), 'utf8').split('\n').filter(Boolean).map(JSON.parse)
  const done = new Set()
  if (fs.existsSync(outFile)) {
    for (const line of fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean)) {
      try { done.add(JSON.parse(line)._id) } catch (e) { /* 尾行截断则重抓该条 */ }
    }
  }
  let pending = docs.filter((doc) => !done.has(doc._id))
  if (opts.limit) pending = pending.slice(0, opts.limit)
  const log = (msg) => fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`)
  log(`start: total=${docs.length} done=${done.size} pending=${pending.length} concurrency=${opts.concurrency}`)

  let processed = 0
  let matchedDocs = 0
  let cursor = 0
  const worker = async () => {
    while (cursor < pending.length) {
      const doc = pending[cursor++]
      const query = [doc.abbr, doc.title].filter(Boolean).join(' ')
      const { items, error } = await crossrefQuery(query)
      const events = matchEvents(doc, items)
      if (events.length) matchedDocs++
      fs.appendFileSync(outFile, JSON.stringify({
        _id: doc._id, abbr: doc.abbr || '', query, error: error || undefined, events
      }) + '\n')
      processed++
      if (processed % 100 === 0) log(`progress: ${processed}/${pending.length} matched=${matchedDocs}`)
      await sleep(150)
    }
  }
  await Promise.all(Array.from({ length: opts.concurrency }, worker))
  log(`finish: processed=${processed} matched=${matchedDocs}`)
  console.log(JSON.stringify({ processed, matchedDocs, outFile }))
}

main().catch((e) => { console.error(e); process.exit(1) })
