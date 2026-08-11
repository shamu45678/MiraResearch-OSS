const { call } = require('../../utils/cloud.js')
const { toast } = require('../../utils/util.js')

const CATEGORIES = [
  { label: '功能建议', icon: 'ico-feature' },
  { label: '界面问题', icon: 'ico-screen' },
  { label: '数据问题', icon: 'ico-database' },
  { label: '其他', icon: 'ico-grid' }
]

Page({
  data: {
    categories: CATEGORIES,
    categoryIndex: 0,
    content: '',
    contact: '',
    files: [],
    canUploadMore: true
  },

  updateFiles(files) {
    const nextFiles = files.slice(0, 3)
    this.setData({
      files: nextFiles,
      canUploadMore: nextFiles.length < 3
    })
  },

  selectCategory(e) {
    this.setData({ categoryIndex: Number(e.currentTarget.dataset.index) })
  },

  onContent(e) {
    this.setData({ content: e.detail.value })
  },

  onContact(e) {
    this.setData({ contact: e.detail.value })
  },

  async chooseFile() {
    if (!wx.chooseMedia) return toast('当前基础库暂不支持上传')
    const ok = await this.ensurePrivacy('上传截图')
    if (!ok) return
    wx.chooseMedia({
      count: 3 - this.data.files.length,
      mediaType: ['image'],
      success: (res) => {
        const picked = (res.tempFiles || []).map((f) => f.tempFilePath)
        this.updateFiles(this.data.files.concat(picked))
      }
    })
  },

  async ensurePrivacy(reason) {
    const privacy = this.selectComponent('#privacy')
    if (!privacy || !privacy.request) return true
    return privacy.request({ reason })
  },

  previewFile(e) {
    const url = e.currentTarget.dataset.url
    if (url) wx.previewImage({ current: url, urls: this.data.files })
  },

  removeFile(e) {
    const i = Number(e.currentTarget.dataset.index)
    const files = this.data.files.slice()
    files.splice(i, 1)
    this.updateFiles(files)
  },

  // 截图先传云存储（feedback/ 目录），fileID 随反馈一并落库
  async uploadFiles() {
    const fileIDs = []
    for (let i = 0; i < this.data.files.length; i++) {
      const filePath = this.data.files[i]
      const ext = (filePath.match(/\.(\w+)$/) || [])[1] || 'jpg'
      const { fileID } = await wx.cloud.uploadFile({
        cloudPath: `feedback/${Date.now()}_${i}.${ext}`,
        filePath
      })
      fileIDs.push(fileID)
    }
    return fileIDs
  },

  async submit() {
    const content = this.data.content.trim()
    if (!content) return toast('请先填写反馈内容')
    if (this._submitting) return
    this._submitting = true
    const category = (this.data.categories[this.data.categoryIndex] || {}).label || ''
    try {
      const images = await this.uploadFiles()
      await call('userData', { action: 'addFeedback', category, content, contact: this.data.contact.trim(), images })
      toast('反馈已提交，感谢建议', 'success')
      this.setData({ content: '', contact: '', files: [], categoryIndex: 0, canUploadMore: true })
    } catch (e) {
      toast(e.message || '提交失败，请稍后重试')
    } finally {
      this._submitting = false
    }
  }
})
