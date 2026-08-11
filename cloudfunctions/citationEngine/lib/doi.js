// lib/doi.js —— DOI/标题 → CSL-JSON 元数据获取
//
// DOI 经 CrossRef 内容协商直接取 CSL-JSON（application/vnd.citationstyles.csl+json）。
// 标题经 CrossRef /works 检索出 DOI 后复用 DOI 转换链路。
// mailto 进入 CrossRef「礼貌池」，速率更稳定；统一在云函数发起，前端不直连第三方。
const https = require('https')

const CACHE_TTL_MS = 60 * 60 * 1000
const CACHE_LIMIT = 50
const TITLE_SEARCH_ROWS = 10
// Reject partial phrase overlap instead of silently citing a different paper.
const TITLE_MATCH_MIN_SIMILARITY = 0.75
const _cslCache = new Map()

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function getCached(key) {
  const hit = _cslCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.time > CACHE_TTL_MS) {
    _cslCache.delete(key)
    return null
  }
  return clone(hit.value)
}

function setCached(key, value) {
  if (_cslCache.size >= CACHE_LIMIT) {
    const first = _cslCache.keys().next().value
    if (first) _cslCache.delete(first)
  }
  _cslCache.set(key, { time: Date.now(), value: clone(value) })
}

/** 清洗各种 DOI 写法为纯 DOI（去掉 https://doi.org/、doi: 前缀） */
function cleanDoi(raw) {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
}

function firstTitle(item) {
  const title = item && item.title
  if (Array.isArray(title)) return title[0] || ''
  return title || ''
}

function normalizeTitleWords(value) {
  const text = String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
    .trim()
  return text ? text.split(/\s+/).filter(Boolean) : []
}

function titleSimilarity(a, b) {
  const aWords = normalizeTitleWords(a)
  const bWords = normalizeTitleWords(b)
  const aCompact = aWords.join('')
  const bCompact = bWords.join('')
  if (!aCompact || !bCompact) return 0
  if (aCompact === bCompact) return 1

  let best = 0
  if (aCompact.includes(bCompact) || bCompact.includes(aCompact)) {
    best = Math.min(aCompact.length, bCompact.length) / Math.max(aCompact.length, bCompact.length)
  }

  const bSet = new Set(bWords)
  const seen = new Set()
  let overlap = 0
  for (const word of aWords) {
    if (seen.has(word)) continue
    seen.add(word)
    if (bSet.has(word)) overlap += 1
  }
  const dice = overlap ? (2 * overlap) / (aWords.length + bWords.length) : 0
  return Math.max(best, dice)
}

function pickTitleCandidate(query, items) {
  return (items || [])
    .map((item) => ({
      item,
      title: firstTitle(item),
      doi: item && item.DOI,
      score: Number(item && item.score) || 0,
      similarity: titleSimilarity(query, firstTitle(item))
    }))
    .filter((x) => x.title && x.doi)
    .sort((a, b) => (b.similarity - a.similarity) || (b.score - a.score))[0] || null
}

function issuedFromYear(year, publicationDate) {
  const parts = String(publicationDate || '')
    .split('-')
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0)
  if (parts.length) return { 'date-parts': [parts] }
  const parsedYear = Number(year)
  return parsedYear > 0 ? { 'date-parts': [[parsedYear]] } : undefined
}

function crossrefItemToCsl(item) {
  const typeMap = {
    'journal-article': 'article-journal',
    'proceedings-article': 'paper-conference',
    'book-chapter': 'chapter',
    'book-section': 'chapter',
    'dissertation': 'thesis',
    'posted-content': 'article',
    'report': 'report',
    'dataset': 'dataset',
    'book': 'book',
    'monograph': 'book'
  }
  const csl = clone(item || {})
  csl.type = typeMap[csl.type] || csl.type || 'article'
  csl.title = firstTitle(item)
  if (Array.isArray(csl['container-title'])) csl['container-title'] = csl['container-title'][0] || ''
  if (Array.isArray(csl['short-container-title'])) csl['container-title-short'] = csl['short-container-title'][0] || ''
  if (Array.isArray(csl.ISSN)) csl.ISSN = csl.ISSN[0] || ''
  if (Array.isArray(csl.ISBN)) csl.ISBN = csl.ISBN[0] || ''
  return csl
}

