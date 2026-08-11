#!/usr/bin/env node
'use strict'

// 把 CCF/EI 会议目录合并成「一个会议一条记录」的导入文件：
//   - EI 届次（NON-SERIALS Proceedings）按 简称+规范化标题 聚成会议系列，届次进 instances；
//   - EI 活跃系列的补充信息（主办候选/频率/ISSN/最新 ISBN）经 latest_proceeding_title 锚定到所在簇；
//   - CCF 推荐会议经补充包 ei_matched_latest_proceeding（高/中置信）或届次工作包（简称词边界守卫）并入所在簇，
//     无法并入的保留为独立 CCF 记录；
//   - 近 5 届工作包仅用作系列归属（簇合并）与 CCF 匹配信号，其举办地字段不采用；
//   - 举办信息（近 4 届的年份/届数/线上/举办地）来自 Crossref 抓取结果（--venues，
//     由 scripts/fetch-conference-venues-crossref.js 生成），生成 recent_events；缺口按 EI 届次兜底。
// 输入见 --raw / --supplement / --events / --venues；输出 conferences.import.json（JSONL，整库替换导入）。

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const SOURCE_DATE = '2026-07-12'
const UPDATED_AT = Date.parse(`${SOURCE_DATE}T00:00:00Z`)
// 只收录活跃会议：EI 最新收录年须不早于该年份；CCF 现行推荐会议不受此限
const ACTIVE_SINCE = 2024
// 同简称组内与任一成员届次标题的显著词 Jaccard 达到该值才视为同一会议。
// 阈值偏严：宁可同一会议拆成两张卡，也不把共用简称的不同会议（如 ICPE 的
// Performance Engineering 与 Power Engineering，Jaccard 恰为 0.5）并进一张卡。
const SAME_SERIES_JACCARD = 0.55

function parseArgs(argv) {
  const out = { raw: '', supplement: '', events: '', venues: '', out: '' }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raw') out.raw = argv[++i] || ''
    else if (argv[i] === '--supplement') out.supplement = argv[++i] || ''
    else if (argv[i] === '--events') out.events = argv[++i] || ''
    else if (argv[i] === '--venues') out.venues = argv[++i] || ''
    else if (argv[i] === '--out') out.out = argv[++i] || ''
  }
  if (!out.raw) throw new Error('缺少 --raw，须指向会议目录工作包解压目录（含 ei_proceedings_2020_2026.json）')
  if (!out.supplement) throw new Error('缺少 --supplement，须指向会议补充信息工作包解压目录')
  if (!out.events) throw new Error('缺少 --events，须指向近5届年份与举办地工作包解压目录')
  return out
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''))
}

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function norm(value) {
  return text(value).toLowerCase().replace(/[^a-z0-9一-龥]+/g, '')
}

function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function splitPipe(value) {
  return text(value).split(/\s*\|\s*/).map(text).filter(Boolean)
}

function splitYears(value) {
  return text(value).split(/\s*,\s*/).map(Number).filter((year) => year >= 1900 && year <= 2100)
}

function stableId(type, key) {
  const hash = crypto.createHash('sha1').update(`${type}|${key}`).digest('hex').slice(0, 24)
  return `conf-${hash}`
}

const STOP_TOKENS = new Set(['of', 'the', 'on', 'and', 'for', 'in', 'with', 'a', 'an', 'to', 'at', 'its', 'proceedings', 'proceeding'])

function significantTokens(value) {
  return text(value).toLowerCase().split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !STOP_TOKENS.has(token) && !/^20\d\d$/.test(token) && !/^\d+(st|nd|rd|th)$/.test(token))
}

