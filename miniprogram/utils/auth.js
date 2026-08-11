// 全局登录态：小程序无法真正登出微信，这里用本地标记模拟"未登录"展示态。
// 退出登录置位后，个人数据页（我的/收藏/历史）不再拉取云端，显示为未登录；
// 重新登录清除标记后，云端数据原样恢复。
const LOGGED_OUT_KEY = 'myresearch.loggedOut'

function isLoggedOut() {
  try { return !!wx.getStorageSync(LOGGED_OUT_KEY) } catch (e) { return false }
}

function setLoggedOut() {
  try { wx.setStorageSync(LOGGED_OUT_KEY, true) } catch (e) {}
}

function login() {
  try { wx.removeStorageSync(LOGGED_OUT_KEY) } catch (e) {}
}

module.exports = { isLoggedOut, setLoggedOut, login }