function semanticScholarToCsl(item) {
  const publicationTypes = Array.isArray(item && item.publicationTypes) ? item.publicationTypes : []
  const isConference = publicationTypes.some((value) => /conference/i.test(value))
  const isJournal = publicationTypes.some((value) => /journal/i.test(value))
  const journal = (item && item.journal) || {}
  const venue = (item && item.publicationVenue && item.publicationVenue.name) || (item && item.venue) || ''
  const doi = cleanDoi(item && item.externalIds && item.externalIds.DOI)
  const csl = {
    id: (item && item.paperId) || doi || (item && item.title),
    type: isConference ? 'paper-conference' : (isJournal ? 'article-journal' : 'article'),
    title: (item && item.title) || '',
    author: ((item && item.authors) || []).map((author) => ({ literal: author.name || '' })).filter((author) => author.literal),
    issued: issuedFromYear(item && item.year, item && item.publicationDate),
    'container-title': venue,
    volume: journal.volume || '',
    issue: journal.issue || '',
    page: journal.pages || '',
    DOI: doi,
    URL: doi ? `https://doi.org/${doi}` : ((item && item.url) || '')
  }
  for (const key of Object.keys(csl)) {
    if (csl[key] === '' || csl[key] === undefined || (Array.isArray(csl[key]) && !csl[key].length)) delete csl[key]
  }
  return csl
}

/** GET 一个返回 JSON 的 URL，自动跟随重定向（最多 5 次）。单次超时默认 8 秒，留出云函数总超时的兜底空间 */
function httpGetJson(url, headers, redirectsLeft = 5, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: timeoutMs }, (res) => {
      const { statusCode } = res
      // 跟随重定向（doi.org 会跳到具体注册机构）
      if (statusCode >= 300 && statusCode < 400 && res.headers.location) {
        res.resume()
        if (redirectsLeft <= 0) return reject(new Error('重定向次数过多'))
        return httpGetJson(res.headers.location, headers, redirectsLeft - 1, timeoutMs).then(resolve, reject)
      }
      if (statusCode !== 200) {
        res.resume()
        const error = new Error(`请求失败（HTTP ${statusCode}）`)
        error.statusCode = statusCode
        const retryAfter = Number(res.headers['retry-after'])
        if (retryAfter > 0) error.retryAfterMs = retryAfter * 1000
        return reject(error)
      }
      let buf = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { buf += c })
      res.on('end', () => {
        try { resolve(JSON.parse(buf)) } catch (e) { reject(new Error('返回内容不是合法 JSON')) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('请求超时')))
    req.on('error', reject)
  })
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function httpGetJsonWithRetry(url, headers, retries = 2) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await httpGetJson(url, headers)
    } catch (error) {
      lastError = error
      const retryable = error && (error.statusCode === 429 || error.statusCode >= 500)
      if (!retryable || attempt === retries) throw error
      await wait(error.retryAfterMs || (1200 * (attempt + 1)))
    }
  }
  throw lastError
}

/**
 * 取 DOI 的 CSL-JSON 元数据
 * @param {string} doi 原始 DOI（可带前缀）
 * @param {string} mailto CrossRef 礼貌池邮箱
 * @returns {Promise<object>} CSL-JSON
 */
