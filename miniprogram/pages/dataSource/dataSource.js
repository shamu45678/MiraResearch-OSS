const SOURCES = [
  { title: '演示数据', icon: 'ico-chart', source: '公开仓库虚构样例', desc: '默认记录仅用于验证页面与检索流程，不代表真实期刊或数据库收录。', updated: '2026-08-11' },
  { title: '自定义数据', icon: 'ico-book-g', source: '部署者自行配置', desc: '部署者只能导入自己有权使用的数据，并应保留来源、版本和许可说明。', updated: '2026-08-11' },
  { title: '文献引用解析', icon: 'ico-link', source: 'Crossref DOI/Title Metadata / citeproc-js', desc: '参考文献条目解析与 CSL 样式渲染。', updated: '2026-08-11' }
]

Page({
  data: { sources: SOURCES },

  onShareAppMessage() {
    return { title: 'MiraResearch · 数据来源说明', path: '/pages/dataSource/dataSource' }
  }
})
