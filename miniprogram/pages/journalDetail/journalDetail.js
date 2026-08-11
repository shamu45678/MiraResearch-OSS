const { call } = require('../../utils/cloud.js')
const { toast } = require('../../utils/util.js')
const { journalCover } = require('../../config/assets.js')
const { cleanJournalTitle } = require('../../utils/journalTitle.js')

function textOrDash(v) {
  if (v === null || v === undefined) return '-'
  const s = String(v).trim()
  return s || '-'
}

function firstField(source, keys) {
  for (const key of keys) {
    const value = textOrDash(source && source[key])
    if (value !== '-') return value
  }
  return '-'
}

function numberText(v) {
  if (v === null || v === undefined || v === '') return '-'
  const n = Number(v)
  if (!Number.isFinite(n)) return textOrDash(v)
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3)))
}

function uniqueTexts(list) {
  const seen = {}
  return (list || [])
    .map((item) => textOrDash(item))
    .filter((item) => item !== '-')
    .filter((item) => {
      const key = item.toLowerCase()
      if (seen[key]) return false
      seen[key] = true
      return true
    })
}

function hasCjkTitle(journal) {
  return /[\u4e00-\u9fff]/.test(String((journal && journal.title) || ''))
}

function hasJcrCoverage(journal, categoryDetails) {
  if (Array.isArray(categoryDetails) && categoryDetails.length) return true
  if (textOrDash(journal && journal.jcr_category) !== '-') return true
  return /^Q[1-4]$/i.test(textOrDash(journal && journal.jcr_quartile))
}

function eiSubjectKeys(journal) {
  const subjects = []
  if (Array.isArray(journal && journal.ei_subjects)) subjects.push(...journal.ei_subjects)
  if (journal && journal.ei_compendex && Array.isArray(journal.ei_compendex.subjects)) {
    subjects.push(...journal.ei_compendex.subjects)
  }
  const keys = {}
  subjects.forEach((item) => {
    const key = textOrDash(item).toLowerCase()
    if (key !== '-') keys[key] = true
  })
  return keys
}

function displaySubjects(journal) {
  const category = textOrDash(journal && journal.jcr_category)
  const eiKeys = eiSubjectKeys(journal)
  if (category !== '-' && !eiKeys[category.toLowerCase()]) return [category]
  return uniqueTexts(Array.isArray(journal && journal.subjects) ? journal.subjects : [])
    .filter((item) => !eiKeys[item.toLowerCase()])
}

const DOMESTIC_TAGS = {
  pku_core: { text: '北核', tone: 'purple-light' },
  cssci: { text: 'CSSCI', tone: 'purple' },
  cstpcd: { text: '科技核心', tone: 'purple-deeper' },
  ami: { text: 'AMI', tone: 'purple-deepest' }
}