async function fetchCslByDoi(doi, mailto) {
  const id = cleanDoi(doi)
  if (!/^10\.\d{4,9}\/\S+$/.test(id)) {
    throw new Error('DOI 格式不正确（应形如 10.xxxx/xxxxx）')
  }
  const cacheKey = id.toLowerCase()
  const cached = getCached(cacheKey)
  if (cached) return cached

  const headers = {
    'Accept': 'application/vnd.citationstyles.csl+json',
    'User-Agent': `MiraResearch/1.0 (mailto:${mailto || 'anonymous@example.com'})`
  }
  const mailtoQs = mailto ? `?mailto=${encodeURIComponent(mailto)}` : ''
  // 优先 CrossRef 转换端点；doi.org 兜底（兼容 DataCite 等其它注册机构）
  const urls = [
    `https://api.crossref.org/works/${encodeURI(id)}/transform/application/vnd.citationstyles.csl+json${mailtoQs}`,
    `https://doi.org/${encodeURI(id)}`
  ]
  let lastErr
  for (const url of urls) {
    try {
      const csl = await httpGetJson(url, headers)
      setCached(cacheKey, csl)
      return csl
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr || new Error('DOI 解析失败')
}

/**
 * 通过标题检索 DOI，再取 CSL-JSON 元数据。
 * @param {string} title 标题（一行一个标题）
 * @param {string} mailto CrossRef 礼貌池邮箱
 * @returns {Promise<object>} CSL-JSON
 */
async function fetchCslByTitle(title, mailto) {
  const query = String(title || '').replace(/\s+/g, ' ').trim()
  if (query.length < 4) throw new Error('标题太短，至少需要 4 个字符')

  const cacheKey = `title:${normalizeTitleWords(query).join(' ')}`
  const cached = getCached(cacheKey)
  if (cached) return cached

  const headers = {
    'Accept': 'application/json',
    'User-Agent': `MiraResearch/1.0 (mailto:${mailto || 'anonymous@example.com'})`
  }
  const params = [
    `query.title=${encodeURIComponent(query)}`,
    `rows=${TITLE_SEARCH_ROWS}`
  ]
  if (mailto) params.push(`mailto=${encodeURIComponent(mailto)}`)

  let crossrefBest = null
  let crossrefError = null
  try {
    const data = await httpGetJson(`https://api.crossref.org/works?${params.join('&')}`, headers)
    const items = data && data.message && Array.isArray(data.message.items) ? data.message.items : []
    crossrefBest = pickTitleCandidate(query, items)
    if (crossrefBest && crossrefBest.similarity >= TITLE_MATCH_MIN_SIMILARITY) {
      let csl
      try {
        csl = crossrefItemToCsl(await fetchCslByDoi(crossrefBest.doi, mailto))
        if (titleSimilarity(query, csl.title) < TITLE_MATCH_MIN_SIMILARITY) {
          csl = { ...crossrefItemToCsl(crossrefBest.item), ...csl, title: crossrefBest.title }
        }
      } catch (e) {
        csl = crossrefItemToCsl(crossrefBest.item)
      }
      setCached(cacheKey, csl)
      return csl
    }
  } catch (e) {
    crossrefError = e
  }

  try {
    const fields = 'title,authors,year,venue,publicationVenue,externalIds,url,publicationDate,journal,publicationTypes'
    const url = `https://api.semanticscholar.org/graph/v1/paper/search/match?query=${encodeURIComponent(query)}&fields=${encodeURIComponent(fields)}`
    const data = await httpGetJsonWithRetry(url, headers)
    const matches = Array.isArray(data && data.data) ? data.data : (data ? [data] : [])
    const matched = matches[0]
    const similarity = titleSimilarity(query, matched && matched.title)
    if (!matched || similarity < TITLE_MATCH_MIN_SIMILARITY) {
      throw new Error('Semantic Scholar 未找到高可信标题匹配')
    }
    const doi = cleanDoi(matched.externalIds && matched.externalIds.DOI)
    let csl
    if (doi) {
      try {
        const fallback = semanticScholarToCsl(matched)
        csl = { ...fallback, ...crossrefItemToCsl(await fetchCslByDoi(doi, mailto)), title: matched.title }
      } catch (e) {
        csl = semanticScholarToCsl(matched)
      }
    } else {
      csl = semanticScholarToCsl(matched)
    }
    setCached(cacheKey, csl)
    return csl
  } catch (semanticError) {
    const closest = crossrefBest && crossrefBest.title
    if (closest) throw new Error(`未找到高可信标题匹配（Crossref 最接近：${closest}；Semantic Scholar：${semanticError.message || semanticError}）`)
    throw crossrefError || semanticError || new Error('未找到匹配的文献记录')
  }
}

module.exports = {
  cleanDoi,
  fetchCslByDoi,
  fetchCslByTitle,
  titleSimilarity,
  crossrefItemToCsl,
  semanticScholarToCsl
}
