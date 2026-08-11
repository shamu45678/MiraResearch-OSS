const { call } = require('../../utils/cloud.js')
const { toast } = require('../../utils/util.js')
const { isLoggedOut, login } = require('../../utils/auth.js')
const app = getApp()

const SHORTCUTS = [
  { id: 'history', label: '查询历史', desc: '查看历史记录' },
  { id: 'favorite', label: '我的收藏', desc: '管理收藏内容' },
  { id: 'guide', label: '使用说明', desc: '了解使用方法' },
  { id: 'data', label: '数据来源', desc: '查看数据说明' }
]

Page({
  data: {
    profile: null,
    nicknameDraft: '',
    nicknameFocused: false,
    favCount: 0,
    shortcuts: SHORTCUTS,
    loggedOut: false
  },

  onShow() {
    this.load()
  },

  async load() {
    // 已退出登录：清空展示、不拉云端
    if (isLoggedOut()) {
      this.setData({ loggedOut: true, profile: null, nicknameDraft: '', nicknameFocused: false, favCount: 0 })
      return
    }
    this.setData({ loggedOut: false })
    try {
      const r = await call('userData', { action: 'getProfile' })
      app.globalData.openid = r.openid
      const profile = r.profile || {}
      if (r.profile) app.globalData.userInfo = r.profile
      this.setData({ profile, nicknameDraft: profile.nickName || '' })
      const f = await call('userData', { action: 'listFavorites' })
      this.setData({ favCount: (f.list || []).length })
    } catch (e) {
      const profile = app.globalData.userInfo || {}
      this.setData({ profile, nicknameDraft: profile.nickName || '' })
    }
  },

  // 微信新规：头像用 chooseAvatar 选取（返回临时路径，需上传云存储持久化），昵称用 type=nickname 输入
  markAvatarPrivacyReason() {
    this.setPrivacyReason('设置头像')
  },

  async onChooseAvatar(e) {
    const tmp = e.detail && e.detail.avatarUrl
    if (!tmp) return
    try {
      const who = app.globalData.openid || 'u'
      const { fileID } = await wx.cloud.uploadFile({
        cloudPath: `avatars/${who}_${Date.now()}.png`,
        filePath: tmp
      })
      await this.persist({ avatarUrl: fileID })
      toast('已更新资料', 'success')
    } catch (err) {
      toast((err && err.message) || '保存失败')
    }
  },

  focusNickname() {
    this.setPrivacyReason('设置用户名')
    this.setData({ nicknameFocused: true })
  },

  setPrivacyReason(reason) {
    const privacy = this.selectComponent('#privacy')
    if (privacy && privacy.setReason) {
      privacy.setReason(reason)
    }
  },

  onNicknameFocus() {
    const cur = (this.data.profile && this.data.profile.nickName) || ''
    this.setData({ nicknameDraft: this.data.nicknameDraft || cur })
  },

  onNicknameInput(e) {
    this.setData({ nicknameDraft: (e.detail && e.detail.value) || '' })
  },

  async onNickname(e) {
    const nickName = ((e.detail && e.detail.value) || this.data.nicknameDraft || '').trim()
    const cur = (this.data.profile && this.data.profile.nickName) || ''
    this.setData({ nicknameFocused: false, nicknameDraft: nickName || cur })
    if (!nickName || nickName === cur || this._nicknameSaving === nickName) return
    this._nicknameSaving = nickName
    try {
      await this.persist({ nickName })
      toast('已更新资料', 'success')
    } catch (err) {
      toast((err && err.message) || '保存失败')
    } finally {
      if (this._nicknameSaving === nickName) this._nicknameSaving = ''
    }
  },

  // 云端 saveProfile 用 set 覆盖整条，故每次都带齐当前 nickName + avatarUrl，避免互相覆盖
  async persist(patch) {
    const cur = this.data.profile || {}
    const profile = {
      nickName: patch.nickName !== undefined ? patch.nickName : (cur.nickName || ''),
      avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : (cur.avatarUrl || '')
    }
    await call('userData', { action: 'saveProfile', profile })
    this.setData({ profile, nicknameDraft: profile.nickName || '' })
    app.globalData.userInfo = profile
  },

  onGrid(e) {
    const id = e.currentTarget.dataset.id
    if (id === 'history') return wx.navigateTo({ url: '/pages/history/history' })
    if (id === 'favorite') return wx.switchTab({ url: '/pages/favorites/favorites' })
    if (id === 'guide') return wx.navigateTo({ url: '/pages/guide/guide' })
    if (id === 'data') return wx.navigateTo({ url: '/pages/dataSource/dataSource' })
  },

  // 微信登录：清除未登录标记后重新拉取，云端资料/收藏/历史随之恢复
  onLogin() {
    login()
    this.setData({ loggedOut: false })
    this.load()
  },

  openSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },

  openFeedback() {
    wx.navigateTo({ url: '/pages/feedback/feedback' })
  },

  openAbout() {
    wx.showModal({
      title: '关于 MiraResearch',
      showCancel: false,
      content: 'MiraResearch 是面向科研写作和信息查询的轻量辅助工具集。当前版本 v1.2.0。'
    })
  },

  onShareAppMessage() {
    return { title: 'MiraResearch · 便捷科研辅助工具集', path: '/pages/index/index' }
  }
})
