// 隐私授权弹窗：仅在用户触发微信授权/权限能力时弹出。
const { isPrivacyAgreed, markPrivacyAgreed } = require('../../utils/privacy.js')

Component({
  data: {
    show: false,
    mode: 'api',
    reasonText: '使用相关功能'
  },

  lifetimes: {
    attached() {
      // 微信隐私接口（需 app.json 开启 __usePrivacyCheck__）触发时才弹窗。
      if (wx.onNeedPrivacyAuthorization) {
        wx.onNeedPrivacyAuthorization((resolve) => {
          this._privacyResolve = resolve
          this.open('api', this._pendingReason || '使用相关功能')
        })
      }
    }
  },

  methods: {
    setReason(reason) {
      this._pendingReason = reason || '使用相关功能'
    },

    request(options = {}) {
      if (isPrivacyAgreed()) return Promise.resolve(true)

      const reason = options.reason || '使用相关功能'
      this._pendingReason = reason
      if (this._requestPromise) return this._requestPromise

      this._requestPromise = new Promise((resolve) => {
        this._requestResolve = resolve

        if (wx.requirePrivacyAuthorize) {
          wx.requirePrivacyAuthorize({
            success: () => this.finishRequest(true),
            fail: () => this.finishRequest(false)
          })
          return
        }

        this.open('manual', reason)
      })

      return this._requestPromise
    },

    open(mode, reason) {
      this.setData({
        show: true,
        mode,
        reasonText: reason || '使用相关功能'
      })
    },

    onAgree() {
      markPrivacyAgreed()
      this.setData({ show: false })
      if (this._privacyResolve) {
        this._privacyResolve({ event: 'agree', buttonId: 'agree-btn' })
        this._privacyResolve = null
      }
      this.finishRequest(true)
    },

    onManualAgree() {
      markPrivacyAgreed()
      this.setData({ show: false })
      this.finishRequest(true)
    },

    onDisagree() {
      this.setData({ show: false })
      if (this._privacyResolve) {
        this._privacyResolve({ event: 'disagree' })
        this._privacyResolve = null
      }
      this.finishRequest(false)
    },

    finishRequest(ok) {
      if (ok) markPrivacyAgreed()
      if (this._requestResolve) {
        this._requestResolve(!!ok)
      }
      this._requestResolve = null
      this._requestPromise = null
      this._pendingReason = ''
    },

    openLegal(e) {
      const type = e.currentTarget.dataset.type
      wx.navigateTo({ url: `/pages/legal/legal?type=${type}` })
    },

    noop() {}
  }
})
