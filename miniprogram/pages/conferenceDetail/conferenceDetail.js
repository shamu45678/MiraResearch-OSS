const { call } = require('../../utils/cloud.js')
const { toast } = require('../../utils/util.js')
const { asset } = require('../../config/assets.js')

const CONFERENCE_COVER_FALLBACK = asset('journalCoverFallback')

function textOrDash(value) {
  if (value === null || value === undefined) return '-'
  const text = String(value).trim()
  return text || '-'
}

function conferenceKey(item) {
  return (item && (item._id || item.id || item.title)) || ''
}

function indexedYearsText(value) {
  return Array.isArray(value) && value.length ? value.join('、') : '-'
}

function firstField(item, fields) {
  for (const field of fields) {
    const value = textOrDash(item && item[field])
    if (value !== '-') return value
  }
  return '-'
}

// 合并版记录用 in_ccf / ei_indexed 标记目录归属，且可同时为真；
// catalog_type 是合并前旧数据（收藏缓存 payload）的字段，兼容保留。
function catalogMeta(item) {
  const isCcf = !!(item.in_ccf || item.catalog_type === 'ccf' || (item.ccf_rank && item.ccf_rank !== '-'))
  const isEi = !!(item.ei_indexed || item.catalog_type === 'ei_series' || item.catalog_type === 'ei_proceeding')
  const edition = isCcf
    ? textOrDash(item.ccf_edition)
    : (item.catalog_type === 'ei_proceeding' ? 'Compendex Source List' : 'Compendex 近年来源记录')
  return { edition, isCcf, isEi }
}

// 会议举办详情表：优先用 recent_events（Crossref 近4届举办信息，EI 兜底）；
// 旧收藏 payload 没有该字段时按 instances 聚合出年份/届数（同年多卷合并取有值字段）。
function buildEventRows(item) {
  let events = Array.isArray(item.recent_events) ? item.recent_events : []
  if (!events.length) {
    const byYear = new Map()
    for (const instance of (Array.isArray(item.instances) ? item.instances : [])) {
      const year = Number(instance.year)
      if (!year) continue
      const entry = byYear.get(year) || { year, edition: null, online: false, location: '' }
      if (!entry.edition && instance.edition) entry.edition = instance.edition
      if (instance.online) entry.online = true
      if (!entry.location && instance.location) entry.location = instance.location
      byYear.set(year, entry)
    }
    events = [...byYear.values()].sort((a, b) => b.year - a.year).slice(0, 4)
  }
  return events.map((event) => ({
    year: String(event.year),
    edition: event.edition ? `第${event.edition}届` : '-',
    form: event.online ? '线上' : '线下',
    location: event.online ? '-' : (event.location || '-')
  }))
}

Page({
  data: {
    c: null,
    coverImage: CONFERENCE_COVER_FALLBACK,
    faved: false,
    loadError: ''
  },

  async onLoad(options) {
    const id = options && options.id ? decodeURIComponent(options.id) : ''
    const cached = getApp().globalData && getApp().globalData.conferenceDetail
    let raw = cached && id && conferenceKey(cached) === id ? cached : null

    if (!raw && id) {
      try {
        raw = await call('journalQuery', { action: 'get', recordType: 'conference', id })
      } catch (e) {
        raw = null
      }
    }

    if (!raw) {
      const message = id ? '未查询到该会议目录记录' : '缺少会议标识'
      this.setData({ c: null, coverImage: CONFERENCE_COVER_FALLBACK, loadError: message })
      toast(message)
      return
    }

    const decorated = this._decorate(raw)
    this.setData({ c: decorated, coverImage: decorated.coverImage, loadError: '' })
    this._refreshFav()
  },

  async _refreshFav() {
    const c = this.data.c
    const key = conferenceKey(c)
    if (!c || !key) return
    try {
      const r = await call('userData', { action: 'isFavorite', kind: 'conference', key })
      this._favId = r && r.id ? r.id : null
      this.setData({ faved: !!(r && r.favorited) })
    } catch (e) {
      // 云端不可用时保持未收藏态。
    }
  },

  _decorate(item) {
    const meta = catalogMeta(item)
    const organizerCandidate = firstField(item, ['organizer_candidate'])
    const explicitOrganizer = firstField(item, ['organizer', 'organizer_name', 'host_unit', 'sponsor'])
    const rawPublisher = firstField(item, ['publisher', 'publisher_name', 'publication'])
    const organizerText = organizerCandidate !== '-'
      ? organizerCandidate
      : (explicitOrganizer !== '-' ? explicitOrganizer : (meta.isCcf ? rawPublisher : '-'))
    // CCF 原始目录只有 publisher 时，将其解释为主办方并避免重复显示；补充包有主办候选时仍展示出版商。
    const publisherText = meta.isCcf && organizerCandidate === '-' && explicitOrganizer === '-' ? '-' : rawPublisher
    return {
      ...item,
      conferenceKey: conferenceKey(item),
      title: textOrDash(item.title),
      abbrUp: textOrDash(item.abbr) === '-' ? '' : String(item.abbr).toUpperCase(),
      catalogEdition: meta.edition,
      isCcf: meta.isCcf,
      isEi: meta.isEi,
      ccfRank: textOrDash(item.ccf_rank),
      ccfCategory: textOrDash(item.ccf_category),
      coverImage: textOrDash(item.cover_url) === '-' ? CONFERENCE_COVER_FALLBACK : item.cover_url,
      organizerText,
      publisherText,
      abbrText: textOrDash(item.abbr),
      countryText: textOrDash(item.country_region),
      languageText: textOrDash(item.language),
      latestYear: textOrDash(item.latest_indexed_year),
      indexedYearsText: indexedYearsText(item.indexed_years),
      indexedRecordCount: (item.instance_count || item.indexed_record_count) ? `${item.instance_count || item.indexed_record_count} 届` : '-',
      eventRows: buildEventRows(item),
      isbnText: textOrDash(item.isbn13)
    }
  },

  async onFav() {
    if (this._favBusy) return
    const c = this.data.c
    const key = conferenceKey(c)
    if (!c || !key) return
    this._favBusy = true
    try {
      if (this.data.faved) {
        if (this._favId) await call('userData', { action: 'removeFavorite', id: this._favId })
        this._favId = null
        this.setData({ faved: false })
      } else {
        const r = await call('userData', {
          action: 'addFavorite',
          kind: 'conference',
          key,
          title: c.title,
          summary: c.catalog_label || '会议目录',
          payload: c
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
    if (this.data.coverImage !== CONFERENCE_COVER_FALLBACK) {
      this.setData({ coverImage: CONFERENCE_COVER_FALLBACK })
    }
  },

  onShareAppMessage() {
    const c = this.data.c || {}
    const id = conferenceKey(c)
    return {
      title: c.title || '会议详情',
      path: id ? `/pages/conferenceDetail/conferenceDetail?id=${encodeURIComponent(id)}` : '/pages/journal/journal'
    }
  }
})
