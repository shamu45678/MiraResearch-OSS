const tools = require('../../config/tools.js')

const MAIN_TOOL_VIEW = {
  journal: {
    displayDesc: '覆盖期刊与会议目录，快速检索所需信息',
    actionText: '立即查询'
  },
  citation: {
    displayDesc: '参考文献生成与管理，提升写作效率',
    actionText: '开始使用'
  }
}

const COMMON_TOOLS = [
  { id: 'history', title: '查询历史', desc: '查看和管理历史查询记录', path: '/pages/history/history' },
  { id: 'favorite', title: '我的收藏', desc: '管理收藏的期刊与文献', tab: '/pages/favorites/favorites' },
  { id: 'guide', title: '使用说明', desc: '了解功能使用方法与技巧', path: '/pages/guide/guide' },
  { id: 'data', title: '数据来源', desc: '查看数据来源与说明', path: '/pages/dataSource/dataSource' }
]

Page({
  data: {
    mainTools: [],
    commonTools: COMMON_TOOLS
  },

  onLoad() {
    const mainTools = tools
      .filter((item) => item.enabled)
      .map((item) => {
        const view = MAIN_TOOL_VIEW[item.id] || {}
        return {
          ...item,
          displayDesc: view.displayDesc || item.desc,
          actionText: view.actionText || '开始使用'
        }
      })
    this.setData({ mainTools })
  },

  openTool(e) {
    const item = e.currentTarget.dataset.item
    if (!item) return
    if (item.tab) return wx.switchTab({ url: item.tab })
    if (item.path) return wx.navigateTo({ url: item.path })
  },

  onShareAppMessage() {
    return { title: 'MiraResearch · 科研工具箱', path: '/pages/tools/tools' }
  }
})
