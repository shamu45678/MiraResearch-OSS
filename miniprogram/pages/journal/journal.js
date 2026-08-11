const { call } = require('../../utils/cloud.js')
const { toast } = require('../../utils/util.js')
const { buildPagination } = require('../../utils/pagination.js')
const { cleanJournalTitle } = require('../../utils/journalTitle.js')

const PAGE_SIZE = 10
// 与云函数 MAX_RESULTS 一致：服务端排序后最多返回 200 条，正常一次调用即可拉全
const FETCH_SIZE = 200
const QUARTILES = ['Q1', 'Q2', 'Q3', 'Q4']
const OA_OPTIONS = [{ key: 'oa', label: '开放获取' }, { key: 'noa', label: '非开放获取' }]
const RECORD_TYPES = [
  { id: 'all', label: '全部' },
  { id: 'journal', label: '期刊' },
  { id: 'conference', label: '会议' }
]
const DOMESTIC_TAGS = {
  pku_core: { text: '北核', tone: 'purple-light' },
  cssci: { text: 'CSSCI', tone: 'purple' },
  cscd: { text: 'CSCD', tone: 'purple-deep' },
  cstpcd: { text: '科技核心', tone: 'purple-deeper' },
  ami: { text: 'AMI', tone: 'purple-deepest' }
}

