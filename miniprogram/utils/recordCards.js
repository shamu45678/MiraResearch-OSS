const { call } = require('./cloud.js')
const { cleanJournalTitle } = require('./journalTitle.js')

const STYLE_TITLE_RE = /^(APA|GB\/T|IEEE|MLA|Chicago|BibTeX|RIS|参考文献)/i
const CONFERENCE_RE = /(会议|conference|proceedings|paper-conference|neurips|nips|cvpr|iccv|eccv|iclr|icml|acl|naacl|emnlp|aaai|ijcai|kdd|sigir|sigmod|www|chi|uist|icra|iros)/i
const INPUT_TYPES = { auto: true, doi: true, title: true, bibtex: true, ris: true, csljson: true, csl: true }

function firstText(value) {
  if (Array.isArray(value)) return value[0] ? String(value[0]) : ''
  return value === null || value === undefined ? '' : String(value)
}

// 北大核心目录源数据的分类名带提取残留空格（如「自然资源与环境 科学」），中文字符间的空白一律去掉
function cleanCjkSpaces(text) {
  return String(text || '').replace(/([一-鿿、，。；：·])\s+(?=[一-鿿、，。；：·])/g, '$1')
}

function cleanVenueName(value) {
  return firstText(value)
    .replace(/\s+/g, ' ')
    .replace(/\s*[,.，。]\s*$/, '')
    .replace(/\s*\(?((19|20)\d{2})\)?\s*$/, '')
    .trim()
}

function normalizeKey(value) {
  return cleanVenueName(value)
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
}

function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  if (!/^\d{7}[\dX]$/.test(raw)) return ''
  return raw.slice(0, 4) + '-' + raw.slice(4)
}

// 期刊记录 payload 有两种形状：期刊对象本身，或 { issn, id, journal } 包壳（期刊页点击历史）；
// 引用类 payload 的 journal 还可能是字符串刊名，取元数据时须排除
function journalMetaSource(payload) {
  const p = payload || {}
  const j = p.journal
  return (j && typeof j === 'object' && !Array.isArray(j)) ? j : p
}

// 会议记录 payload 与期刊一致：详情页直接存会议对象，搜索页历史则使用 { id, conference } 包壳。
function conferenceMetaSource(payload) {
  const p = payload || {}
  const c = p.conference
  return (c && typeof c === 'object' && !Array.isArray(c)) ? c : p
}

function formatIf(value) {
  return (value === null || value === undefined || value === '') ? '-' : String(value)
}

function isEiJournal(meta) {
  const raw = `${firstText(meta && meta.index_db)} ${firstText(meta && meta.index)}`
  return !!(meta && (meta.ei || meta.ei_compendex || /\bEI\b/i.test(raw)))
}

const DOMESTIC_TAGS = {
  pku_core: { text: '北核', tone: 'purple-light' },
  cssci: { text: 'CSSCI', tone: 'purple' },
  cscd: { text: 'CSCD', tone: 'purple-deep' },
  cstpcd: { text: '科技核心', tone: 'purple-deeper' },
  ami: { text: 'AMI', tone: 'purple-deepest' }
}

function buildDomesticTags(meta) {
  const source = meta && meta.domestic_indexes
  const codes = Array.isArray(source)
    ? source.map((item) => item && item.code)
    : Object.keys(DOMESTIC_TAGS).filter((key) => source && source[key])
  const seen = {}
  return codes
    .map((key) => DOMESTIC_TAGS[key])
    .filter(Boolean)
    .filter((tag) => {
      if (seen[tag.text]) return false
      seen[tag.text] = true
      return true
    })
}

function isDomesticJournal(meta, domesticTags) {
  const category = firstText(meta && meta.category)
  const subjects = Array.isArray(meta && meta.subjects) ? meta.subjects : []
  const labels = Array.isArray(meta && meta.domestic_index_labels) ? meta.domestic_index_labels : []
  const indexes = meta && meta.domestic_indexes
  return category === '中文期刊' ||
    subjects.indexOf('中文期刊') !== -1 ||
    labels.length > 0 ||
    (domesticTags && domesticTags.length > 0) ||
    (Array.isArray(indexes) && indexes.length > 0) ||
    (!!indexes && typeof indexes === 'object' && Object.keys(indexes).length > 0)
}

