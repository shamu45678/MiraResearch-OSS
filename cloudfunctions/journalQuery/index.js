// journalQuery —— 期刊与会议目录查询服务云函数
//
// action:
//   'search'   入参 { keyword, recordType?, page?, pageSize? }  查询期刊、会议或全部
//              返回排序后的前 MAX_RESULTS 条（total 为返回集大小，matched 为实际命中数）
//   'get'      入参 { issn 或 id/key }              取单条
//   'subjects' 无入参                               列出全库去重后的学科标签
//   'initSeed' 入参 { force? }                      已停用；请导入真实 JSONL 数据
//   'stats'    返回集合条目数
//
// 集合：journals（_id = 主 ISSN；无 ISSN 的国内目录刊用 domestic-* id）。
// 建议在云开发控制台为 issn / eissn / title / alt_title 建索引。
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
const COLL = 'journals'
const CONF_COLL = 'conferences'
const QUERY_BATCH_SIZE = 100
// 单次搜索的成本上限：最多扫描 MAX_SCAN 条命中文档参与排序，排序后最多返回 MAX_RESULTS 条。
// 命中数超过 MAX_SCAN 的宽泛关键词只在前 MAX_SCAN 条内排序，请细化关键词。
const MAX_SCAN = 2000
const MAX_RESULTS = 200
// 聚合默认只返回 20 条（云函数端同样生效），学科去重后有 600+ 个，必须显式放大
const SUBJECTS_LIMIT = 1000
const ok = (data) => ({ success: true, data })
const fail = (error) => ({ success: false, error })

/** 转义正则元字符，避免用户输入造成非法正则 */
function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 归一化 ISSN：提取 8 位（末位可为 X），输出 XXXX-XXXX；不合规返回 null */
function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  if (!/^\d{7}[\dX]$/.test(raw)) return null
  return raw.slice(0, 4) + '-' + raw.slice(4)
}

function normIsbn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^(\d{10}|\d{13})$/.test(raw) ? raw : null
}

function normText(input) {
  return String(input || '').toLowerCase().replace(/\s+/g, ' ').trim()
}

// conferences 集合可能尚未在云环境创建（目录导入是控制台手动步骤，见 scripts/CONFERENCE-CATALOG-IMPORT.md）。
// 该窗口期把会议侧查询降级为空结果，不让整个 search/stats 报错。
function isCollectionMissing(e) {
  const msg = String((e && (e.errMsg || e.message)) || '')
  return !!e && (e.errCode === -502005 || /collection.*(not exist|不存在)|COLLECTION_NOT_EXIST/i.test(msg))
}

function compactText(input) {
  return normText(input).replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
}

function textScore(value, queryText, queryCompact, weights) {
  const text = normText(value)
  const compact = compactText(value)
  if (!text || !queryCompact) return { score: 0, distance: Number.MAX_SAFE_INTEGER }

  const distance = Math.abs(compact.length - queryCompact.length)
  if (text === queryText || compact === queryCompact) return { score: weights.exact, distance }
  if (text.startsWith(queryText) || compact.startsWith(queryCompact)) return { score: weights.prefix, distance }

  const words = text.split(/[\s,.;:()[\]{}\-_/|]+/).filter(Boolean)
  if (words.some((word) => word.startsWith(queryText))) return { score: weights.wordPrefix, distance }

  const index = compact.indexOf(queryCompact)
  if (index >= 0) return { score: weights.contains - Math.min(index, 50), distance }

  const tokens = queryText.split(/\s+/).filter(Boolean)
  if (tokens.length > 1 && tokens.every((token) => text.includes(token))) {
    return { score: weights.tokens, distance }
  }

  return { score: 0, distance: Number.MAX_SAFE_INTEGER }
}

function bestScore(current, next) {
  if (next.score > current.score) return next
  if (next.score === current.score && next.distance < current.distance) return next
  return current
}