/** 解析届次标题：提取会议简称、年份与去掉届数/年份后的基础标题 */
function parseProceedingTitle(title) {
  let t = text(title)
    .replace(/\s*[-–]\s*(conference\s+)?proceedings?\s*$/i, '')
    .replace(/,\s*(conference\s+)?proceedings?(\s+of\s+the\s+conference)?\s*$/i, '')
  let acro = ''
  let year = null
  let base = t
  let m = t.match(/^([^,]{1,40}?)\s+(20\d\d)\s*[-–:]\s+(.+)$/)
  if (m && /[a-z]/i.test(m[1]) && !/^20\d\d$/.test(m[1])) {
    acro = m[1]
    year = Number(m[2])
    base = m[3]
  } else if ((m = t.match(/^(.+?),\s*([^,]{1,40}?)\s+(20\d\d)$/)) && /[a-z]/i.test(m[2])) {
    base = m[1]
    acro = m[2]
    year = Number(m[3])
  } else if ((m = t.match(/^(.+?)\s+(20\d\d)$/))) {
    base = m[1]
    year = Number(m[2])
  } else if ((m = t.match(/^(20\d\d)\s+(.+)$/))) {
    year = Number(m[1])
    base = m[2]
  }
  base = base
    .replace(/\b\d+(st|nd|rd|th)\b/gi, ' ')
    .replace(/\b20\d\d\b/g, ' ')
    .replace(/^\s*edition of the\s+/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  const ordinal = text(title).match(/\b(\d+)(?:st|nd|rd|th)\b/i)
  const edition = ordinal && Number(ordinal[1]) >= 1 && Number(ordinal[1]) <= 500 ? Number(ordinal[1]) : null
  return { acro, year, base, edition, acroNorm: norm(acro), baseNorm: norm(base) }
}

/** 展示用标题清理：去掉简称回显、Proceedings 前后缀与届数/年份前缀 */
function cleanDisplayTitle(title, acro) {
  let t = text(title)
    .replace(/\s*[-–]\s*(conference\s+)?proceedings?\s*$/i, '')
    .replace(/,\s*(conference\s+)?proceedings?(\s+of\s+the\s+conference)?\s*$/i, '')
  if (acro) t = t.replace(new RegExp(`^${escapeReg(acro)}\\s*(20\\d\\d)?\\s*[-–:]\\s*`, 'i'), '')
  t = t
    .replace(/^proceedings\s+of\s+(the\s+)?/i, '')
    .replace(/^(20\d\d)\s+/, '')
    .replace(/^\d+(st|nd|rd|th)\s+/i, '')
    .replace(/^edition of the\s+/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return t || text(title)
}

/** 简称词边界守卫：届次标题里必须以独立词形式出现该简称 */
function titleHasAcronym(title, acro) {
  const a = text(acro).toLowerCase()
  if (!a) return false
  return new RegExp(`(^|[^a-z0-9])${escapeReg(a)}([^a-z0-9]|$)`, 'i').test(text(title).toLowerCase())
}

function pickMode(values) {
  const counts = new Map()
  for (const value of values.map(text).filter(Boolean)) {
    counts.set(value, (counts.get(value) || 0) + 1)
  }
  let best = ''
  let bestCount = 0
  for (const [value, count] of counts) {
    if (count > bestCount) { best = value; bestCount = count }
  }
  return best
}

function jaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0
  let inter = 0
  for (const token of setA) if (setB.has(token)) inter++
  return inter / (setA.size + setB.size - inter)
}

/** 把全部届次聚成会议簇：同简称组内按显著词相似度并簇，无简称的按基础标题精确并簇 */
function clusterProceedings(proceedings) {
  const parsed = proceedings.map((row) => {
    const info = parseProceedingTitle(row.source_title)
    return { row, ...info, tokens: new Set(significantTokens(info.base)) }
  })
  const clusters = []
  const byAcro = new Map()
  const byBase = new Map()
  for (const item of parsed) {
    let cluster = null
    if (item.acroNorm) {
      const group = byAcro.get(item.acroNorm) || []
      for (const candidate of group) {
        if (candidate.memberTokens.some((tokens) => jaccard(item.tokens, tokens) >= SAME_SERIES_JACCARD)) {
          cluster = candidate
          break
        }
      }
      if (!cluster) {
        cluster = { acroNorm: item.acroNorm, memberTokens: [], members: [] }
        clusters.push(cluster)
        group.push(cluster)
        byAcro.set(item.acroNorm, group)
      }
      cluster.memberTokens.push(item.tokens)
    } else {
      const key = item.baseNorm || norm(item.row.source_title)
      cluster = byBase.get(key)
      if (!cluster) {
        cluster = { acroNorm: '', memberTokens: [], members: [] }
        clusters.push(cluster)
        byBase.set(key, cluster)
      }
    }
    cluster.members.push(item)
  }
  return clusters
}

/**
 * 近5届工作包的 series_no 是上游的系列归属：同一系列的届次若被相似度聚类拆散，据此合并回一簇。
 * 参与合并的行仅限"被唯一系列认领"的届次（多重认领是上游按简称回填的噪声），
 * 另把各系列的 latest_proceeding_title 锚点（每系列唯一）加入合并，确保系列的早年届次并进活跃主簇。
 */
function mergeClustersBySeries(clusters, eiEvents, series) {
  const byProc = new Map()
  for (const cluster of clusters) {
    for (const member of cluster.members) byProc.set(norm(member.row.source_title), cluster)
  }
  const canonical = new Map()
  const find = (cluster) => {
    let root = cluster
    while (canonical.has(root)) root = canonical.get(root)
    return root
  }
  const bySeries = new Map()
  const claimCount = new Map()
  for (const event of eiEvents) {
    if (!bySeries.has(event.series_no)) bySeries.set(event.series_no, [])
    bySeries.get(event.series_no).push(event)
  }
  // 上游按简称回填届次时会把同一届次塞进多个系列（如 ACM/SPEC ICPE 的 Companion 卷被 5 个系列认领），
  // 这类多重认领的行是噪声，不能作为合并信号——否则会把共用简称的不同会议桥接起来。
  for (const rows of bySeries.values()) {
    for (const key of new Set(rows.map((row) => norm(row.source_title)))) {
      claimCount.set(key, (claimCount.get(key) || 0) + 1)
    }
  }
  let merges = 0
  for (const [seriesNo, rows] of bySeries) {
    const found = []
    // series_no 与系列文件的行序一一对应；锚点标题在系列内唯一，作为该系列主簇的可信代表
    const anchor = series[seriesNo - 1] && series[seriesNo - 1].latest_proceeding_title
    const keys = anchor ? [norm(anchor)] : []
    for (const row of rows) {
      if (claimCount.get(norm(row.source_title)) === 1) keys.push(norm(row.source_title))
    }
    for (const key of keys) {
      const cluster = byProc.get(key)
      if (!cluster) continue
      const root = find(cluster)
      if (!found.includes(root)) found.push(root)
    }
    const target = found[0]
    for (const other of found.slice(1)) {
      target.members.push(...other.members)
      target.memberTokens.push(...(other.memberTokens || []))
      canonical.set(other, target)
      merges++
    }
  }
  const kept = clusters.filter((cluster) => !canonical.has(cluster))
  for (const cluster of kept) {
    // 合并后简称取成员中字典序最小的非空简称；键取最小完整标题规范串，保证 _id 确定且唯一
    const acros = [...new Set(cluster.members.map((m) => m.acroNorm).filter(Boolean))].sort()
    cluster.acroNorm = acros[0] || ''
    cluster.key = `${cluster.acroNorm}|${cluster.members.map((m) => norm(m.row.source_title)).sort()[0]}`
  }
  return { clusters: kept, merges }
}

function readVenues(venuesFile) {
  const byId = new Map()
  if (!venuesFile) return byId
  for (const line of fs.readFileSync(path.resolve(venuesFile), 'utf8').split('\n').filter(Boolean)) {
    const row = JSON.parse(line)
    if (Array.isArray(row.events) && row.events.length) byId.set(row._id, row.events)
  }
  return byId
}

function buildCatalog(rawDir, supplementDir, eventsDir, venuesFile) {
  const proceedings = readJson(path.join(rawDir, 'ei_proceedings_2020_2026.json'))
  const series = readJson(path.join(supplementDir, 'ei_active_series_enriched_2024_2026.json'))
  const ccf = readJson(path.join(supplementDir, 'ccf_conferences_enriched_2026.json'))
  const eiEvents = readJson(path.join(eventsDir, 'ei_event_details.json'))
  const ccfEvents = readJson(path.join(eventsDir, 'ccf_event_details.json'))
  const venuesById = readVenues(venuesFile)

  const merged = mergeClustersBySeries(clusterProceedings(proceedings), eiEvents, series)
  const clusters = merged.clusters
  const clusterByProcNorm = new Map()
  for (const cluster of clusters) {
    for (const member of cluster.members) clusterByProcNorm.set(norm(member.row.source_title), cluster)
  }

  // EI 活跃系列 → 簇：latest_proceeding_title 精确锚定
  let seriesAttached = 0
  let seriesSharedCluster = 0
  for (const row of series) {
    const cluster = clusterByProcNorm.get(norm(row.latest_proceeding_title))
    if (!cluster) continue
    if (!cluster.series) { cluster.series = row; seriesAttached++ } else { seriesSharedCluster++ }
  }

  // CCF → 簇：优先补充包高/中置信匹配，其次届次工作包（简称词边界守卫 + 多数簇）
  const ccfEventRows = new Map()
  for (const event of ccfEvents) {
    const key = `${text(event.acronym)}|${norm(event.conference_name)}`
    if (!ccfEventRows.has(key)) ccfEventRows.set(key, [])
    ccfEventRows.get(key).push(event)
  }
  let ccfMatchedSupplement = 0
  let ccfMatchedEvents = 0
  let ccfConflict = 0
  const standaloneCcf = []
  for (const row of ccf) {
    let cluster = null
    let via = ''
    if (['高', '中'].includes(text(row.ei_match_confidence)) && text(row.ei_matched_latest_proceeding)) {
      cluster = clusterByProcNorm.get(norm(row.ei_matched_latest_proceeding)) || null
      if (cluster) via = 'supplement'
    }
    if (!cluster) {
      const events = (ccfEventRows.get(`${text(row.abbr)}|${norm(row.full_name)}`) || [])
        .filter((event) => titleHasAcronym(event.source_title, row.abbr))
      const votes = new Map()
      for (const event of events) {
        const candidate = clusterByProcNorm.get(norm(event.source_title))
        if (candidate) votes.set(candidate, (votes.get(candidate) || 0) + 1)
      }
      let best = null
      let bestCount = 0
      let total = 0
      for (const [candidate, count] of votes) {
        total += count
        if (count > bestCount) { best = candidate; bestCount = count }
      }
      if (best && bestCount / total >= 0.5) { cluster = best; via = 'events' }
    }
    if (cluster && !cluster.ccf) {
      cluster.ccf = row
      if (via === 'supplement') ccfMatchedSupplement++
      else ccfMatchedEvents++
    } else {
      if (cluster && cluster.ccf) ccfConflict++
      standaloneCcf.push(row)
    }
  }

  const clusterDocs = clusters.map((cluster) => buildClusterDoc(cluster, venuesById))
  const activeDocs = clusterDocs.filter((doc) => doc.in_ccf || (doc.latest_indexed_year || 0) >= ACTIVE_SINCE)
  const droppedInactive = clusterDocs.length - activeDocs.length
  const docs = [...activeDocs]
  for (const row of standaloneCcf) docs.push(buildStandaloneCcfDoc(row, venuesById))

  let docsWithCrossref = 0
  let eventLocations = 0
  let eventOnline = 0
  for (const doc of docs) {
    if (doc.recent_events.some((event) => event.source === 'crossref')) docsWithCrossref++
    eventLocations += doc.recent_events.filter((event) => event.location).length
    eventOnline += doc.recent_events.filter((event) => event.online).length
  }

  return {
    docs,
    summary: {
      generated_at: SOURCE_DATE,
      active_since: ACTIVE_SINCE,
      input: {
        ei_proceedings: proceedings.length,
        ei_series: series.length,
        ccf: ccf.length,
        event_rows: eiEvents.length + ccfEvents.length
      },
      output: {
        clusters: activeDocs.length,
        dropped_inactive_clusters: droppedInactive,
        standalone_ccf: standaloneCcf.length,
        total: docs.length
      },
      merge: {
        series_event_merges: merged.merges,
        series_attached: seriesAttached,
        series_shared_cluster: seriesSharedCluster,
        ccf_matched_supplement: ccfMatchedSupplement,
        ccf_matched_events: ccfMatchedEvents,
        ccf_cluster_conflict: ccfConflict
      },
      venues: {
        source: venuesFile ? 'crossref' : 'none',
        docs_with_crossref: docsWithCrossref,
        recent_event_locations: eventLocations,
        recent_event_online: eventOnline
      },
      collection: 'conferences',
      import_file: 'conferences.import.json',
      import_note: '整库替换：先清空 conferences 集合再导入，旧 conf-* 记录不再使用。'
    }
  }
}

function searchText(doc) {
  return [
    doc.title, doc.abbr, doc.ccf_rank ? `CCF ${doc.ccf_rank}` : '', doc.ccf_category,
    doc.publisher, doc.issn, doc.eissn, ...(doc.subjects || []),
    ...(doc.indexed_years || []), ...(doc.isbn_list || []),
    ...(doc.instances || []).map((instance) => instance.title),
    ...(doc.recent_events || []).map((event) => event.location)
  ].map(text).filter(Boolean).join(' | ')
}

/** 近 4 届举办信息：Crossref 事件为主，EI 届次兜底补全年份/届数 */
function buildRecentEvents(docId, instances, venuesById) {
  const byYear = new Map()
  for (const instance of instances) {
    const year = Number(instance.year)
    if (!year) continue
    const entry = byYear.get(year) || { year, edition: null, online: false, location: '', source: 'ei' }
    if (!entry.edition && instance.edition) entry.edition = instance.edition
    if (instance.online) entry.online = true
    byYear.set(year, entry)
  }
  for (const event of venuesById.get(docId) || []) {
    const year = Number(event.year)
    if (!year) continue
    const entry = byYear.get(year) || { year, edition: null, online: false, location: '', source: 'crossref' }
    entry.source = 'crossref'
    if (event.edition) entry.edition = event.edition
    if (event.online) entry.online = true
    if (text(event.location)) entry.location = text(event.location)
    byYear.set(year, entry)
  }
  return [...byYear.values()].sort((a, b) => b.year - a.year).slice(0, 4)
}

function catalogLabel(inCcf, eiIndexed) {
  if (inCcf && eiIndexed) return 'CCF 推荐 · EI 收录'
  if (inCcf) return 'CCF 推荐会议'
  return 'EI 收录会议'
}

function buildInstances(cluster) {
  const byKey = new Map()
  for (const member of cluster.members) {
    const row = member.row
    const key = `${norm(row.source_title)}|${norm(row.isbn13)}`
    if (byKey.has(key)) continue
    byKey.set(key, {
      year: Number(row.latest_detected_year) || member.year || null,
      edition: member.edition,
      title: text(row.source_title),
      isbn13: text(row.isbn13).replace(/[^0-9X]/gi, ''),
      publisher: text(row.publisher),
      online: /\b(virtual|online)\b/i.test(row.source_title)
    })
  }
  return [...byKey.values()].sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title))
}

