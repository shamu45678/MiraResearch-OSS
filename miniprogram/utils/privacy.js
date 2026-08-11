const AGREED_KEY = 'myresearch.privacy.agreed'

function isPrivacyAgreed() {
  try {
    return !!wx.getStorageSync(AGREED_KEY)
  } catch (e) {
    return false
  }
}

function markPrivacyAgreed() {
  try {
    wx.setStorageSync(AGREED_KEY, true)
  } catch (e) {}
}

module.exports = { AGREED_KEY, isPrivacyAgreed, markPrivacyAgreed }