function relevance(journal, keyword, issn) {
  const queryText = normText(keyword)
  const queryCompact = compactText(keyword)
  let best = { score: 0, distance: Number.MAX_SAFE_INTEGER }

  if (issn && (normIssn(journal.issn) === issn || normIssn(journal.eissn) === issn)) {
    best = { score: 10000, distance: 0 }
  }

  best = bestScore(best, textScore(journal.title, queryText, queryCompact, {
    exact: 9000, prefix: 8200, wordPrefix: 7400, contains: 6200, tokens: 5400
  }))
  best = bestScore(best, textScore(journal.alt_title, queryText, queryCompact, {
    exact: 8800, prefix: 8000, wordPrefix: 7200, contains: 6000, tokens: 5200
  }))
  best = bestScore(best, textScore(journal.abbr, queryText, queryCompact, {
    exact: 8600, prefix: 7800, wordPrefix: 7000, contains: 5800, tokens: 5000
  }))
  best = bestScore(best, textScore(journal.domestic_index_text, queryText, queryCompact, {
    exact: 7600, prefix: 7000, wordPrefix: 6400, contains: 5200, tokens: 4600
  }))
  best = bestScore(best, textScore(journal.search_text, queryText, queryCompact, {
    exact: 7400, prefix: 6800, wordPrefix: 6200, contains: 5000, tokens: 4400
  }))
  const isbnQuery = normIsbn(keyword)
  if (isbnQuery && (normIsbn(journal.isbn13) === isbnQuery ||
    (Array.isArray(journal.isbn_list) && journal.isbn_list.some((isbn) => normIsbn(isbn) === isbnQuery)))) {
    best = bestScore(best, { score: 10000, distance: 0 })
  }

  return best
}

// 会议记录（合并版）用 in_ccf / ei_indexed 标记目录归属；catalog_type 是合并前旧数据的字段，兼容保留
function catalogPriority(item) {
  if (!item || item.record_type !== 'conference') return 400
  if (item.in_ccf || item.catalog_type === 'ccf' || item.ccf_rank) return 300
  if (item.ei_indexed || String(item.catalog_type || '').indexOf('ei_') === 0) return 200
  return 100
}

function rankJournals(list, keyword, issn) {
  return (list || [])
    .map((journal, index) => {
      const r = relevance(journal, keyword, issn)
      return { journal, index, score: r.score, distance: r.distance }
    })
    .sort((a, b) => (
      b.score - a.score ||
      a.distance - b.distance ||
      catalogPriority(b.journal) - catalogPriority(a.journal) ||
      Number(b.journal.if_value || 0) - Number(a.journal.if_value || 0) ||
      String(a.journal.title || '').localeCompare(String(b.journal.title || '')) ||
      a.index - b.index
    ))
    .map((item) => item.journal)
}

async function getAll(query, total) {
  const list = []
  for (let offset = 0; offset < total; offset += QUERY_BATCH_SIZE) {
    const chunk = (await query.skip(offset).limit(QUERY_BATCH_SIZE).get()).data || []
    list.push(...chunk)
    if (chunk.length < QUERY_BATCH_SIZE) break
  }
  return list
}

