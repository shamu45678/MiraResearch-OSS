const tools = require('../../config/tools.js')
const { asset } = require('../../config/assets.js')
const { call } = require('../../utils/cloud.js')
const { toast } = require('../../utils/util.js')
const { isLoggedOut } = require('../../utils/auth.js')
const { normIssn, journalMetaSource } = require('../../utils/recordCards.js')

const SHORTCUTS = [
  { id: 'history', label: '查询历史', desc: '查看历史记录' },
  { id: 'favorite', label: '我的收藏', desc: '管理收藏内容' },
  { id: 'guide', label: '使用说明', desc: '了解使用方法' },
  { id: 'data', label: '数据来源', desc: '查看数据说明' }
]

Page({
  data: {
    kw: '',
    tools: [],
    flowImage: asset('flowIllustration'),
    shortcuts: SHORTCUTS,
    recent: []
  },

  onLoad() {
    this.setData({ tools: tools.filter((item) => item.enabled).slice(0, 2) })
  },

  onShow() {
    this.loadRecent()
  },

  async loadRecent() {
    // 已退出登录：与历史/收藏一致，不拉云端，最近使用置空
    if (isLoggedOut()) {
      this.setData({ recent: [] })
      return
    }
    try {
      const result = await call('userData', { action: 'listHistory', limit: 3 })
      this.setData({ recent: this.decorateRecent((result.list || []).slice(0, 3)) })
    } catch (e) {
      this.setData({ recent: [] })
    }
  },

  // 与查询历史一致：期刊显示刊名；文献显示文献标题，小字注明查询类型
  decorateRecent(list) {
    const TYPE = { doi: 'DOI', title: '标题', bibtex: 'BibTeX', ris: 'RIS' }
    return (list || []).map((item) => {
      const isCite = item.kind === 'citation'
      const isConference = item.kind === 'conference'
      let sub = ''
      if (isCite) {
        const p = item.payload || {}
        const detected = p.meta && p.meta.inputType
        sub = (p.type && TYPE[p.type]) || (detected && TYPE[detected]) || ''
      }
      return {
        ...item,
        mainText: item.title || '',
        subText: isCite
          ? '文献工具' + (sub ? ' · ' + sub : '')
          : `信息查询 · ${isConference ? '会议' : '期刊'}`
      }
    })
  },

  onKw(e) {
    this.setData({ kw: e.detail.value })
  },

  goSearch() {
    const kw = this.data.kw.trim()
    const url = '/pages/journal/journal' + (kw ? `?kw=${encodeURIComponent(kw)}` : '')
    wx.navigateTo({ url })
  },

  onTapTool(e) {
    const path = e.currentTarget.dataset.path
    if (path) wx.navigateTo({ url: path })
  },

  onGrid(e) {
    const id = e.currentTarget.dataset.id
    if (id === 'history') return wx.navigateTo({ url: '/pages/history/history' })
    if (id === 'favorite') return wx.switchTab({ url: '/pages/favorites/favorites' })
    if (id === 'guide') return wx.navigateTo({ url: '/pages/guide/guide' })
    if (id === 'data') return wx.navigateTo({ url: '/pages/dataSource/dataSource' })
  },

  onFlow() {
    wx.navigateTo({ url: '/pages/guide/guide' })
  },

  goHistory() {
    wx.navigateTo({ url: '/pages/history/history' })
  },

  // 与查询历史页 openItem 保持一致：期刊进详情页，文献进引用结果
  onRecent(e) {
    const item = e.currentTarget.dataset.item
    if (!item) return
    const app = getApp()
    app.globalData = app.globalData || {}
    if (item.kind === 'journal') {
      const payload = item.payload || {}
      const journal = journalMetaSource(payload)
      const key = payload.issn || payload.eissn || payload._id || payload.id ||
        journal.issn || journal.eissn || journal._id || journal.id || journal.title || ''
      app.globalData.journalDetail = journal
      if (!key) return toast('缺少期刊标识')
      const param = normIssn(key) ? 'issn' : 'id'
      wx.navigateTo({ url: `/pages/journalDetail/journalDetail?${param}=${encodeURIComponent(key)}` })
      return
    }
    app.globalData.citationRecord = item
    const raw = (item.payload && item.payload.raw) || ''
    wx.navigateTo({ url: '/pages/citation/citation?from=history' + (raw ? `&raw=${encodeURIComponent(raw)}` : '') })
  },

  onShareAppMessage() {
    return {
      title: 'MiraResearch · 便捷科研辅助工具集',
      path: '/pages/index/index'
    }
  },

  onShareTimeline() {
    return { title: 'MiraResearch · 便捷科研辅助工具集' }
  }
})
