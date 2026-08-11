// 账号与绑定：查看用户号、设置头像/用户名、查看绑定状态。
// 头像/昵称读写与「我的」页同源（userData getProfile/saveProfile + 头像上传云存储）。
const { call } = require('../../utils/cloud.js')
const { toast } = require('../../utils/util.js')
const { isLoggedOut } = require('../../utils/auth.js')
const app = getApp()

Page({
  data: {
    profile: null,
    nicknameDraft: '',
    nicknameFocused: false,
    userNo: '',
    loggedOut: false
  },

  onShow() {
    this.load()
  },

  async load() {
    if (isLoggedOut()) {
      this.setData({ loggedOut: true, profile: null, nicknameDraft: '', nicknameFocused: false, userNo: '' })
      return
    }
    this.setData({ loggedOut: false })
    try {
      const r = await call('userData', { action: 'getProfile' })
      app.globalData.openid = r.openid
      const profile = r.profile || {}
      if (r.profile) app.globalData.userInfo = r.profile
      this.setData({ profile, nicknameDraft: profile.nickName || '', userNo: r.openid || '' })
    } catch (e) {
      const profile = app.globalData.userInfo || {}
      this.setData({ profile, nicknameDraft: profile.nickName || '' })
    }
  },

  // 头像用 chooseAvatar 选取（临时路径需上传云存储持久化）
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

  // saveProfile 用 set 覆盖整条，每次带齐 nickName + avatarUrl，避免互相覆盖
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

  copyUserNo() {
    if (!this.data.userNo) return
    wx.setClipboardData({ data: this.data.userNo })
  },

  goLogin() {
    wx.switchTab({ url: '/pages/profile/profile' })
  }
})