function buildClusterDoc(cluster, venuesById) {
  const seriesRow = cluster.series || null
  const ccfRow = cluster.ccf || null
  const acroDisplay = text(ccfRow && ccfRow.abbr) ||
    text(seriesRow && (seriesRow.acronym_enriched || seriesRow.acronym)) ||
    pickMode(cluster.members.map((member) => member.acro))
  const instances = buildInstances(cluster)
  const latest = instances[0] || null
  const years = [...new Set(cluster.members.flatMap((member) => splitYears(member.row.detected_years)))].sort()
  const title = text(ccfRow && ccfRow.full_name) ||
    (seriesRow ? cleanDisplayTitle(seriesRow.representative_name, acroDisplay) : '') ||
    cleanDisplayTitle((latest || {}).title, acroDisplay)
  const subjects = seriesRow ? splitPipe(seriesRow.top_subjects) : topSubjects(cluster)
  const doc = {
    _id: stableId('conf-series', cluster.key),
    record_type: 'conference',
    title,
    abbr: acroDisplay,
    in_ccf: !!ccfRow,
    ei_indexed: true,
    catalog_label: catalogLabel(!!ccfRow, true),
    ccf_rank: text(ccfRow && ccfRow.rank).toUpperCase(),
    ccf_category: text(ccfRow && ccfRow.category),
    ccf_edition: text(ccfRow && ccfRow.edition),
    homepage_url: text(ccfRow && ccfRow.url),
    publisher: text(seriesRow && seriesRow.publisher_mode) || pickMode(instances.map((instance) => instance.publisher)),
    country_region: text(seriesRow && seriesRow.country_region_mode) || pickMode(cluster.members.map((member) => member.row.country_region)),
    language: text(seriesRow && seriesRow.language_mode) || pickMode(cluster.members.map((member) => member.row.language)),
    subjects,
    indexed_years: years,
    latest_indexed_year: years.length ? years[years.length - 1] : null,
    instance_count: instances.length,
    instances,
    recent_events: buildRecentEvents(stableId('conf-series', cluster.key), instances, venuesById),
    isbn_list: [...new Set(instances.map((instance) => instance.isbn13).filter(Boolean))],
    isbn13: (latest && latest.isbn13) || text((ccfRow && ccfRow.latest_isbn13) || (seriesRow && seriesRow.latest_isbn13)).replace(/[^0-9X]/gi, ''),
    issn: text((ccfRow && ccfRow.issn) || (seriesRow && seriesRow.issn)),
    eissn: text((ccfRow && ccfRow.eissn) || (seriesRow && seriesRow.eissn)),
    organizer_candidate: text((ccfRow && ccfRow.organizer_candidate) || (seriesRow && seriesRow.organizer_candidate)),
    organizer_basis: text((ccfRow && ccfRow.organizer_basis) || (seriesRow && seriesRow.organizer_basis)),
    organizer_confidence: text((ccfRow && ccfRow.organizer_confidence) || (seriesRow && seriesRow.organizer_confidence)),
    frequency: text((seriesRow && seriesRow.frequency) || (ccfRow && ccfRow.frequency)),
    frequency_basis: text((seriesRow && seriesRow.frequency_basis) || (ccfRow && ccfRow.frequency_basis)),
    frequency_confidence: text((seriesRow && seriesRow.frequency_confidence) || (ccfRow && ccfRow.frequency_confidence)),
    source_tags: ccfRow ? ['CCF', 'EI'] : ['EI'],
    source_url: text((seriesRow && seriesRow.source_url) || cluster.members[0].row.source_url),
    source_note: 'Compendex Source List 2020—2026 届次按简称与规范化标题聚合；近4届举办信息来自 Crossref 论文集 event 元数据，缺口按 EI 届次兜底。',
    updated_at: UPDATED_AT
  }
  doc.search_text = searchText(doc)
  return doc
}

