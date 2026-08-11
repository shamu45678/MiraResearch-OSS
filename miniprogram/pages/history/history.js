const { call } = require('../../utils/cloud.js')
const { toast, formatTime, shortDate, detectCiteType } = require('../../utils/util.js')
const { buildPagination } = require('../../utils/pagination.js')
const recordCards = require('../../utils/recordCards.js')
const { isLoggedOut } = require('../../utils/auth.js')
const { normIssn, journalMetaSource, conferenceMetaSource } = recordCards

// 引用输入类型 -> 标签后缀
const TYPE_LABEL = { doi: 'DOI', title: '标题', bibtex: 'BibTeX', ris: 'RIS' }
// 每页展示条数（三种历史共用）
const PAGE_SIZE = 10

Page({
  data: {
    tab: 'all',
    list: [],
    filtered: [],
    pagedList: [],
    counts: { all: 0, journal: 0, citation: 0 },
    loading: false,
    isDemo: false,
    sortAsc: false,   // false=按时间降序（新→旧），true=升序
    pageInfo: buildPagination([], 1, PAGE_SIZE).info,
    shown: PAGE_SIZE, // 当前已展示条数
    hasMore: false,
    // 管理（多选）模式
    manageMode: false,
    selected: {}, // { [id]: true } —— 已选记录
    selCount: 0,
    allSel: false,
    loggedOut: false
  },

  goLogin() {
    wx.switchTab({ url: '/pages/profile/profile' })
  },

  onLoad(options) {
    // 支持从文献工具 / 信息查询带 tab 进入，定位到对应分页
    const tab = options && options.tab
    if (tab && ['all', 'journal', 'citation'].indexOf(tab) >= 0) {
      this.setData({ tab })
    }
  },

  onShow() {
    this.load()
  },

  switchTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab }, () => this.filter())
  },

  // 切换时间排序（升序 / 降序），回到第一页
  toggleSort() {
    this.setData({ sortAsc: !this.data.sortAsc }, () => this.filter())
  },

  onReachBottom() {},

  async load() {
    // 已退出登录：清空历史展示、不拉云端，显示未登录态
    if (isLoggedOut()) {
      this._filtered = []
      this.setData({
        loggedOut: true, loading: false, isDemo: false,
        list: [], filtered: [], pagedList: [], counts: { all: 0, journal: 0, citation: 0 },
        manageMode: false, selected: {}, selCount: 0, allSel: false,
        shown: PAGE_SIZE, hasMore: false, pageInfo: buildPagination([], 1, PAGE_SIZE).info
      })
      return
    }
    this.setData({ loggedOut: false, loading: true })
    try {
      const r = await call('userData', { action: 'listHistory', limit: 100 })
      const list = await recordCards.enrichRecordJournals(this.decorate(r.list || []))
      this.setData({ list, isDemo: false }, () => this.filter())
    } catch (e) {
      toast(e.message || '历史记录加载失败')
      this.setData({ list: [], isDemo: false }, () => this.filter())
    } finally {
      this.setData({ loading: false })
    }
  },

  // 引用记录的输入类型：优先 payload.type，其次已存的识别结果 meta.inputType
  citeType(item) {
    const t = item.payload && item.payload.type
    if (t && TYPE_LABEL[t]) return TYPE_LABEL[t]
    const detected = item.payload && item.payload.meta && item.payload.meta.inputType
    if (detected && TYPE_LABEL[detected]) return TYPE_LABEL[detected]
    const raw = (item.payload && item.payload.raw) || ''
    return TYPE_LABEL[detectCiteType(raw)] || ''
  },

  decorate(list) {
    return recordCards.decorateRecords(list, {
      formatTime,
      shortDate,
      citeType: (item) => this.citeType(item)
    })
  },

  // 按 tab 过滤 + 时间排序，存全量到 this._filtered 供全选/批量删除使用
  filter() {
    const list = this.data.list
    const counts = {
      all: list.length,
      journal: list.filter((i) => i.kind === 'journal' || i.kind === 'conference').length,
      citation: list.filter((i) => i.kind === 'citation').length
    }
    const tab = this.data.tab
    const arr = tab === 'all'
      ? list.slice()
      : list.filter((i) => tab === 'journal' ? (i.kind === 'journal' || i.kind === 'conference') : i.kind === tab)
    arr.sort((a, b) => this.data.sortAsc
      ? (a.created_at - b.created_at)
      : (b.created_at - a.created_at))
    this._filtered = arr
    const allSel = this.data.manageMode && arr.length > 0 && arr.every((i) => this.data.selected[i._id])
    this.setData({ filtered: arr, counts, allSel }, () => this.setPage(1))
  },

  setPage(page) {
    const result = buildPagination(this.data.filtered, page, PAGE_SIZE)
    this.setData({
      pagedList: result.items,
      pageInfo: result.info,
      shown: result.info.endItem,
      hasMore: result.info.hasNext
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

  openItem(e) {
    // 管理模式下点击卡片改为切换选中
    if (this.data.manageMode) return this.toggleSelect(e)
    const item = e.currentTarget.dataset.item
    if (!item) return
    const app = getApp()
    app.globalData = app.globalData || {}
    if (item.kind === 'journal') {
      // 进期刊详情页：缓存已存的期刊对象，详情页按 issn 命中缓存或回云端取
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
      // 进引用页：带上整条记录，优先渲染已存结果
      app.globalData.citationRecord = item
      const raw = (item.payload && item.payload.raw) || ''
      wx.navigateTo({ url: '/pages/citation/citation?from=history' + (raw ? `&raw=${encodeURIComponent(raw)}` : '') })
    }
  },

  openLinkedJournal(e) {
    if (this.data.manageMode) return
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

  openMenu(e) {
    const item = e.currentTarget.dataset.item
    if (!item) return
    const openText = item.kind === 'citation' ? '查看结果' : '查看详情'
    wx.showActionSheet({
      itemList: [openText, '删除记录'],
      success: (res) => {
        if (res.tapIndex === 0) this.openItem(e)
        else if (res.tapIndex === 1) this.deleteItem(item)
      }
    })
  },

  deleteItem(item) {
    const id = item._id
    // 后端单条删除为可选能力，失败不影响本地即时反馈
    call('userData', { action: 'removeHistory', id }).catch(() => {})
    const list = this.data.list.filter((i) => i._id !== id)
    this.setData({ list }, () => this.filter())
    toast('已删除', 'success')
  },

  // —— 管理（多选）模式 ——
  toggleManage() {
    const manageMode = !this.data.manageMode
    this.setData({ manageMode, selected: {}, selCount: 0, allSel: false }, () => this.filter())
  },

  toggleSelect(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    const selected = { ...this.data.selected }
    if (selected[id]) delete selected[id]
    else selected[id] = true
    const all = this._filtered || []
    const allSel = all.length > 0 && all.every((i) => selected[i._id])
    this.setData({ selected, selCount: Object.keys(selected).length, allSel })
  },

  // 全选 / 取消全选（作用于当前筛选下的全部记录，含未展示的下一页）
  toggleSelectAll() {
    const ids = (this._filtered || []).map((i) => i._id)
    const allSel = ids.length > 0 && ids.every((id) => this.data.selected[id])
    const selected = {}
    if (!allSel) ids.forEach((id) => { selected[id] = true })
    this.setData({ selected, selCount: Object.keys(selected).length, allSel: !allSel && ids.length > 0 })
  },

  removeSelected() {
    const ids = Object.keys(this.data.selected)
    if (!ids.length) return toast('未选择记录')
    wx.showModal({
      title: '删除记录',
      content: `确定删除选中的 ${ids.length} 条记录吗？`,
      success: (res) => {
        if (!res.confirm) return
        // 后端逐条删除为尽力而为，失败不影响本地即时反馈
        ids.forEach((id) => call('userData', { action: 'removeHistory', id }).catch(() => {}))
        const idset = new Set(ids)
        const list = this.data.list.filter((i) => !idset.has(i._id))
        this.setData({ list, selected: {}, selCount: 0, allSel: false }, () => this.filter())
        toast('已删除', 'success')
      }
    })
  },

  clearHistory() {
    wx.showModal({
      title: '清空历史',
      content: '确定清空全部历史记录吗？',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await call('userData', { action: 'clearHistory' })
          this._filtered = []
          this.setData({
            list: [], filtered: [], pagedList: [], counts: { all: 0, journal: 0, citation: 0 },
            isDemo: false, manageMode: false, selected: {}, selCount: 0, allSel: false,
            shown: PAGE_SIZE, hasMore: false, pageInfo: buildPagination([], 1, PAGE_SIZE).info
          })
          toast('已清空', 'success')
        } catch (e) {
          toast(e.message || '操作失败')
        }
      }
    })
  }
})
