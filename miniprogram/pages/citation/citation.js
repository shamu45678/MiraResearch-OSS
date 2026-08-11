const { call } = require('../../utils/cloud.js')
const { copy, toast } = require('../../utils/util.js')
const { buildPagination } = require('../../utils/pagination.js')

const PAGE_SIZE = 10

const TYPES = [
  { id: 'auto', label: '自动识别' },
  { id: 'doi', label: 'DOI' },
  { id: 'title', label: '标题' },
  { id: 'bibtex', label: 'BibTeX' },
  { id: 'ris', label: 'RIS' }
]

// 兜底清单 id/name 须与 citationEngine/config.js 的 STYLES 一致，并与 settings 页保持同步，
// 否则「设置-默认引用格式」存的 id 在此命中失败，默认格式不生效。
const FALLBACK_STYLES = [
  { id: 'gb-t-7714-2015-numeric',     name: 'GB/T 7714-2015（顺序编码制）' },
  { id: 'gb-t-7714-2015-author-date', name: 'GB/T 7714-2015（著者-出版年制）' },
  { id: 'apa',                        name: 'APA 7th' },
  { id: 'mla',                        name: 'MLA 9th' },
  { id: 'ieee',                       name: 'IEEE' },
  { id: 'chicago-author-date',        name: 'Chicago（著者-出版年）' },
  { id: 'vancouver',                  name: 'Vancouver（NLM 顺序制）' }
]

function getStyleNames(styles) {
  return (styles || []).map((s) => s.name)
}

function getSelectedStyleName(styles, index) {
  const style = styles && styles[index]
  return style ? style.name : 'APA 7th'
}

function findStyleIndex(styles, id) {
  const index = (styles || []).findIndex((s) => s.id === id)
  return index >= 0 ? index : 0
}

function isChicagoStyle(style) {
  const id = style && style.id
  return id === 'chicago' || id === 'chicago-author-date'
}

// 与 items 按下标对齐（缺 csl 的条目占位 null），供 cid -> csl 反查；勿 filter，否则索引错位
function extractCslEntries(items) {
  return (items || []).map((item) => (item && item.csl) || null)
}

// 给每个条目补充：稳定 key（wx:key 用）、整条复制文本
function decorateItems(items) {
  return (items || []).map((it, i) => {
    const out = { ...it }
    delete out.csl
    return {
      ...out,
      cid: `c${i}`,
      copyText: (it.results || []).map((r) => r.text || '').filter(Boolean).join('\n\n')
    }
  })
}

