const { CLOUD_ENV_ID } = require('./envList.js')

App({
  globalData: {
    cloudReady: false,
    openid: null,
    userInfo: null
  },

  onLaunch() {
    if (!wx.cloud) {
      console.error('[MiraResearch] 当前基础库版本过低，请在详情 -> 本地设置中调试基础库至 2.2.3 及以上')
      return
    }

    const initConfig = { traceUser: true }
    if (CLOUD_ENV_ID) {
      initConfig.env = CLOUD_ENV_ID
    }
    wx.cloud.init(initConfig)
    this.globalData.cloudReady = true
  }
})
