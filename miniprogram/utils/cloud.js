function call(name, data = {}) {
  return new Promise((resolve, reject) => {
    if (!wx.cloud) {
      reject(new Error('云能力不可用，请升级微信或基础库'))
      return
    }

    wx.cloud.callFunction({ name, data })
      .then((res) => {
        const result = (res && res.result) || {}
        if (result.success === false) {
          reject(new Error(result.error || '服务返回错误'))
          return
        }
        resolve(result.data !== undefined ? result.data : result)
      })
      .catch((err) => {
        reject(new Error(err && err.errMsg ? err.errMsg : '网络或云函数调用失败'))
      })
  })
}

module.exports = { call }