function topSubjects(cluster) {
  const counts = new Map()
  for (const member of cluster.members) {
    for (const subject of splitPipe(member.row.subjects)) counts.set(subject, (counts.get(subject) || 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([subject]) => subject)
}

function buildStandaloneCcfDoc(row, venuesById) {
  const doc = {
    _id: stableId('ccf-standalone', norm(row.full_name)),
    record_type: 'conference',
    title: text(row.full_name),
    abbr: text(row.abbr),
    in_ccf: true,
    ei_indexed: false,
    catalog_label: catalogLabel(true, false),
    ccf_rank: text(row.rank).toUpperCase(),
    ccf_category: text(row.category),
    ccf_edition: text(row.edition),
    homepage_url: text(row.url),
    publisher: text(row.publisher),
    country_region: '',
    language: '',
    subjects: [text(row.category)].filter(Boolean),
    indexed_years: [],
    latest_indexed_year: null,
    instance_count: 0,
    instances: [],
    recent_events: buildRecentEvents(stableId('ccf-standalone', norm(row.full_name)), [], venuesById),
    isbn_list: [],
    isbn13: '',
    issn: text(row.issn),
    eissn: text(row.eissn),
    organizer_candidate: text(row.organizer_candidate),
    organizer_basis: text(row.organizer_basis),
    organizer_confidence: text(row.organizer_confidence),
    frequency: text(row.frequency),
    frequency_basis: text(row.frequency_basis),
    frequency_confidence: text(row.frequency_confidence),
    source_tags: ['CCF'],
    source_url: text(row.official_source_url),
    source_note: '中国计算机学会 2026 年第七版推荐目录；未能与 EI Source List 届次可靠对应，收录届次以官网为准。',
    updated_at: UPDATED_AT
  }
  doc.search_text = searchText(doc)
  return doc
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const outDir = path.resolve(opts.out || path.join(__dirname, 'out', 'conference-series-20260712'))
  const { docs, summary } = buildCatalog(path.resolve(opts.raw), path.resolve(opts.supplement), path.resolve(opts.events), opts.venues || '')
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'conferences.import.json'), docs.map((doc) => JSON.stringify(doc)).join('\n') + '\n', 'utf8')
  fs.writeFileSync(path.join(outDir, 'conference-series-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(summary, null, 2))
}

if (require.main === module) main()

module.exports = { buildCatalog, parseProceedingTitle, cleanDisplayTitle, titleHasAcronym, norm, stableId }
