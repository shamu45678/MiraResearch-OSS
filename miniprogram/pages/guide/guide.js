const QUICK = [
  { n: '1', title: '查询期刊与会议', desc: '输入期刊或会议名称、ISSN、ISBN 或缩写，快速获取相关信息。' },
  { n: '2', title: '使用文献工具', desc: '生成参考文献，支持多种引用格式一键导出。' },
  { n: '3', title: '管理与收藏', desc: '收藏重要内容，查看历史记录，提升科研效率。' }
]

const SECTIONS = [
  { key: 'journal', title: '信息查询使用方法', sub: '如何高效检索期刊与会议信息', desc: '在信息查询页输入期刊或会议名称 / ISSN / ISBN / 缩写，支持模糊匹配；点击结果进入详情，可查看期刊信息或会议目录信息。', link: '/pages/journal/journal' },
  { key: 'citation', title: '文献工具使用方法', sub: '如何生成和导出标准参考文献', desc: '在文献工具页粘贴 DOI、标题、BibTeX 或 RIS，选择需要的引用格式后点击解析，即可复制、收藏或分享生成结果。', link: '/pages/citation/citation' },
  { key: 'fav', title: '收藏与历史记录', sub: '如何管理收藏内容和查看使用历史', desc: '期刊、会议与文献都可加入收藏；查询历史会自动记录最近操作，可在“我的”页随时回到收藏与历史。', link: '/pages/favorites/favorites' },
  { key: 'faq', title: '常见问题', sub: '解答使用过程中遇到的常见问题', desc: '指标仅供科研辅助参考，正式投稿请以官方数据库为准；引用格式建议作为初稿，最终以目标期刊作者指南为准。', link: '' },
  { key: 'privacy', title: '隐私说明', sub: '了解我们如何保护您的个人信息', desc: '我们仅保存为完成查询与收藏所必要的信息，不会向第三方出售你的个人数据；可在设置中清理本地缓存。', link: '' }
]

// tabBar 页只能用 switchTab，navigateTo 跳 tab 会被静默拦截
const TAB_PAGES = ['/pages/index/index', '/pages/tools/tools', '/pages/favorites/favorites', '/pages/profile/profile']

Page({
  data: { quick: QUICK, sections: SECTIONS, open: -1 },

  toggle(e) {
    const i = Number(e.currentTarget.dataset.index)
    this.setData({ open: this.data.open === i ? -1 : i })
  },

  goLink(e) {
    const url = e.currentTarget.dataset.url
    if (!url) return
    if (TAB_PAGES.indexOf(url) >= 0) wx.switchTab({ url })
    else wx.navigateTo({ url })
  }
})
