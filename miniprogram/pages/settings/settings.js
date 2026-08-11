const SETTINGS_KEY = 'myresearch.settings'
const { call } = require('../../utils/cloud.js')
const { setLoggedOut } = require('../../utils/auth.js')

// 引用格式兜底清单（云函数取不到时用）。
// 注意：id/name 必须与 cloudfunctions/citationEngine/config.js 的 STYLES 完全一致，
// 否则云端慢/失败时按兜底 id 存盘，加载真实样式后命中失败，会出现"设了不生效/回退未设置"。
const FALLBACK_STYLES = [
  { id: 'gb-t-7714-2015-numeric',     name: 'GB/T 7714-2015（顺序编码制）' },
  { id: 'gb-t-7714-2015-author-date', name: 'GB/T 7714-2015（著者-出版年制）' },
  { id: 'apa',                        name: 'APA 7th' },
  { id: 'mla',                        name: 'MLA 9th' },
  { id: 'ieee',                       name: 'IEEE' },
  { id: 'chicago-author-date',        name: 'Chicago（著者-出版年）' },
  { id: 'vancouver',                  name: 'Vancouver（NLM 顺序制）' }
]

Page({
  data: {
    styles: FALLBACK_STYLES,
    styleNames: FALLBACK_STYLES.map((s) => s.name),
    styleIndex: 0,
    defaultStyleName: '未设置',
    cacheSize: ''
  },

  onLoad() {
    this.setData({ cacheSize: this.calcCacheSize() })
    this.loadStyles()
  },

  // 与引用页同源：从 citationEngine 拉取真实样式清单
  async loadStyles() {
    let styles
    try {
      const list = await call('citationEngine', { action: 'styles' })
      styles = (list && list.length) ? list : FALLBACK_STYLES
    } catch (e) {
      styles = FALLBACK_STYLES
    }
    const saved = wx.getStorageSync(SETTINGS_KEY) || {}
    const idx = saved.defaultStyleId ? styles.findIndex((s) => s.id === saved.defaultStyleId) : -1
    this.setData({
      styles,
      styleNames: styles.map((s) => s.name),
      styleIndex: idx >= 0 ? idx : 0,
      defaultStyleName: idx >= 0 ? styles[idx].name : '未设置'
    })
  },

  // 选择默认引用格式（滚动选择器，支持 6 项以上）：存样式 id，引用页加载时回填为默认选中项
  onStyleChange(e) {
    const idx = Number(e.detail.value)
    const style = this.data.styles[idx]
    if (!style) return
    const saved = wx.getStorageSync(SETTINGS_KEY) || {}
    wx.setStorageSync(SETTINGS_KEY, { ...saved, defaultStyleId: style.id })
    this.setData({ styleIndex: idx, defaultStyleName: style.name })
    wx.showToast({ title: '已设为默认', icon: 'success' })
  },

  // 读取真实本地缓存占用
  calcCacheSize() {
    try {
      const kb = wx.getStorageInfoSync().currentSize || 0
      return kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'
    } catch (e) {
      return '0 KB'
    }
  },

  // 真清缓存：清空本地 storage，但保留用户的默认格式设置
  clearCache() {
    wx.showModal({
      title: '清除缓存',
      content: '将清除本地缓存数据，确定继续？',
      success: (res) => {
        if (!res.confirm) return
        const saved = wx.getStorageSync(SETTINGS_KEY) || {}
        try { wx.clearStorageSync() } catch (e) {}
        wx.setStorageSync(SETTINGS_KEY, saved)
        this.setData({ cacheSize: this.calcCacheSize() })
        wx.showToast({ title: '已清除', icon: 'success' })
      }
    })
  },

  openAccount() {
    wx.navigateTo({ url: '/pages/account/account' })
  },

  openLegal(e) {
    const type = e.currentTarget.dataset.type
    wx.navigateTo({ url: `/pages/legal/legal?type=${type}` })
  },

  openAbout() {
    wx.showToast({ title: '当前版本 v1.2.0', icon: 'none' })
  },

  // 退出登录：清本机缓存 + 置未登录标记，个人数据页随后显示未登录态；云端资料/收藏/历史保留，登录后恢复。
  // 保留隐私同意标记，避免退出后又弹隐私框。
  logout() {
    wx.showModal({
      title: '退出登录',
      content: '将清除本机缓存并退出，云端的资料与收藏会保留，下次登录后可恢复。确定退出？',
      success: (res) => {
        if (!res.confirm) return
        const PRIVACY_KEY = 'myresearch.privacy.agreed'
        const agreed = wx.getStorageSync(PRIVACY_KEY)
        try { wx.clearStorageSync() } catch (e) {}
        if (agreed) wx.setStorageSync(PRIVACY_KEY, agreed)
        setLoggedOut()
        const app = getApp()
        app.globalData.openid = null
        app.globalData.userInfo = null
        wx.showToast({ title: '已退出登录', icon: 'success' })
        setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 600)
      }
    })
  }
})