function domesticTags(journal) {
  const source = journal && journal.domestic_indexes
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

// 北大核心目录源数据的分类名带提取残留空格（如「自然资源与环境 科学」），中文字符间的空白一律去掉
function cleanCjkSpaces(text) {
  return String(text || '').replace(/([一-鿿、，。；：·])\s+(?=[一-鿿、，。；：·])/g, '$1')
}

function domesticCategoryDetails(journal) {
  const indexes = Array.isArray(journal && journal.domestic_indexes) ? journal.domestic_indexes : []
  const details = []
  const seen = {}
  const addDetail = (source, name) => {
    const cleanName = cleanCjkSpaces(textOrDash(name))
    const cleanSource = textOrDash(source)
    if (cleanName === '-') return
    const key = cleanSource + ':' + cleanName
    if (seen[key]) return
    seen[key] = true
    details.push({ key, source: cleanSource, name: cleanName })
  }
  // 每个目录只保留最新一版（version 中首个四位年份最大者）的分类
  const versionYear = (item) => {
    const m = String((item && item.version) || '').match(/\d{4}/)
    return m ? Number(m[0]) : 0
  }
  const latestYearByCode = {}
  for (const item of indexes) {
    const code = item && item.code
    if (!code) continue
    const year = versionYear(item)
    if (latestYearByCode[code] === undefined || year > latestYearByCode[code]) latestYearByCode[code] = year
  }
  indexes
    .filter((item) => item && item.code !== 'cscd' && (!item.code || versionYear(item) === latestYearByCode[item.code]))
    .forEach((item) => {
      const meta = DOMESTIC_TAGS[item && item.code] || {}
      const source = meta.text || textOrDash(item && (item.label || item.code))
      addDetail(source, item && (item.category || item.subject))
    })

  const classifications = journal && journal.domestic_classifications
  ;['pku_core', 'cssci'].forEach((code) => {
    const item = classifications && classifications[code]
    const meta = DOMESTIC_TAGS[code] || {}
    const values = item && Array.isArray(item.categories) ? item.categories : []
    values.forEach((name) => addDetail(meta.text || textOrDash(item && item.label), name))
  })

  return details
}

// 中文刊「学科分类详情」把 JCR 与国内目录合并成一张表：JCR 在前（来源标 SCIE/ESCI 等子库版本、右侧带分区），北核/CSSCI 等国内目录在后
function mergeCategoryDetails(jcrDetails, domesticDetails) {
  const rows = []
  const seen = {}
  const push = (source, name, quartile) => {
    const cleanName = textOrDash(name)
    if (cleanName === '-') return
    const cleanSource = textOrDash(source)
    const key = cleanSource + ':' + cleanName
    if (seen[key]) return
    seen[key] = true
    rows.push({ key, source: cleanSource, name: cleanName, quartile: textOrDash(quartile) })
  }
  // JCR 行来源用 category_details 括号内的子库版本（SCIE/SSCI/ESCI/AHCI），与外文刊一致，不再笼统标「JCR」
  ;(jcrDetails || []).forEach((item) => push(item && item.edition, item && item.name, item && item.quartile))
  ;(domesticDetails || []).forEach((item) => push(item && item.source, item && item.name, '-'))
  return rows
}

// 与搜索/卡片页 recordCards.js 的 isDomesticJournal 判定保持一致：凡带国内收录目录/中文期刊标记的都算国内刊
function isDomesticJournal(journal, domesticTags) {
  const category = textOrDash(journal && journal.category)
  const subjects = Array.isArray(journal && journal.subjects) ? journal.subjects : []
  const labels = Array.isArray(journal && journal.domestic_index_labels) ? journal.domestic_index_labels : []
  const indexes = journal && journal.domestic_indexes
  return category === '中文期刊' ||
    subjects.indexOf('中文期刊') !== -1 ||
    labels.length > 0 ||
    (domesticTags && domesticTags.length > 0) ||
    (Array.isArray(indexes) && indexes.length > 0) ||
    (!!indexes && typeof indexes === 'object' && Object.keys(indexes).length > 0) ||
    hasCjkTitle(journal)
}

function journalKey(journal) {
  return (journal && (journal.issn || journal.eissn || journal._id || journal.id || journal.title)) || ''
}

Page({
  data: {
    j: null,
    years: [],
    coverImage: journalCover(),
    faved: false,
    loadError: ''
  },

  async onLoad(options) {
    const issn = options && options.issn ? decodeURIComponent(options.issn) : ''
    const id = options && options.id ? decodeURIComponent(options.id) : (options && options.key ? decodeURIComponent(options.key) : '')
    const key = issn || id
    const cached = getApp().globalData && getApp().globalData.journalDetail
    let raw = cached && key && journalKey(cached) === key ? cached : null

    if (!raw && key) {
      try {
        raw = await call('journalQuery', issn ? { action: 'get', issn } : { action: 'get', id })
      } catch (e) {
        raw = null
      }
      // id 可能是标题兜底（journalKey 最后一级），get 按 _id 精确匹配不到时再按关键词搜一次
      if (!raw && !issn) {
        try {
          const res = await call('journalQuery', { action: 'search', keyword: id, pageSize: 1 })
          raw = (res && res.list && res.list[0]) || null
        } catch (e) {
          raw = null
        }
      }
    }

    if (!raw) {
      const message = key ? '未查询到该期刊' : '缺少期刊标识'
      this.setData({ j: null, years: [], coverImage: journalCover(), loadError: message })
      toast(message)
      return
    }
    this.setData({ j: this._decorate(raw), years: this._years(raw), coverImage: journalCover(raw.issn || raw.eissn || key) })
    this._refreshFav()
  },

  // 进页时回填真实收藏状态：已收藏则星标点亮（蓝），与底部导航选中态语义一致
  async _refreshFav() {
    const j = this.data.j
    const key = journalKey(j)
    if (!j || !key) return
    try {
      const r = await call('userData', { action: 'isFavorite', kind: 'journal', key })
      this._favId = r && r.id ? r.id : null
      this.setData({ faved: !!(r && r.favorited) })
    } catch (e) {
      // 云端不可用时静默：保持未收藏态
    }
  },

  _decorate(j) {
    const subjects = displaySubjects(j)
    const domestic = domesticTags(j)
    const domesticJournal = isDomesticJournal(j, domestic)
    const jcrDetails = this._categoryDetails(j)
    const domesticDetails = domesticCategoryDetails(j)
    const abbrUp = (j.abbr || '').toUpperCase()
    return {
      ...j,
      title: cleanJournalTitle(j.title),
      journalKey: journalKey(j),
      abbrUp,
      showTitleAbbr: hasCjkTitle(j) && hasJcrCoverage(j, jcrDetails) && !!abbrUp,
      subjects: subjects.slice(0, 3),
      primarySubject: subjects[0] || '',
      quartile: j.jcr_quartile || '-',
      categoryLabel: (j.category && j.category !== '中文期刊') ? j.category : '学术期刊',
      domesticTags: domestic,
      isDomesticJournal: domesticJournal,
      indexLabel: j.index_db || '',
      dataSource: j.data_source || '部署者提供的授权数据',
      updated: j.updated || j.update_time || '2024-06-01',
      publisherText: firstField(j, ['publisher']),
      supervisorText: firstField(j, ['supervisor', 'supervising_unit', 'competent_authority']),
      sponsorText: firstField(j, ['sponsor', 'organizer', 'host_unit']),
      categoryDetails: jcrDetails,
      domesticCategoryDetails: domesticDetails,
      categoryDetailsAll: mergeCategoryDetails(jcrDetails, domesticDetails),
      source_note: j.source_note || '指标数据仅供参考，请以官方数据库为准。'
    }
  },

  _years(j) {
    const source = Array.isArray(j.metrics_by_year)
      ? j.metrics_by_year
      : (Array.isArray(j.metricsByYear) ? j.metricsByYear : [])
    const rows = source.map((item) => this._metricRow(item, j)).filter(Boolean)

    if (!rows.length && (j.if_value !== null || j.jcr_quartile || j.jif_5y)) {
      const row = this._metricRow({
        year: j.if_year,
        if_value: j.if_value,
        jcr_quartile: j.jcr_quartile,
        jif_5y: j.jif_5y
      }, j)
      if (row) rows.push(row)
    }

    return rows.sort((a, b) => Number(b.year || 0) - Number(a.year || 0))
  },

  _metricRow(item, journal) {
    if (!item || typeof item !== 'object') return null
    const year = item.year || item.if_year || item.data_year || journal.if_year || ''
    const ifv = numberText(item.if_value !== undefined ? item.if_value : (item.jif || item.ifv))
    const q = textOrDash(item.jcr_quartile || item.quartile)
    if (!year && ifv === '-' && q === '-') return null
    return { year: textOrDash(year), ifv, q }
  },

  _categoryDetails(j) {
    const raw = j.category_details || j.categoryDetails || ''
    if (Array.isArray(raw)) {
      return raw.map((item) => this._categoryItem(item)).filter(Boolean)
    }
    if (!raw || typeof raw !== 'string') return []
    return raw.split(/[;；|｜]/).map((part) => this._categoryItem(part)).filter(Boolean)
  },

  _categoryItem(item) {
    if (!item) return null
    if (typeof item === 'object') {
      const name = textOrDash(item.name || item.category)
      if (name === '-') return null
      return {
        name,
        edition: textOrDash(item.edition),
        quartile: textOrDash(item.jcr_quartile || item.quartile)
      }
    }
    const raw = String(item).trim()
    if (!raw) return null
    const m = raw.match(/^(.+?)(?:\(([^()]*)\))?\s*:\s*(Q[1-4])?\s*([^ ]+\/[^ ]+)?/i)
    if (!m) return { name: raw, edition: '-', quartile: '-' }
    return {
      name: textOrDash(m[1]),
      edition: textOrDash(m[2]),
      quartile: textOrDash(m[3])
    }
  },

  // 点击切换收藏：未收藏→点亮（星变蓝），已收藏→取消（星变灰）。不弹"已收藏"提示，只靠星标颜色反馈
  async onFav() {
    if (this._favBusy) return
    const j = this.data.j
    const key = journalKey(j)
    if (!j || !key) return
    this._favBusy = true
    try {
      if (this.data.faved) {
        if (this._favId) await call('userData', { action: 'removeFavorite', id: this._favId })
        this._favId = null
        this.setData({ faved: false })
      } else {
        const r = await call('userData', {
          action: 'addFavorite',
          kind: 'journal',
          key,
          title: j.title,
          summary: (j.domestic_index_labels && j.domestic_index_labels.length)
            ? j.domestic_index_labels.join(' / ')
            : `IF ${j.if_value == null ? '-' : j.if_value} · ${j.quartile} · ${j.primarySubject || '期刊'}`,
          payload: j
        })
        this._favId = r && r.id ? r.id : null
        this.setData({ faved: true })
      }
    } catch (e) {
      toast(e.message || '操作失败')
    } finally {
      this._favBusy = false
    }
  },

  onCoverError() {
    const fallback = journalCover()
    if (this.data.coverImage !== fallback) {
      this.setData({ coverImage: fallback })
    }
  },

  onShareAppMessage() {
    const j = this.data.j || {}
    const key = journalKey(j)
    const issn = j.issn || j.eissn || ''
    const param = issn ? `issn=${encodeURIComponent(issn)}` : `id=${encodeURIComponent(key)}`
    return {
      title: `${j.title || '期刊详情'} · IF ${j.if_value == null ? '-' : j.if_value} · ${j.quartile || ''}`,
      path: key ? `/pages/journalDetail/journalDetail?${param}` : '/pages/journal/journal'
    }
  }
})
