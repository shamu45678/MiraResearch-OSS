// config.js —— citationEngine 配置
//
// STYLES：内置引用样式列表（可扩展核心）。
//   新增一种格式：把 .csl 文件放进 styles/，在此追加一项即可，引擎与前端自动识别。
//   file 为 styles/ 下的文件名；lang 为该样式默认渲染语言（zh-CN / en-US）。
//
// 注意：仓库根目录已无独立 vancouver.csl，CSL 项目将 Vancouver 衍生样式的
//       independent-parent 指向 NLM 顺序制，故此处以 NLM/Vancouver 顺序制作为 Vancouver。
module.exports = {
  // CrossRef 礼貌池邮箱（README「需手动配置项」）。可被前端 event.mailto 覆盖。
  DEFAULT_MAILTO: '',

  STYLES: [
    { id: 'gb-t-7714-2015-numeric',     name: 'GB/T 7714-2015（顺序编码制）', file: 'gb-t-7714-2015-numeric.csl',     lang: 'zh-CN' },
    { id: 'gb-t-7714-2015-author-date', name: 'GB/T 7714-2015（著者-出版年制）', file: 'gb-t-7714-2015-author-date.csl', lang: 'zh-CN' },
    { id: 'apa',                        name: 'APA 7th',                       file: 'apa.csl',                        lang: 'en-US' },
    { id: 'mla',                        name: 'MLA 9th',                       file: 'modern-language-association.csl', lang: 'en-US' },
    { id: 'ieee',                       name: 'IEEE',                          file: 'ieee.csl',                       lang: 'en-US' },
    { id: 'chicago-author-date',        name: 'Chicago（著者-出版年）',         file: 'chicago-author-date.csl',        lang: 'en-US' },
    { id: 'vancouver',                  name: 'Vancouver（NLM 顺序制）',        file: 'vancouver.csl',                  lang: 'en-US' }
  ],

  // citeproc 需要的语言包
  LOCALES: ['en-US', 'zh-CN']
}
