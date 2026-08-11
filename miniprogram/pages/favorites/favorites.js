const { call } = require('../../utils/cloud.js')
const { toast, formatTime, shortDate } = require('../../utils/util.js')
const { buildPagination } = require('../../utils/pagination.js')
const recordCards = require('../../utils/recordCards.js')
const { normIssn, journalMetaSource, conferenceMetaSource } = recordCards
const { isLoggedOut } = require('../../utils/auth.js')

const PAGE_SIZE = 10

Page({
  data: {
    mode: 'journal',
    list: [],
    filtered: [],
    pagedList: [],
    pageInfo: buildPagination([], 1, PAGE_SIZE).info,
    loading: false,
    isDemo: false,
    managing: false,
    selected: {},
    selCount: 0,
    allSel: false,
    loggedOut: false
  },

  onShow() {
    this.load()
  },

  goLogin() {
    wx.switchTab({ url: '/pages/profile/profile' })
  },

  switchMode(e) {
    this.setData({
      mode: e.currentTarget.dataset.mode,
      managing: false,
      selected: {},
      selCount: 0,
      allSel: false
    }, () => this.filter())
  },

  async load() {
    // 已退出登录：清空收藏展示、不拉云端，显示未登录态
    if (isLoggedOut()) {
      this.setData({
        loggedOut: true, loading: false, isDemo: false,
        list: [], filtered: [], pagedList: [], pageInfo: buildPagination([], 1, PAGE_SIZE).info,
        managing: false, selected: {}, selCount: 0, allSel: false
      })
      return
    }
    this.setData({ loggedOut: false, loading: true })
    try {
      const r = await call('userData', { action: 'listFavorites' })
      const raw = r.list || []
      const list = await this.enrichCitationJournals(this.decorate(raw))
      this.setData({ list, isDemo: false }, () => this.filter())
    } catch (e) {
      toast(e.message || '收藏加载失败')
      this.setData({ list: [], isDemo: false }, () => this.filter())
    } finally {
      this.setData({ loading: false })
    }
  },

  decorate(list) {
    return recordCards.decorateRecords(list, { formatTime, shortDate })
  },

  async enrichCitationJournals(list) {
    return recordCards.enrichRecordJournals(list)
  },

  filter() {
    const filtered = this.data.list.filter((item) => this.data.mode === 'journal'
      ? (item.kind === 'journal' || item.kind === 'conference')
      : item.kind === this.data.mode)
    const managing = filtered.length ? this.data.managing : false
    const allSel = managing && filtered.length > 0 && filtered.every((item) => this.data.selected[item._id])
    this.setData({ filtered, managing, allSel }, () => this.setPage(1))
  },

  setPage(page) {
    const result = buildPagination(this.data.filtered, page, PAGE_SIZE)
    this.setData({
      pagedList: result.items,
      pageInfo: result.info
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

  toggleManage() {
    if (!this.data.filtered.length) return
    this.setData({
      managing: !this.data.managing,
      selected: {},
      selCount: 0,
      allSel: false
    }, () => this.filter())
  },

  toggleSelect(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    const selected = { ...this.data.selected }
    if (selected[id]) delete selected[id]
    else selected[id] = true
    const allSel = this.data.filtered.length > 0 && this.data.filtered.every((item) => selected[item._id])
    this.setData({ selected, selCount: Object.keys(selected).length, allSel })
  },

  toggleSelectAll() {
    const ids = this.data.filtered.map((item) => item._id)
    const selected = {}
    if (!this.data.allSel) ids.forEach((id) => { selected[id] = true })
    this.setData({
      selected,
      selCount: Object.keys(selected).length,
      allSel: !this.data.allSel && ids.length > 0
    })
  },

  removeSelected() {
    const ids = Object.keys(this.data.selected)
    if (!ids.length) return toast('未选择收藏')
    wx.showModal({
      title: '取消收藏',
      content: `确定将选中的 ${ids.length} 条移出收藏吗？`,
      confirmColor: '#ee5861',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await Promise.all(ids.map((id) => call('userData', { action: 'removeFavorite', id })))
          toast('已移出', 'success')
          this.setData({ selected: {}, selCount: 0, allSel: false, managing: false })
          this.load()
        } catch (err) {
          toast(err.message || '删除失败')
        }
      }
    })
  },

  clearFavorites() {
    const ids = this.data.filtered.map((item) => item._id)
    if (!ids.length) return
    wx.showModal({
      title: '清空收藏',
      content: `确定清空当前 ${this.data.filtered.length} 条${this.data.mode === 'journal' ? '信息查询' : '文献'}收藏吗？`,
      confirmColor: '#ee5861',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await Promise.all(ids.map((id) => call('userData', { action: 'removeFavorite', id })))
          toast('已清空', 'success')
          this.setData({ selected: {}, selCount: 0, allSel: false, managing: false })
          this.load()
        } catch (err) {
          toast(err.message || '操作失败')
        }
      }
    })
  },

  openItem(e) {
    if (this.data.managing) return this.toggleSelect(e)
    const item = e.currentTarget.dataset.item
    if (!item) return
    const app = getApp()
    app.globalData = app.globalData || {}
    if (item.kind === 'journal') {
      const payload = item.payload || {}
      const journal = journalMetaSource(payload)
      const key = (item.j && (item.j.issn || item.j.eissn || item.j.key)) ||
        payload.issn || payload.eissn || payload._id || payload.id ||
        journal.issn || journal.eissn || journal._id || journal.id || journal.title || ''
      app.globalData.journalDetail = journal
      if (!key) return toast('缺少期刊标识')
      const param = normIssn(key) ? 'issn' : 'id'
      wx.navigateTo({ url: `/pages/journalDetail/journalDetail?${param}=${encodeURIComponent(key)}` })
    } else if (item.kind === 'conference') {
      const payload = item.payload || {}
      const conference = conferenceMetaSource(payload)
      const key = (item.conf && item.conf.key) || payload.id || payload._id ||
        conference._id || conference.id || conference.title || ''
      app.globalData.conferenceDetail = conference
      if (!key) return toast('缺少会议标识')
      wx.navigateTo({ url: `/pages/conferenceDetail/conferenceDetail?id=${encodeURIComponent(key)}` })
    } else {
      // 文献收藏与文献历史使用同一恢复入口：优先渲染已存结果，必要时由引用页按 raw/DOI 回填。
      app.globalData.citationRecord = item
      const p = item.payload || {}
      const raw = p.raw || p.doi || ''
      wx.navigateTo({ url: '/pages/citation/citation?from=history' + (raw ? `&raw=${encodeURIComponent(raw)}` : '') })
    }
  },

  openLinkedJournal(e) {
    const item = e.currentTarget.dataset.item
    const j = item && item.c && item.c.journal
    const key = j && (j.issn || j.eissn || j.key || (j.raw && j.raw._id))
    if (!j || !key) {
      this.openItem(e)
      return
    }
    getApp().globalData = getApp().globalData || {}
    getApp().globalData.journalDetail = j.raw || {
      title: j.name,
      _id: normIssn(key) ? '' : key,
      abbr: j.abbr,
      issn: j.issn,
      eissn: j.eissn,
      if_value: j.ifText === '-' ? null : Number(j.ifText),
      if_year: j.ifYear,
      jcr_quartile: j.jcr === '-' ? '' : j.jcr,
      subjects: j.subject ? [j.subject] : []
    }
    const param = normIssn(key) ? 'issn' : 'id'
    wx.navigateTo({ url: `/pages/journalDetail/journalDetail?${param}=${encodeURIComponent(key)}` })
  },

  onRemove(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '取消收藏',
      content: '确定将其移出收藏吗？',
      confirmColor: '#ee5861',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await call('userData', { action: 'removeFavorite', id })
          toast('已移出', 'success')
          this.load()
        } catch (err) {
          toast(err.message || '删除失败')
        }
      }
    })
  },

  goTools() {
    wx.switchTab({ url: '/pages/tools/tools' })
  }
})
