const { asset } = require('./assets.js')

module.exports = [
  {
    id: 'journal',
    name: '信息查询',
    desc: '期刊信息 · 会议信息',
    image: asset('journalIcon'),
    path: '/pages/journal/journal',
    tags: ['期刊信息', '会议信息'],
    enabled: true
  },
  {
    id: 'citation',
    name: '文献工具',
    desc: '参考文献生成',
    image: asset('citationIcon'),
    path: '/pages/citation/citation',
    tags: ['GB/T 7714', 'APA', 'IEEE'],
    enabled: true
  }
]
