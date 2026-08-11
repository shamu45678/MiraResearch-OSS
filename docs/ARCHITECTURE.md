# MiraResearch 架构与扩展指南

## 1. 分层

```
前端层 (miniprogram/pages)        信息查询页 · 引用生成页 · 收藏/历史 · 个人中心
        │  统一经 utils/cloud.js 调用，前端不直连任何第三方接口
        ▼
服务层 (cloudfunctions)           journalQuery · citationEngine · userData
        │  云函数内访问外部 API（CrossRef）与云数据库
        ▼
数据层                            云数据库(journals/conferences/favorites/history) · CSL 样式资源 · 用户数据
外部数据源                        CrossRef（DOI→元数据）· CCF 推荐目录 · Compendex Source List · （预留）OpenAlex/DOAJ 等开放数据
```

设计原则：
- **前端只认信封**：所有云函数统一返回 `{ success, data | error }`，由 `utils/cloud.js` 解包。
- **外部调用全部下沉到云函数**：规避小程序 request 合法域名白名单限制，密钥/邮箱等也只存于云端。
- **数据驱动首页**：首页不硬编码工具，读取 `config/tools.js` 渲染，新增工具零改动首页。

## 2. 核心引擎为何不需重构

| 引擎 | 稳定契约 | 扩展点 |
| --- | --- | --- |
| citationEngine | `action: 'styles' / 'format'`；输入 DOI/标题/BibTeX/RIS | 新增引用样式：放一个 `.csl` 到 `styles/`，在 `config.js` 的 `STYLES` 加一行 |
| journalQuery | `action: 'search' / 'get' / 'subjects' / 'stats'` | 新增期刊字段：扩 `journals` 集合导入字段，查询逻辑不变；`initSeed` 已停用 |
| userData | 通用收藏/历史/资料，按 `kind` 区分业务 | 新工具直接复用：`addFavorite/addHistory` 传不同 `kind` 即可 |

**收藏/历史是通用能力**：任何新工具都能用 `kind`（如 `'venue'`）落库，无需新建用户数据云函数。

## 3. 新增一个工具：完整示例（以「投稿推荐」为例）

### 3.1 注册工具
[miniprogram/config/tools.js](../miniprogram/config/tools.js) 追加：
```js
{ id: 'venue', name: '投稿推荐', desc: '按摘要推荐目标期刊', icon: '🎯',
  path: '/pages/venue/venue', tags: ['规划中'], enabled: true }
```

### 3.2 新建页面
新建 `miniprogram/pages/venue/venue.{js,json,wxml,wxss}`，并在 `app.json` 的 `pages` 增加 `"pages/venue/venue"`。页面里调用：
```js
const { call } = require('../../utils/cloud.js')
const data = await call('venueService', { action: 'recommend', abstract })
```

### 3.3 新建云函数
新建 `cloudfunctions/venueService/`（`index.js` + `package.json`，含 `wx-server-sdk`），沿用统一信封：
```js
exports.main = async (event) => {
  try { /* ... */ return { success: true, data } }
  catch (e) { return { success: false, error: e.message } }
}
```
右键上传并部署即可。**citationEngine / journalQuery / 既有页面均不需改动。**

### 3.4 收藏/历史复用
```js
await call('userData', { action: 'addFavorite', kind: 'venue', key, title, summary, payload })
```
收藏页已按 `kind` 通用渲染，新增 `KIND_LABEL` 一行即可显示中文标签。

## 4. 约定速查

- 云函数返回信封：`{ success: true, data }` / `{ success: false, error }`
- 云函数初始化：`cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })`
- 用户主键：云函数内 `cloud.getWXContext().OPENID`
- 引用样式 id 即 CSL template 名，与 `styles/<file>.csl` 一一对应
- 期刊卡片 / 期刊详情页的构造方式（字段→装饰 helper→渲染分支、国内刊/外文刊差异）：见 [journal-card-and-detail.md](./journal-card-and-detail.md)