function buildJournalMetricTags(meta) {
  const ifText = formatIf(meta && meta.if_value)
  const quartile = firstText(meta && (meta.jcr_quartile || meta.quartile))
  const domesticTags = buildDomesticTags(meta)
  const domestic = isDomesticJournal(meta, domesticTags)
  const tags = []
  if (ifText !== '-') tags.push({ text: `IF ${ifText}`, tone: 'orange' })
  if (quartile && !domestic) tags.push({ text: `JCR ${quartile}`, tone: 'blue' })
  tags.push(...domesticTags)
  if (isEiJournal(meta)) tags.push({ text: 'EI', tone: 'gray' })
  return tags
}

function eiSubjectKeys(meta) {
  const subjects = []
  if (Array.isArray(meta && meta.ei_subjects)) subjects.push(...meta.ei_subjects)
  if (meta && meta.ei_compendex && Array.isArray(meta.ei_compendex.subjects)) {
    subjects.push(...meta.ei_compendex.subjects)
  }
  const keys = {}
  subjects.forEach((item) => {
    const key = firstText(item).trim().toLowerCase()
    if (key) keys[key] = true
  })
  return keys
}

// 与期刊搜索页 displaySubjects 一致：优先非 EI 的 jcr_category，否则取前两个非 EI subjects
function displaySubjects(meta) {
  const category = cleanCjkSpaces(firstText(meta && meta.jcr_category).trim())
  const eiKeys = eiSubjectKeys(meta)
  if (category && !eiKeys[category.toLowerCase()]) return [category]
  const subjects = Array.isArray(meta && meta.subjects) ? meta.subjects : []
  const seen = {}
  return subjects
    .map((item) => cleanCjkSpaces(firstText(item).trim()))
    .filter((item) => item)
    .filter((item) => !eiKeys[item.toLowerCase()])
    .filter((item) => {
      const key = item.toLowerCase()
      if (seen[key]) return false
      seen[key] = true
      return true
    })
    .slice(0, 2)
}

function uniqueTexts(list) {
  const seen = {}
  return (list || [])
    .map((item) => cleanCjkSpaces(firstText(item).trim()))
    .filter((item) => item)
    .filter((item) => {
      const key = item.toLowerCase()
      if (seen[key]) return false
      seen[key] = true
      return true
    })
}

function versionYear(item) {
  const m = String((item && item.version) || '').match(/\d{4}/)
  return m ? Number(m[0]) : 0
}

function domesticClassValue(meta, code) {
  const classifications = meta && meta.domestic_classifications
  const direct = classifications && classifications[code]
  const directValues = direct && Array.isArray(direct.categories) ? uniqueTexts(direct.categories) : []
  if (directValues.length) return directValues[0]

  const indexes = Array.isArray(meta && meta.domestic_indexes) ? meta.domestic_indexes : []
  const entries = indexes.filter((item) => item && item.code === code)
  if (!entries.length) return ''
  entries.sort((a, b) => versionYear(b) - versionYear(a))
  const item = entries[0]
  if (code === 'pku_core') return cleanCjkSpaces(firstText(item.category).trim())
  if (code === 'cssci') return cleanCjkSpaces(firstText(item.subject || item.category).trim())
  return cleanCjkSpaces(firstText(item.category || item.subject || item.library).trim())
}

function buildSubjectTags(meta) {
  const tags = []
  const seen = {}
  const eiKeys = eiSubjectKeys(meta)
  const add = (text, tone) => {
    const value = cleanCjkSpaces(firstText(text).trim())
    const key = value.toLowerCase()
    if (!value || seen[key]) return
    seen[key] = true
    tags.push({ text: value, tone })
  }
  const category = cleanCjkSpaces(firstText(meta && meta.jcr_category).trim())
  if (category && !eiKeys[category.toLowerCase()]) add(category, 'subject-jcr')
  add(domesticClassValue(meta, 'pku_core'), 'subject-pku')
  add(domesticClassValue(meta, 'cssci'), 'subject-cssci')
  return tags
}