async function search(event) {
  const keyword = String(event.keyword || '').trim()
  const recordType = ['journal', 'conference'].includes(event.recordType) ? event.recordType : 'all'
  const pageSize = Math.min(Math.max(Number(event.pageSize) || 20, 1), MAX_RESULTS)
  const page = Math.max(Number(event.page) || 1, 1)
  if (!keyword) return { list: [], total: 0, page, pageSize, recordType }

  const issn = normIssn(keyword)
  const isbn = normIsbn(keyword)
  const reg = db.RegExp({ regexp: escapeReg(keyword), options: 'i' })
  const journalConds = [
    { title: reg },
    { alt_title: reg },
    { abbr: reg },
    { domestic_index_text: reg }
  ]
  if (issn) {
    journalConds.push({ issn })
    journalConds.push({ eissn: issn })
  }

  const conferenceConds = [{ title: reg }, { abbr: reg }, { search_text: reg }]
  if (isbn) {
    conferenceConds.push({ isbn13: isbn })
    // 合并后的会议记录把历届 ISBN 收在 isbn_list 数组里，数组字段等值查询即包含匹配
    conferenceConds.push({ isbn_list: isbn })
  }

  const scanCollection = async (collection, conds, type) => {
    const query = db.collection(collection).where(_.or(conds))
    const matched = (await query.count()).total
    const rows = await getAll(query, Math.min(matched, MAX_SCAN))
    return { matched, rows: rows.map((row) => ({ ...row, record_type: type })) }
  }

  const jobs = []
  if (recordType !== 'conference') jobs.push(scanCollection(COLL, journalConds, 'journal'))
  if (recordType !== 'journal') {
    jobs.push(scanCollection(CONF_COLL, conferenceConds, 'conference').catch((e) => {
      if (!isCollectionMissing(e)) throw e
      return { matched: 0, rows: [] }
    }))
  }
  const groups = await Promise.all(jobs)
  const matched = groups.reduce((sum, group) => sum + group.matched, 0)
  const scanned = groups.reduce((all, group) => all.concat(group.rows), [])
  const ranked = rankJournals(scanned, keyword, issn).slice(0, MAX_RESULTS)
  const start = (page - 1) * pageSize
  const list = ranked.slice(start, start + pageSize)
  return { list, total: ranked.length, matched, page, pageSize, recordType, issnMatched: !!issn, isbnMatched: !!isbn }
}

async function get(event) {
  const raw = String(event.issn || event.id || event.key || '').trim()
  const isConference = event.recordType === 'conference'
  const collection = isConference ? CONF_COLL : COLL
  if (!raw) throw new Error('缺少期刊标识')
  // 会议记录没有 issn 字段，且 conf-<hash> 形式的 _id 偶可被误判成 ISSN，只对期刊做 ISSN 解释
  const issn = isConference ? null : normIssn(raw)
  const r = issn
    ? await db.collection(collection).where(_.or([{ issn }, { eissn: issn }])).limit(1).get()
    : await db.collection(collection).where({ _id: raw }).limit(1).get()
  return r.data[0] || null
}

async function stats() {
  const [journals, conferences] = await Promise.all([
    db.collection(COLL).count(),
    db.collection(CONF_COLL).count().catch((e) => {
      if (!isCollectionMissing(e)) throw e
      return { total: 0 }
    })
  ])
  return { total: journals.total + conferences.total, journals: journals.total, conferences: conferences.total }
}

// 列出全库去重后的学科标签（聚合 unwind + group），用于前端「学科领域」下拉
async function subjects() {
  const res = await db.collection(COLL).aggregate()
    .project({ subjects: 1 })
    .unwind('$subjects')
    .group({ _id: '$subjects' })
    .limit(SUBJECTS_LIMIT)
    .end()
  const list = (res.list || [])
    .map((r) => r._id)
    .filter((s) => s && String(s).trim())
    .sort()
  return { subjects: list }
}

async function initSeed(event) {
  const existing = (await db.collection(COLL).count()).total
  return {
    inserted: 0,
    existing,
    note: 'Sample seed data has been removed. Import scripts/out/journals.import.json into the journals collection instead.'
  }
}

exports.main = async (event = {}) => {
  const action = event.action || 'search'
  try {
    if (action === 'search') return ok(await search(event))
    if (action === 'get') return ok(await get(event))
    if (action === 'subjects') return ok(await subjects())
    if (action === 'stats') return ok(await stats())
    if (action === 'initSeed') return ok(await initSeed(event))
    return fail(`未知 action：${action}`)
  } catch (e) {
    return fail(e && e.message ? e.message : String(e))
  }
}

exports._test = { normIssn, normIsbn, relevance, rankJournals, catalogPriority }
