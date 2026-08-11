function toast(title, icon = 'none') {
  wx.showToast({ title, icon, duration: 1800 })
}

function copy(text) {
  return new Promise((resolve) => {
    wx.setClipboardData({
      data: text || '',
      success: () => {
        toast('已复制', 'success')
        resolve(true)
      },
      fail: () => {
        toast('复制失败')
        resolve(false)
      }
    })
  })
}

function formatTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n) => (n < 10 ? '0' + n : '' + n)
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function shortDate(ts) {
  const text = formatTime(ts)
  return text ? text.slice(0, 10) : ''
}

// 识别文献输入类型（与 citationEngine/lib/engine.js detectType 规则保持一致）
// 返回 'doi' | 'title' | 'bibtex' | 'ris' | ''
function detectCiteType(input) {
  const s = String(input || '').trim()
  if (/^(https?:\/\/(dx\.)?doi\.org\/|doi:)?10\.\d{4,9}\/\S+$/i.test(s)) return 'doi'
  if (/^\s*@\w+\s*\{/.test(s)) return 'bibtex'
  if (/^\s*TY\s+-\s+/m.test(s)) return 'ris'
  if (s.length >= 4) return 'title'
  return ''
}

module.exports = { toast, copy, formatTime, shortDate, detectCiteType }