function joinAuthors(value) {
  if (!Array.isArray(value)) return firstText(value)
  return value.map((a) => {
    if (typeof a === 'string') return a
    const given = a.given || ''
    const family = a.family || ''
    return `${given} ${family}`.trim()
  }).filter(Boolean).join(', ')
}

function extractCitationText(payload, item) {
  return firstText(payload.text || item.summary || payload.summary || '')
}

function extractFromRenderedCitation(text) {
  const s = firstText(text).replace(/\s+/g, ' ').trim()
  const doi = (s.match(/10\.\d{4,9}\/[^\s,，。]+/i) || [])[0] || ''
  let authors = ''
  let title = ''
  let venue = ''

  const gb = s.match(/^(.+?)[.。]\s*([^.[。]+)\[[A-ZJ]\][.。]\s*([^,，.。]+)/)
  if (gb) {
    authors = gb[1].trim()
    title = gb[2].trim()
    venue = gb[3].trim()
  }

  if (!title || !venue || !authors) {
    const apa = s.match(/^(.+?)\s*\((19|20)\d{2}\)\.\s*(.+?)\.\s*([^,.，。]+)/)
    if (apa) {
      if (!authors) authors = apa[1].trim()
      if (!title) title = apa[3].trim()
      if (!venue) venue = apa[4].trim()
    }
  }

  if (!title || !venue) {
    const afterYear = s.replace(/^.*?\((19|20)\d{2}\)\.\s*/, '')
    const parts = afterYear.split(/\.\s+/)
    if (!title && parts[0]) title = parts[0].trim()
    if (!venue && parts[1]) venue = parts[1].split(/[,，]/)[0].trim()
  }

  return { authors, title, venue: cleanVenueName(venue), doi }
}

function getFirstItem(payload) {
  return payload && Array.isArray(payload.items) && payload.items[0] ? payload.items[0] : null
}

function getPayloadCsl(payload) {
  const first = getFirstItem(payload)
  return payload.csl || (first && first.csl) || null
}

function getPayloadVenue(payload) {
  const journalName = typeof payload.journal === 'string' ? payload.journal : ''
  const csl = getPayloadCsl(payload) || {}
  return cleanVenueName(
    payload.venue ||
    journalName ||
    payload.journalTitle ||
    payload.publicationTitle ||
    payload.containerTitle ||
    payload['container-title'] ||
    firstText(csl['container-title']) ||
    csl['container-title-short'] ||
    (payload.meta && (payload.meta.venue || payload.meta.containerTitle || payload.meta['container-title']))
  )
}

function getPayloadMeta(payload) {
  const candidates = [
    payload.venueMeta,
    payload.journalMeta,
    payload.journal,
    payload.meta && payload.meta.journal
  ]
  for (let i = 0; i < candidates.length; i += 1) {
    const item = candidates[i]
    if (item && typeof item === 'object' && !Array.isArray(item)) return item
  }
  return null
}

function isConference(c) {
  return CONFERENCE_RE.test(`${c.type || ''} ${c.venue || ''} ${c.venueName || ''}`)
}

function cleanPaperType(value) {
  const raw = firstText(value).trim()
  if (!raw || INPUT_TYPES[raw.toLowerCase()]) return ''
  if (/paper-conference|conference/i.test(raw)) return '会议论文'
  if (/article-journal|journal|article/i.test(raw)) return '期刊论文'
  return raw
}

function buildJournalIndex(list) {
  const index = {}
  ;(list || []).forEach((item) => {
    if (item.kind !== 'journal') return
    const p = item.payload || {}
    const raw = journalMetaSource(p)
    const names = [raw.title, item.title, raw.abbr, raw.alt_title]
    names.forEach((name) => {
      const key = normalizeKey(name)
      if (key) index[key] = raw
    })
    ;[raw.issn, raw.eissn, p.issn, p.eissn].forEach((issn) => {
      const key = normIssn(issn)
      if (key) index[key] = raw
    })
    if (raw._id) index[raw._id] = raw
  })
  return index
}

function findLocalJournal(c, index) {
  const keys = [
    c.issn,
    c.eissn,
    c.venue,
    c.venueName,
    c.journalTitle
  ].map((x) => normIssn(x) || normalizeKey(x)).filter(Boolean)
  for (let i = 0; i < keys.length; i += 1) {
    if (index[keys[i]]) return index[keys[i]]
  }
  return null
}

function buildVenueView(meta, c) {
  const conference = isConference(c) || (meta && meta.source === 'conference')
  const shownSubjects = displaySubjects(meta)
  const eiKeys = eiSubjectKeys(meta)
  const subject = firstText(meta && meta.subject).trim()
  const safeSubject = subject && !eiKeys[subject.toLowerCase()] ? subject : ''
  const type = conference ? '会议论文' : ((meta && (meta.type || meta.category)) || '期刊')
  const issn = normIssn(meta && (meta.issn || meta.ISSN))
  const eissn = normIssn(meta && (meta.eissn || meta.eISSN))
  const key = issn || eissn || firstText(meta && meta._id)
  const jcr = firstText(meta && (meta.jcr_quartile || meta.jcr || meta.quartile))
  const ifText = conference ? '-' : formatIf(meta && (meta.if_value || meta.impact_factor || meta.ifText))

  return {
    raw: meta || null,
    key,
    name: cleanJournalTitle(cleanVenueName((meta && (meta.title || meta.name || meta.venue)) || c.venueName || c.venue)),
    abbr: firstText(meta && meta.abbr).toUpperCase(),
    kindLabel: conference ? '会议' : '期刊',
    type,
    issn,
    eissn,
    ifText,
    ifYear: firstText(meta && meta.if_year),
    jcr: conference ? '-' : (jcr || '-'),
    subject: firstText(shownSubjects[0] || safeSubject || c.field),
    linked: !!(key || (meta && meta.source === 'favorite') || (meta && meta.source === 'library'))
  }
}

function buildMetricTags(c) {
  const j = c.journal || buildVenueView({}, c)
  const paperType = isConference(c) ? '会议论文' : (cleanPaperType(c.type) || '期刊论文')
  const tags = [{ text: paperType, tone: isConference(c) ? 'blue' : 'green' }]
  if (c.field) tags.push({ text: c.field, tone: 'plain' })
  tags.push({ text: `IF ${j.ifText || '-'}`, tone: j.ifText && j.ifText !== '-' ? 'orange' : 'muted' })
  tags.push({ text: `JCR ${j.jcr || '-'}`, tone: j.jcr && j.jcr !== '-' ? 'blue' : 'muted' })
  return tags
}

function decorateJournal(item) {
  const p = item.payload || {}
  const meta = journalMetaSource(p)
  const subj = Array.isArray(meta.subjects) ? meta.subjects[0] : ''
  return {
    name: cleanJournalTitle(item.title || meta.title || p.title || ''),
    key: p.issn || p.eissn || p._id || p.id || meta.issn || meta.eissn || meta._id || meta.id || meta.title || '',
    abbr: (meta.abbr || '').toUpperCase(),
    type: meta.type || meta.category || subj || '',
    index: meta.index || meta.index_db || '',
    subjects: displaySubjects(meta),
    subjectTags: buildSubjectTags(meta),
    oa: !!meta.oa,
    issn: meta.issn || p.issn || '',
    eissn: meta.eissn || p.eissn || '',
    ifText: formatIf(meta.if_value),
    quartile: meta.jcr_quartile || '',
    metricTags: buildJournalMetricTags(meta)
  }
}

function buildConferenceMetricTags(meta) {
  const tags = []
  if (meta && meta.ccf_rank) {
    tags.push({ text: `CCF ${String(meta.ccf_rank).toUpperCase()}`, tone: 'ccf-rank' })
  }
  // 合并版记录用 ei_indexed 标记；catalog_type 是合并前旧收藏/历史 payload 的字段
  if (meta && (meta.ei_indexed || meta.catalog_type === 'ei_series' || meta.catalog_type === 'ei_proceeding')) {
    tags.push({ text: 'EI', tone: 'gray' })
  }
  return tags
}

function conferenceIsbn(meta) {
  return String((meta && meta.isbn13) || '').trim() || '-'
}

function decorateConference(item) {
  const p = item.payload || {}
  const meta = conferenceMetaSource(p)
  const isCcf = !!(meta.in_ccf || meta.catalog_type === 'ccf' || meta.ccf_rank)
  const subject = meta.ccf_category || (Array.isArray(meta.subjects) ? meta.subjects[0] : '')
  const leftLabel = 'ISBN'
  const leftValue = conferenceIsbn(meta)
  return {
    name: meta.title || item.title || '',
    key: p.id || p._id || meta._id || meta.id || meta.title || '',
    abbr: (meta.abbr || '').toUpperCase(),
    catalogLabel: meta.catalog_label || '会议目录',
    // EI 来源中的 subjects 不作为会议卡片分类；只有 CCF 展示官方目录分类。
    subjectTags: isCcf ? uniqueTexts([subject]).map((text) => ({ text, tone: 'subject-jcr' })) : [],
    metaLeftLabel: leftLabel,
    metaLeftValue: leftValue,
    metricTags: buildConferenceMetricTags(meta)
  }
}

function decorateCitation(item) {
  const p = item.payload || {}
  const first = getFirstItem(p) || {}
  const csl = getPayloadCsl(p) || {}
  const text = extractCitationText(p, item) || extractCitationText((first.results || [])[0] || {}, item)
  const extracted = extractFromRenderedCitation(text)
  const title = p.title || first.title || firstText(csl.title) || (p.meta && p.meta.title) || (!STYLE_TITLE_RE.test(item.title || '') ? item.title : '') || extracted.title || item.title || ''
  const venue = getPayloadVenue(p) || extracted.venue
  const c = {
    title,
    authors: joinAuthors(p.authors || csl.author || (p.meta && p.meta.author)) || extracted.authors,
    type: cleanPaperType(p.genre || csl.type || p.type),
    field: p.field || '',
    venue,
    venueName: cleanVenueName(venue),
    journalTitle: firstText(p.journalTitle || (typeof p.journal === 'string' ? p.journal : '') || p.publicationTitle || csl['container-title']),
    issn: p.issn || p.ISSN || firstText(csl.ISSN) || '',
    eissn: p.eissn || p.eISSN || '',
    doi: p.doi || p.DOI || first.doi || csl.DOI || (p.meta && p.meta.doi) || extracted.doi || '',
    sourceText: text,
    rawVenueMeta: getPayloadMeta(p)
  }
  if (!c.type) c.type = isConference(c) ? '会议论文' : '期刊论文'
  c.isPaper = !!(c.authors || c.type || c.field || c.venue || c.doi || extracted.title)
  return c
}

function decorateRecords(list, options = {}) {
  const formatTime = options.formatTime || (() => '')
  const shortDate = options.shortDate || (() => '')
  const citeType = options.citeType || (() => '')
  return (list || []).map((item) => {
    const isCite = item.kind === 'citation'
    const isConferenceRecord = item.kind === 'conference'
    const sub = isCite ? citeType(item) : ''
    const out = {
      ...item,
      kindLabel: isCite ? '文献' : (isConferenceRecord ? '会议' : '期刊'),
      mainText: item.title,
      tagLabel: isCite
        ? '文献工具' + (sub ? ' · ' + sub : '')
        : `信息查询 · ${isConferenceRecord ? '会议' : '期刊'}`,
      actionLabel: isCite ? '查看结果' : '查看详情',
      timeText: formatTime(item.created_at),
      favDate: shortDate(item.created_at)
    }
    if (isCite) out.c = decorateCitation(item)
    else if (item.kind === 'journal') out.j = decorateJournal(item)
    else if (isConferenceRecord) out.conf = decorateConference(item)
    return out
  })
}

function applyJournalMeta(item, meta) {
  const p = meta || item.payload || {}
  const src = journalMetaSource(p)
  return {
    ...item,
    payload: p,
    j: {
      name: cleanJournalTitle(src.title || p.title || item.title || ''),
      key: p.issn || p.eissn || p._id || p.id || src.issn || src.eissn || src._id || src.id || src.title || '',
      abbr: (src.abbr || '').toUpperCase(),
      type: src.type || src.category || (Array.isArray(src.subjects) ? src.subjects[0] : '') || '',
      index: src.index || src.index_db || '',
      subjects: displaySubjects(src),
      subjectTags: buildSubjectTags(src),
      oa: !!src.oa,
      issn: src.issn || p.issn || '',
      eissn: src.eissn || p.eissn || '',
      ifText: formatIf(src.if_value),
      quartile: src.jcr_quartile || '',
      metricTags: buildJournalMetricTags(src)
    }
  }
}

async function lookupJournal(keyword) {
  const issn = normIssn(keyword)
  const raw = String(keyword || '').trim()
  try {
    if (issn) {
      const item = await call('journalQuery', { action: 'get', issn })
      return item ? { ...item, source: 'library' } : null
    }
    if (/^domestic-/i.test(raw)) {
      const item = await call('journalQuery', { action: 'get', id: raw })
      return item ? { ...item, source: 'library' } : null
    }
    const res = await call('journalQuery', { action: 'search', keyword, pageSize: 1 })
    const item = res && res.list && res.list[0]
    return item ? { ...item, source: 'library' } : null
  } catch (e) {
    return null
  }
}

function journalQueryForItem(item) {
  if (item.kind !== 'journal') return ''
  const p = item.payload || {}
  const src = journalMetaSource(p)
  return normIssn(p.issn) || normIssn(p.eissn) || normIssn(src.issn) || normIssn(src.eissn) ||
    p._id || p.id || src._id || src.id || src.title || p.title || item.title || ''
}

function citationQueryForItem(c) {
  if (!c || isConference(c)) return ''
  return normIssn(c.issn || c.eissn) || c.venueName || c.venue || c.journalTitle || ''
}

async function enrichRecordJournals(list) {
  const journalIndex = buildJournalIndex(list)
  const prepared = []
  const queries = {}

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (item.kind === 'journal') {
      const query = journalQueryForItem(item)
      const queryKey = query ? (normIssn(query) || normalizeKey(query)) : ''
      if (queryKey) queries[queryKey] = query
      prepared.push({ item, queryKey, recordKind: 'journal' })
      continue
    }

    if (item.kind !== 'citation' || !item.c) {
      prepared.push({ item })
      continue
    }

    const c = { ...item.c }
    const localMeta = c.rawVenueMeta || findLocalJournal(c, journalIndex)
    const query = citationQueryForItem(c)
    const queryKey = query ? (normIssn(query) || normalizeKey(query)) : ''
    if (queryKey) queries[queryKey] = query
    prepared.push({ item, c, localMeta, queryKey, recordKind: 'citation' })
  }

  const queryResults = {}
  await Promise.all(Object.keys(queries).map(async (key) => {
    queryResults[key] = await lookupJournal(queries[key])
  }))

  return prepared.map(({ item, c, localMeta, queryKey, recordKind }) => {
    const latestMeta = queryKey ? queryResults[queryKey] : null
    if (recordKind === 'journal') return applyJournalMeta(item, latestMeta || item.payload || {})
    if (!c) return item
    const linkedMeta = latestMeta || localMeta
    c.journal = buildVenueView(linkedMeta || {}, c)
    c.tags = buildMetricTags(c)
    return { ...item, c }
  })
}

module.exports = {
  decorateRecords,
  enrichRecordJournals,
  normIssn,
  journalMetaSource,
  conferenceMetaSource
}