Page({
  data: {
    types: TYPES,
    type: 'auto',
    raw: '',
    styles: FALLBACK_STYLES,
    styleNames: getStyleNames(FALLBACK_STYLES),
    selectedStyleIndex: 0,
    selectedStyleName: getSelectedStyleName(FALLBACK_STYLES, 0),
    items: [],
    pagedItems: [],
    pageInfo: buildPagination([], 1, PAGE_SIZE).info,
    errors: [],
    meta: null,
    loading: false,
    parsed: false,
    errMsg: ''
  },

  onLoad(options) {
    this._pending = null
    this._restore = null
    this._lastRaw = ''
    this._lastCslEntries = null

    // 从历史点进来：优先用已存的解析结果直接渲染，不重新解析
    const app = getApp()
    const record = app && app.globalData ? app.globalData.citationRecord : null
    if (app && app.globalData) app.globalData.citationRecord = null
    if (options && options.from === 'history' && record && record.payload) {
      this._restore = record.payload
    } else if (options && options.raw) {
      try {
        this._pending = {
          raw: decodeURIComponent(options.raw),
          type: options.type || 'auto'
        }
      } catch (e) {
        this._pending = null
      }
    }
    this.loadStyles()
  },

  async loadStyles() {
    let styles
    try {
      const list = await call('citationEngine', { action: 'styles' })
      styles = (list && list.length) ? list : FALLBACK_STYLES
    } catch (e) {
      styles = FALLBACK_STYLES
    }
    // 应用「设置-默认引用格式」：命中则默认选它，否则第一个
    const defaultId = (wx.getStorageSync('myresearch.settings') || {}).defaultStyleId || ''
    const idx = defaultId ? findStyleIndex(styles, defaultId) : 0
    this.setData({
      styles,
      styleNames: getStyleNames(styles),
      selectedStyleIndex: idx,
      selectedStyleName: getSelectedStyleName(styles, idx)
    })

    if (this._restore) {
      const payload = this._restore
      this._restore = null
      const hasStored = (payload.items && payload.items.length) || (payload.results && payload.results.length) || payload.text || payload.html
      if (hasStored) {
        this.renderStored(payload)
      } else {
        // 旧记录没存结果，退回重新解析
        this.setData({ raw: payload.raw || '', type: payload.type || 'auto' }, () => this.generate())
      }
      return
    }

    if (this._pending) {
      const { raw, type } = this._pending
      this._pending = null
      this.setData({ raw, type }, () => this.generate())
    }
  },

  // 用历史里已存的结果直接还原页面（输入、格式勾选、条目）
  renderStored(payload) {
    // 新结构：payload.items；旧结构：payload.results（整份文献列表当作一条）
    let items = payload.items
    if (!items && payload.results && payload.results.length) {
      items = [{ title: (payload.meta && payload.meta.title) || '', doi: '', results: payload.results }]
    }
    if (!items && (payload.text || payload.html)) {
      items = [{
        title: payload.title || '',
        doi: payload.doi || payload.DOI || '',
        csl: payload.csl || null,
        results: [{
          styleId: payload.styleId || '',
          name: payload.name || '',
          text: payload.text || '',
          html: payload.html || ''
        }]
      }]
    }
    const cslEntries = extractCslEntries(items || [])
    items = decorateItems(items || [])
    if (cslEntries.some(Boolean)) {
      this._lastRaw = payload.raw || ''
      this._lastCslEntries = cslEntries
    }
    const firstResults = (items[0] && items[0].results) || []
    const styleIds = payload.styleIds || firstResults.map((r) => r.styleId)
    const selectedStyleIndex = findStyleIndex(this.data.styles, styleIds[0])
    this.setData({
      raw: payload.raw || '',
      type: payload.type || 'auto',
      selectedStyleIndex,
      selectedStyleName: getSelectedStyleName(this.data.styles, selectedStyleIndex),
      items,
      errors: [],
      meta: payload.meta || null,
      loading: false
    }, () => this.setItemsPage(1))
  },

  onTypeChange(e) {
    this.setData({ type: e.currentTarget.dataset.id })
  },

  onStyleChange(e) {
    const selectedStyleIndex = Number(e.detail.value)
    this.setData({
      selectedStyleIndex,
      selectedStyleName: getSelectedStyleName(this.data.styles, selectedStyleIndex),
      errors: [],
      errMsg: ''
    })
  },

  goHistory() {
    wx.navigateTo({ url: '/pages/history/history?tab=citation' })
  },

  onInput(e) {
    this.setData({ raw: e.detail.value })
  },

  clearInput() {
    this._lastRaw = ''
    this._lastCslEntries = null
    this.setData({
      raw: '',
      items: [],
      pagedItems: [],
      pageInfo: buildPagination([], 1, PAGE_SIZE).info,
      errors: [],
      meta: null,
      parsed: false,
      errMsg: ''
    })
  },

  setItemsPage(page) {
    const result = buildPagination(this.data.items, page, PAGE_SIZE)
    this.setData({
      pagedItems: result.items,
      pageInfo: result.info
    })
  },

  onPageInput(e) {
    this.setData({ 'pageInfo.pageInput': e.detail.value })
  },

  jumpPage() {
    this.setItemsPage(this.data.pageInfo.pageInput)
  },

  prevPage() {
    if (!this.data.pageInfo.hasPrev) return
    this.setItemsPage(this.data.pageInfo.currentPage - 1)
  },

  nextPage() {
    if (!this.data.pageInfo.hasNext) return
    this.setItemsPage(this.data.pageInfo.currentPage + 1)
  },

  async formatWithReusableCsl(raw, selected) {
    const styleIds = [selected.id]
    // csljson 复用要求条目全部带 csl（数组与条目按下标对齐），否则回退按原文重新解析
    if (this._lastRaw === raw && this._lastCslEntries &&
        this._lastCslEntries.length && this._lastCslEntries.every(Boolean)) {
      return call('citationEngine', {
        action: 'format',
        type: 'csljson',
        entries: this._lastCslEntries,
        sourceType: this.data.type,
        styleIds
      })
    }

    if (isChicagoStyle(selected)) {
      const warm = await call('citationEngine', {
        action: 'format',
        type: this.data.type,
        raw,
        styleIds: ['apa']
      })
      const entries = extractCslEntries(warm.items || [])
      if (entries.length && entries.every(Boolean)) {
        this._lastRaw = raw
        this._lastCslEntries = entries
        return call('citationEngine', {
          action: 'format',
          type: 'csljson',
          entries,
          sourceType: this.data.type,
          styleIds
        })
      }
    }

    return call('citationEngine', {
      action: 'format',
      type: this.data.type,
      raw,
      styleIds
    })
  },

  async generate() {
    const raw = this.data.raw.trim()
    if (!raw) return toast('请输入 DOI、标题、BibTeX 或 RIS')
    const selected = this.data.styles[this.data.selectedStyleIndex]
    if (!selected) return toast('请先选择引用格式')
    const checked = [selected]

    this.setData({
      loading: true,
      errors: [],
      errMsg: '',
      parsed: !!this.data.items.length
    })
    try {
      const res = await this.formatWithReusableCsl(raw, selected)
      const cslEntries = extractCslEntries(res.items || [])
      if (cslEntries.some(Boolean)) {
        this._lastRaw = raw
        this._lastCslEntries = cslEntries
      }
      const items = decorateItems(res.items || [])
      this.setData({ items, errors: res.errors || [], meta: res.meta || null, parsed: true }, () => this.setItemsPage(1))
      if (items.length) this.addHistory(raw, checked, res, items)
    } catch (e) {
      // 不再伪造结果：把真实失败暴露给用户（云函数未部署 / 返回结构不符 / 网络异常等）
      const msg = e.message || '解析失败，请稍后重试'
      this.setData({
        errors: this.data.items.length ? [{ input: selected.name || raw, error: msg }] : [],
        meta: this.data.meta,
        parsed: true,
        errMsg: this.data.items.length ? '' : msg
      })
    } finally {
      this.setData({ loading: false })
    }
  },

  // 每条文献单独存一条历史：把本批条目拆成 records 数组，一次批量提交
  // 标题存文献标题（卡片显示用）；payload.raw 存粘贴原文，供点击回填搜索框
  // DOI 条目回填该条 DOI；BibTeX/RIS 无单条原文，回填整段粘贴内容
  addHistory(raw, checked, res, items) {
    const list = (res && res.items) || items || []
    if (!list.length) return
    const styleIds = checked.map((s) => s.id)
    const inputType = (res && res.meta && res.meta.inputType) || this.data.type
    const records = list.map((item) => ({
      title: item.title || item.doi,
      key: item.doi || item.title || '', // 同一文献（DOI 优先，其次标题）只保留最新一次结果
      payload: {
        raw: inputType === 'doi' ? (item.doi || raw) : raw,
        type: this.data.type,
        styleIds,
        items: [{ title: item.title || '', doi: item.doi || '', csl: item.csl || null, results: item.results || [] }],
        meta: { inputType, count: 1 }
      }
    }))
    call('userData', { action: 'addHistory', kind: 'citation', records }).catch(() => {})
  },

  // 复制单个条目（整条所有格式）
  onCopy(e) {
    copy(e.currentTarget.dataset.text)
  },

  allText() {
    return this.data.items
      .map((it) => (it.results || []).map((r) => r.text || '').filter(Boolean).join('\n\n'))
      .filter(Boolean)
      .join('\n\n')
  },

  copyAll() {
    const text = this.allText()
    if (!text) return toast('暂无可复制的内容')
    copy(text)
  },

  exportResults() {
    const text = this.allText()
    if (!text) return toast('暂无可导出的内容')
    copy(text)
  },

  markCitationFav(cid, faved, favId) {
    if (!cid) return
    const mark = (list) => (list || []).map((item) => (
      item && item.cid === cid ? { ...item, faved, favId: favId || '' } : item
    ))
    this.setData({
      items: mark(this.data.items),
      pagedItems: mark(this.data.pagedItems)
    })
  },

  getCslForItem(cid) {
    if (!cid) return null
    const index = Number(String(cid || '').replace(/^c/, ''))
    if (!Number.isInteger(index) || index < 0) return null
    return (this._lastCslEntries && this._lastCslEntries[index]) || null
  },

  buildCitationFavorite(item, r) {
    const titleKey = item.title || this.data.raw.slice(0, 40)
    const csl = this.getCslForItem(item.cid)
    return {
      kind: 'citation',
      key: `${r.styleId}::${titleKey}`,
      title: item.title || r.name,
      summary: r.text || '',
      payload: {
        ...r,
        title: item.title || '',
        doi: item.doi || (csl && csl.DOI) || '',
        raw: this.data.raw || '',
        type: this.data.type,
        styleIds: r.styleId ? [r.styleId] : [],
        csl
      }
    }
  },

  // 收藏单个条目（以当前格式渲染结果为准）
  async onFav(e) {
    const item = e.currentTarget.dataset.item
    if (!item) return toast('暂无可收藏的内容')
    if (this._favBusy) return
    const r = (item.results || [])[0]
    if (!r) return toast('暂无可收藏的内容')
    const fav = this.buildCitationFavorite(item, r)
    this._favBusy = true
    try {
      if (item.faved) {
        let favId = item.favId
        if (!favId) {
          const current = await call('userData', { action: 'isFavorite', kind: fav.kind, key: fav.key })
          favId = current && current.id ? current.id : ''
        }
        if (favId) await call('userData', { action: 'removeFavorite', id: favId })
        this.markCitationFav(item.cid, false, '')
      } else {
        const saved = await call('userData', { action: 'addFavorite', ...fav })
        this.markCitationFav(item.cid, true, saved && saved.id)
      }
    } catch (err) {
      toast(err.message || '操作失败')
    } finally {
      this._favBusy = false
    }
  },

  onShareAppMessage(res) {
    let path = '/pages/citation/citation'
    const raw = (this.data.raw || '').trim()
    if (raw && raw.length <= 120) {
      path += `?type=${encodeURIComponent(this.data.type)}&raw=${encodeURIComponent(raw)}`
    }

    if (res && res.from === 'button' && res.target) {
      const item = res.target.dataset.share || {}
      const snippet = (item.text || '').replace(/\s+/g, ' ').trim()
      return { title: snippet ? `${item.name} · ${snippet.slice(0, 38)}` : 'MiraResearch 文献工具', path }
    }
    return { title: '用 MiraResearch 一键生成规范参考文献', path }
  }
})