function normText(input) {
  return String(input || '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function compactText(input) {
  return normText(input).replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
}

function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  if (!/^\d{7}[\dX]$/.test(raw)) return ''
  return raw.slice(0, 4) + '-' + raw.slice(4)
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

function relevance(journal, keyword) {
  const queryText = normText(keyword)
  const queryCompact = compactText(keyword)
  const issn = normIssn(keyword)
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

  return best
}

function rankJournals(list, keyword) {
  return (list || [])
    .map((journal, index) => {
      const r = relevance(journal, keyword)
      return { journal, index, score: r.score, distance: r.distance }
    })
    .sort((a, b) => (
      b.score - a.score ||
      a.distance - b.distance ||
      Number(b.journal.if_value || 0) - Number(a.journal.if_value || 0) ||
      String(a.journal.title || '').localeCompare(String(b.journal.title || '')) ||
      a.index - b.index
    ))
    .map((item) => item.journal)
}

function firstText(value) {
  if (Array.isArray(value)) return value[0] ? String(value[0]) : ''
  return value === null || value === undefined ? '' : String(value)
}

// 北大核心目录源数据的分类名带提取残留空格（如「自然资源与环境 科学」），中文字符间的空白一律去掉
function cleanCjkSpaces(text) {
  return String(text || '').replace(/([一-鿿、，。；：·])\s+(?=[一-鿿、，。；：·])/g, '$1')
}

function formatIf(value) {
  return (value === null || value === undefined || value === '') ? '-' : String(value)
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

function eiSubjectKeys(journal) {
  const subjects = []
  if (Array.isArray(journal && journal.ei_subjects)) subjects.push(...journal.ei_subjects)
  if (journal && journal.ei_compendex && Array.isArray(journal.ei_compendex.subjects)) {
    subjects.push(...journal.ei_compendex.subjects)
  }
  const keys = {}
  subjects.forEach((item) => {
    const key = firstText(item).trim().toLowerCase()
    if (key) keys[key] = true
  })
  return keys
}

function displaySubjects(journal) {
  const category = cleanCjkSpaces(firstText(journal && journal.jcr_category).trim())
  const eiKeys = eiSubjectKeys(journal)
  if (category && !eiKeys[category.toLowerCase()]) return [category]
  const subjects = Array.isArray(journal && journal.subjects) ? journal.subjects : []
  return uniqueTexts(subjects)
    .filter((item) => !eiKeys[item.toLowerCase()])
    .slice(0, 2)
}

function versionYear(item) {
  const m = String((item && item.version) || '').match(/\d{4}/)
  return m ? Number(m[0]) : 0
}

function domesticClassValue(journal, code) {
  const classifications = journal && journal.domestic_classifications
  const direct = classifications && classifications[code]
  const directValues = direct && Array.isArray(direct.categories) ? uniqueTexts(direct.categories) : []
  if (directValues.length) return directValues[0]

  const indexes = Array.isArray(journal && journal.domestic_indexes) ? journal.domestic_indexes : []
  const entries = indexes.filter((item) => item && item.code === code)
  if (!entries.length) return ''
  entries.sort((a, b) => versionYear(b) - versionYear(a))
  const item = entries[0]
  if (code === 'pku_core') return cleanCjkSpaces(firstText(item.category).trim())
  if (code === 'cssci') return cleanCjkSpaces(firstText(item.subject || item.category).trim())
  return cleanCjkSpaces(firstText(item.category || item.subject || item.library).trim())
}

function buildSubjectTags(journal) {
  const tags = []
  const seen = {}
  const eiKeys = eiSubjectKeys(journal)
  const add = (text, tone) => {
    const value = cleanCjkSpaces(firstText(text).trim())
    const key = value.toLowerCase()
    if (!value || seen[key]) return
    seen[key] = true
    tags.push({ text: value, tone })
  }
  const category = cleanCjkSpaces(firstText(journal && journal.jcr_category).trim())
  if (category && !eiKeys[category.toLowerCase()]) add(category, 'subject-jcr')
  add(domesticClassValue(journal, 'pku_core'), 'subject-pku')
  add(domesticClassValue(journal, 'cssci'), 'subject-cssci')
  return tags
}

function isEiJournal(journal) {
  const raw = `${firstText(journal && journal.index_db)} ${firstText(journal && journal.index)}`
  return !!(journal && (journal.ei || journal.ei_compendex || /\bEI\b/i.test(raw)))
}

function buildDomesticTags(journal) {
  const seen = {}
  return (Array.isArray(journal && journal.domestic_indexes) ? journal.domestic_indexes : [])
    .map((item) => DOMESTIC_TAGS[item && item.code])
    .filter(Boolean)
    .filter((tag) => {
      if (seen[tag.text]) return false
      seen[tag.text] = true
      return true
    })
}

function buildMetricTags(journal) {
  const ifText = formatIf(journal && journal.if_value)
  const quartile = firstText(journal && (journal.jcr_quartile || journal.quartile))
  const tags = []
  if (ifText !== '-') tags.push({ text: `IF ${ifText}`, tone: 'orange' })
  if (quartile) tags.push({ text: `JCR ${quartile}`, tone: 'blue' })
  tags.push(...buildDomesticTags(journal))
  if (isEiJournal(journal)) tags.push({ text: 'EI', tone: 'gray' })
  return tags
}

// 合并版会议记录用 in_ccf / ei_indexed 标记目录归属；catalog_type 是合并前旧数据（收藏/历史 payload）的字段
function conferenceInCcf(item) {
  return !!(item && (item.in_ccf || item.catalog_type === 'ccf' || item.ccf_rank))
}

function conferenceInEi(item) {
  return !!(item && (item.ei_indexed || item.catalog_type === 'ei_series' || item.catalog_type === 'ei_proceeding'))
}

function buildConferenceTags(item) {
  const tags = []
  if (item && item.ccf_rank) tags.push({ text: `CCF ${item.ccf_rank}`, tone: 'ccf-rank' })
  if (conferenceInEi(item)) tags.push({ text: 'EI', tone: 'gray' })
  return tags
}

function conferenceIsbn(item) {
  return String((item && item.isbn13) || '').trim() || '-'
}

function conferenceMeta(item) {
  return {
    leftLabel: 'ISBN', leftValue: conferenceIsbn(item)
  }
}

function journalKey(journal) {
  return (journal && (journal.issn || journal.eissn || journal._id || journal.id || journal.title)) || ''
}

Page({
  data: {
    keyword: '',
    recordTypes: RECORD_TYPES,
    recordType: 'all',
    list: [],
    pagedList: [],
    pageInfo: buildPagination([], 1, PAGE_SIZE).info,
    total: 0,
    loading: false,
    searched: false,
    hasResult: false,
    page: 1,
    hasMore: false,
    sortMode: '',
    // 多选筛选
    subjects: [],          // 全库学科清单
    quartileOptions: QUARTILES,
    oaOptions: OA_OPTIONS,
    subjectSel: {},        // 已选学科 map（空 = 不限）
    quartileSel: {},       // 已选分区 map（空 = 不限）
    oaSel: {},             // 已选 OA map：'oa' / 'noa'（空或全选 = 不限）
    openPanel: '',         // 当前展开的面板：'' | 'subject' | 'quartile' | 'oa'
    subjectLabel: '学科领域',
    quartileLabel: '期刊分区',
    oaLabel: '开放获取',
    subjectAll: false,
    quartileAll: false,
    oaAll: false
  },

  onLoad(options) {
    // 默认不展示任何期刊；仅拉取学科清单供「学科领域」下拉使用
    this.loadSubjects()
    const kw = options && (options.kw || options.issn)
    if (kw) {
      this.setData({ keyword: decodeURIComponent(kw) }, () => this.search())
    }
  },

  // 「学科领域」的全部可选项：从全库动态拉取
  async loadSubjects() {
    try {
      const res = await call('journalQuery', { action: 'subjects' })
      this.setData({ subjects: uniqueTexts((res && res.subjects) || []) })
    } catch (e) {
      this.setData({ subjects: [] })
    }
  },

  onKeyword(e) {
    this.setData({ keyword: e.detail.value })
  },

  onRecordTypeChange(e) {
    const recordType = e.currentTarget.dataset.id
    if (!RECORD_TYPES.some((item) => item.id === recordType) || recordType === this.data.recordType) return
    this.setData({ recordType, openPanel: '' }, () => {
      if (this.data.keyword.trim()) this.search()
    })
  },

  goHistory() {
    wx.navigateTo({ url: '/pages/history/history?tab=journal' })
  },

  _decorate(list) {
    return (list || []).map((j) => {
      if (j.record_type === 'conference') {
        const meta = conferenceMeta(j)
        return {
          ...j,
          isConference: true,
          subjectsAll: Array.isArray(j.subjects) ? j.subjects : [],
          // EI 的 subjects 来自 Compendex 来源字段，不作为卡片分类展示；仅 CCF 显示其官方目录类别。
          subjectTags: conferenceInCcf(j)
            ? uniqueTexts([j.ccf_category || (j.subjects || [])[0]]).map((text) => ({ text, tone: 'subject-jcr' }))
            : [],
          journalKey: journalKey(j),
          metricTags: buildConferenceTags(j),
          metaLeftLabel: meta.leftLabel,
          metaLeftValue: meta.leftValue
        }
      }
      return {
        ...j,
        isConference: false,
        title: cleanJournalTitle(j.title),
        abbrUp: (j.abbr || '').toUpperCase(),
        subjectsAll: Array.isArray(j.subjects) ? j.subjects : [],
        subjects: displaySubjects(j),
        subjectTags: buildSubjectTags(j),
        ifText: formatIf(j.if_value),
        quartile: j.jcr_quartile || '-',
        journalKey: journalKey(j),
        metricTags: buildMetricTags(j)
      }
    })
  },

  async fetchAllJournals(keyword) {
    const recordType = this.data.recordType
    const first = await call('journalQuery', { action: 'search', keyword, recordType, page: 1, pageSize: FETCH_SIZE })
    const all = this._decorate(first.list || [])
    const total = Number(first.total) || all.length
    let page = 2
    while (all.length < total) {
      const res = await call('journalQuery', { action: 'search', keyword, recordType, page, pageSize: FETCH_SIZE })
      const list = (res && res.list) || []
      if (!list.length) break
      all.push(...this._decorate(list))
      page += 1
    }
    return { list: all, total }
  },

  // 每页 10 条；一次拉取服务端排序后的前 200 条（云函数 MAX_RESULTS），在前端分页/筛选
  async search() {
    const keyword = this.data.keyword.trim()
    if (!keyword) return toast('请输入期刊或会议名称、ISSN、ISBN 或缩写')
    this._keyword = keyword
    this.setData({ loading: true, searched: true, page: 1 })
    try {
      const res = await this.fetchAllJournals(keyword)
      this._setResult(res.list, res.total)
    } catch (e) {
      this._setResult([], 0)
      toast(e.message || '期刊与会议目录暂不可用')
    } finally {
      this.setData({ loading: false })
    }
  },

  onReachBottom() {},

  _setResult(list, total) {
    this._full = list || []
    const fetched = this._full.length
    const t = Number(total) || fetched
    const patch = {
      page: 1,
      hasMore: false,
      hasResult: fetched > 0,
      total: t,
      subjectSel: {},
      quartileSel: {},
      oaSel: {},
      sortMode: '',
      openPanel: ''
    }
    this.setData(patch, () => {
      this._syncLabels()
      this.applyFilter()
    })
  },

  // 点击筛选 chip：展开 / 收起对应的多选面板
  onTogglePanel(e) {
    const p = e.currentTarget.dataset.p
    this.setData({ openPanel: this.data.openPanel === p ? '' : p })
  },

  // 多选项勾选切换（学科 / 分区 / OA 共用）
  onPickOption(e) {
    const { group, v } = e.currentTarget.dataset
    const map = { subject: 'subjectSel', quartile: 'quartileSel', oa: 'oaSel' }
    const field = map[group]
    if (!field) return
    const cur = Object.assign({}, this.data[field])
    if (cur[v]) delete cur[v]
    else cur[v] = true
    this.setData({ [field]: cur }, () => {
      this._syncLabels()
      this.applyFilter()
    })
  },

  // 单组「全选 / 全不选」：已全选则清空该组，否则勾满该组（两者都等于不限）
  onGroupSelectAll(e) {
    const group = e.currentTarget.dataset.group
    const conf = {
      subject: { field: 'subjectSel', keys: this.data.subjects },
      quartile: { field: 'quartileSel', keys: QUARTILES },
      oa: { field: 'oaSel', keys: OA_OPTIONS.map((o) => o.key) }
    }[group]
    if (!conf) return
    const keys = conf.keys || []
    const allOn = keys.length > 0 && keys.every((k) => this.data[conf.field][k])
    const map = allOn ? {} : keys.reduce((m, k) => { m[k] = true; return m }, {})
    this.setData({ [conf.field]: map }, () => {
      this._syncLabels()
      this.applyFilter()
    })
  },

  // 同步 chip 文案与各组「全选」状态（全选/全不选都视为不限，chip 显示基础名、不高亮）
  _syncLabels() {
    const { subjectSel, quartileSel, oaSel, subjects } = this.data
    const subjN = Object.keys(subjectSel).length
    const quarKeys = Object.keys(quartileSel)
    const oaKeys = Object.keys(oaSel)
    const subjectAll = subjects.length > 0 && subjN === subjects.length
    const quartileAll = quarKeys.length === QUARTILES.length
    const oaAll = oaKeys.length === OA_OPTIONS.length
    const oaLabel = oaKeys.length === 1
      ? (OA_OPTIONS.find((o) => o.key === oaKeys[0]) || {}).label
      : '开放获取'
    this.setData({
      subjectLabel: (subjN && !subjectAll) ? `学科领域(${subjN})` : '学科领域',
      quartileLabel: (quarKeys.length && !quartileAll) ? QUARTILES.filter((q) => quartileSel[q]).join('/') : '期刊分区',
      oaLabel,
      subjectAll,
      quartileAll,
      oaAll
    })
  },

  // 结果区右上角的「排序」按钮：按影响因子升序 / 降序
  onSort() {
    const items = ['影响因子降序', '影响因子升序']
    wx.showActionSheet({
      itemList: items,
      success: (res) => {
        this.setData({ sortMode: res.tapIndex === 1 ? 'if-asc' : 'if-desc' })
        this.applyFilter()
      }
    })
  },

  // 在完整结果集上应用当前多选筛选/排序，更新展示列表
  // 各组「全选」与「全不选」都视为不限，仅「部分选中」才真正过滤
  applyFilter() {
    const { subjectSel, quartileSel, oaSel, sortMode, subjects } = this.data
    let list = (this._full || []).slice()
    if (this.data.recordType !== 'journal') {
      this.setData({ list, total: list.length }, () => this.setPage(1))
      return
    }
    const subjKeys = Object.keys(subjectSel)
    if (subjKeys.length && !(subjects.length && subjKeys.length === subjects.length)) {
      // 学科名存在大小写变体（JCR 全大写 / Scopus 首字母大写），下拉清单只保留一种拼写，匹配须忽略大小写
      const sel = {}
      subjKeys.forEach((k) => { sel[String(k).toLowerCase()] = true })
      list = list.filter((j) => (j.subjectsAll || j.subjects || []).some((s) => sel[String(s).toLowerCase()]))
    }
    const quarKeys = Object.keys(quartileSel)
    if (quarKeys.length && quarKeys.length !== QUARTILES.length) {
      list = list.filter((j) => quartileSel[j.quartile])
    }
    // OA 多选：只选其一才生效；同时选「开放获取/非开放获取」或都不选 = 不限
    const oaKeys = Object.keys(oaSel)
    if (oaKeys.length === 1) {
      list = oaKeys[0] === 'oa' ? list.filter((j) => !!j.oa) : list.filter((j) => !j.oa)
    }
    if (sortMode) {
      const dir = sortMode === 'if-asc' ? 1 : -1
      list = list.sort((a, b) => dir * (Number(a.if_value || 0) - Number(b.if_value || 0)))
    }
    this.setData({ list, total: list.length }, () => this.setPage(1))
  },

  setPage(page) {
    const result = buildPagination(this.data.list, page, PAGE_SIZE)
    this.setData({
      pagedList: result.items,
      pageInfo: result.info,
      page: result.info.currentPage
    })
  },

  onPageInput(e) {
    this.setData({ 'pageInfo.pageInput': e.detail.value })
  },

  jumpPage() {
    this.setPage(this.data.pageInfo.pageInput)
  },

  prevPage() {
    if (!this.data.pageInfo.hasPrev) return
    this.setPage(this.data.pageInfo.currentPage - 1)
  },

  nextPage() {
    if (!this.data.pageInfo.hasNext) return
    this.setPage(this.data.pageInfo.currentPage + 1)
  },

  goDetail(e) {
    const j = e.currentTarget.dataset.item
    const key = journalKey(j)
    if (!j || !key) return
    if (j.isConference || j.record_type === 'conference') {
      getApp().globalData = getApp().globalData || {}
      getApp().globalData.conferenceDetail = j
      this._recordConferenceClick(j)
      wx.navigateTo({ url: `/pages/conferenceDetail/conferenceDetail?id=${encodeURIComponent(key)}` })
      return
    }
    getApp().globalData = getApp().globalData || {}
    getApp().globalData.journalDetail = j
    this._recordClick(j)
    const param = normIssn(key) ? 'issn' : 'id'
    wx.navigateTo({ url: `/pages/journalDetail/journalDetail?${param}=${encodeURIComponent(key)}` })
  },

  // 历史仅记录「点击过的期刊」；与上一条相同（同 issn）时云端只更新那条
  _recordClick(j) {
    const key = journalKey(j)
    const shownSubjects = displaySubjects(j)
    call('userData', {
      action: 'addHistory',
      kind: 'journal',
      key,
      title: j.title || j.issn,
      summary: (j.domestic_index_labels && j.domestic_index_labels.join('/')) || shownSubjects[0] || '期刊',
      payload: { issn: j.issn, id: j._id, journal: j }
    }).catch(() => {})
  },

  _recordConferenceClick(conference) {
    const key = journalKey(conference)
    if (!key) return
    call('userData', {
      action: 'addHistory',
      kind: 'conference',
      key,
      title: conference.title || key,
      summary: conference.catalog_label || '会议目录',
      payload: { id: conference._id || key, conference }
    }).catch(() => {})
  },

  onShareAppMessage() {
    const kw = (this.data.keyword || '').trim()
    return {
      title: 'MiraResearch · 信息查询',
      path: '/pages/journal/journal' + (kw ? `?kw=${encodeURIComponent(kw)}` : '')
    }
  }
})
