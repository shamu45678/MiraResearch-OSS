const remote = require('./remoteAssets.js')
const LOCAL_JOURNAL_COVERS = require('./localJournalCovers.js')

function normalizeLocalCovers(config) {
  if (Array.isArray(config)) {
    return config.reduce((map, issn) => {
      const key = String(issn || '').trim()
      if (key) map[key] = {
        localPath: `/images/journals/${key}.jpg`,
        cloudPath: `images/journals/${key}.jpg`
      }
      return map
    }, {})
  }
  if (config && typeof config === 'object') {
    return Object.keys(config).reduce((map, issn) => {
      const key = String(issn || '').trim()
      const value = config[issn]
      const path = typeof value === 'string' ? value : (value && (value.path || value.localPath))
      const cloudPath = value && value.cloudPath
      if (key && path) {
        map[key] = {
          localPath: path.charAt(0) === '/' ? path : `/${path}`,
          cloudPath: cloudPath || String(path).replace(/^\/+/, '')
        }
      }
      return map
    }, {})
  }
  return {}
}

const LOCAL_COVER_MAP = normalizeLocalCovers(LOCAL_JOURNAL_COVERS)

const LOCAL = {
  journalIcon: '/images/ic-journal.jpg',
  citationIcon: '/images/ic-citation.jpg',
  flowIllustration: '/images/ill-flow.jpg',
  journalCoverFallback: '/images/ic-journal.jpg'
}

function joinUrl(base, path) {
  if (!base || !path) return ''
  return String(base).replace(/\/+$/, '') + '/' + String(path).replace(/^\/+/, '')
}

function asset(key) {
  const explicit = remote.assets && remote.assets[key]
  if (explicit) return explicit
  return LOCAL[key] || ''
}

function journalCover(issn) {
  const key = String(issn || '').trim()
  const local = key ? LOCAL_COVER_MAP[key] : null
  // 1) 逐刊显式云端地址（上传后由 remoteAssets.js 填入）优先
  if (key && remote.journals && remote.journals[key]) return remote.journals[key]
  // 2) 云端静态托管：已知非 jpg 封面走 manifest 映射，否则按批量脚本的 jpg 规则拼接。
  if (key && remote.baseUrl && local && local.cloudPath) {
    return joinUrl(remote.baseUrl, local.cloudPath)
  }
  if (key && remote.baseUrl && /^\d{4}-[\dX]{4}$/i.test(key)) {
    return joinUrl(remote.baseUrl, `images/journals/${key}.jpg`)
  }
  // 3) 通用兜底图。批量期刊封面不进小程序包，避免拖慢加载/上传。
  return asset('journalCoverFallback')
}

module.exports = { asset, journalCover }
