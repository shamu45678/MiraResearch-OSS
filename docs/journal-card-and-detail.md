# 期刊卡片与期刊详情页的构造方式

本文说明「期刊搜索结果卡片」与「期刊详情页」这两块 UI 是怎么从云库的一条期刊记录构造出来的：数据从哪来、经哪些 helper 变成视图模型、WXML 怎么渲染、国内刊/外文刊分支怎么走。改这两处 UI 前先读本文；配套的配色/交互约定见 [.claude/rules/miniprogram-design.md](../.claude/rules/miniprogram-design.md)。

## 0. 三处并行构造，共用一套字段

同一条期刊记录会在三个地方被"装饰"成视图模型，**各自维护一份几乎同名的 helper**：

| 位置 | 文件 | 用途 |
| --- | --- | --- |
| 期刊搜索结果卡片 | [journal.js](../miniprogram/pages/journal/journal.js) `_decorate` + [journal.wxml](../miniprogram/pages/journal/journal.wxml) `.journal-card` | 搜索页列表卡 |
| 期刊详情页 | [journalDetail.js](../miniprogram/pages/journalDetail/journalDetail.js) `_decorate` + [journalDetail.wxml](../miniprogram/pages/journalDetail/journalDetail.wxml) | 点开某刊的详情 |
| 历史 / 收藏记录卡 | [recordCards.js](../miniprogram/utils/recordCards.js) `decorateJournal` / `applyJournalMeta` | 历史、收藏页里的期刊条目 |

三处的 `displaySubjects` / `buildSubjectTags` / `domesticClassValue` / `buildDomesticTags` / `isEiJournal` / `DOMESTIC_TAGS` 基本是复制粘贴的同名实现。**改一处务必同步核对另两处**，尤其注意第 5 节记录的那一处刻意差异。

数据一律经 [utils/cloud.js](../miniprogram/utils/cloud.js) 调云函数 `journalQuery` 取得，前端不直连任何外部接口（见 [ARCHITECTURE.md](./ARCHITECTURE.md)）。

## 1. 期刊记录的关键字段（云库 `journals`）

装饰逻辑读取的字段（以 `心理学报` 为例，非全部）：

- **标识**：`title`、`abbr`、`alt_title`、`issn`、`eissn`、`_id`
- **JCR 指标**：`if_value`、`if_year`、`jcr_quartile`、`jcr_category`、`jif_5y`、`jif_rank`、`category_details`（形如 `"PSYCHOLOGY, MULTIDISCIPLINARY(ESCI):Q2 96/222"`）、`metrics_by_year[]`（每年 `{year, if_value, jcr_quartile, jif_rank, jif_5y}`）、`subjects[]`
- **开放获取**：`oa`、`oa_percent`
- **EI**：`ei`、`ei_compendex{subjects[]}`、`ei_subjects[]`
- **国内收录**：`category`（国内刊为 `"中文期刊"`）、`domestic`、`domestic_index_labels[]`、`domestic_indexes[]`（每条 `{code, label, version, category|subject, library, ...}`，`code ∈ {pku_core, cssci, cscd, cstpcd, ami}`）、`domestic_classifications{ <code>: {label, categories[]} }`、`domestic_subjects[]`
- **主办信息**：`publisher`、`supervisor|supervising_unit|competent_authority`、`sponsor|organizer|host_unit`
- **其他**：`data_source`、`source_note`、`updated`

> 国内刊入库时 `merge-domestic-indexes.js` 会把 `subjects` 覆盖成国内学科（原 JCR 学科转存 `international_subjects`），并生成 `domestic_classifications`。所以"学科"要按 `jcr_category` 与 `domestic_classifications` 分别取，不能只看 `subjects`。主管单位目前无数据源，多数刊该字段为空（展示为 `-`）。

## 2. 公共 helper（学科与标签的来源）

- **`displaySubjects(j)`**：优先取非 EI 的 `jcr_category`；否则取 `subjects` 里前 2 个非 EI 项。EI 学科靠 `eiSubjectKeys`（`ei_subjects` + `ei_compendex.subjects`）排除。
- **`domesticClassValue(j, code)`**：先取 `domestic_classifications[code].categories[0]`；没有则从 `domestic_indexes` 里该 code 的**最新 version**（`version` 中首个四位年份最大）取一项——`pku_core`→`category`，`cssci`→`subject||category`，`cscd`→`category||subject||library`。
- **`buildSubjectTags(j)`**（学科 chip，去重）：`jcr_category`(tone `subject-jcr`) → `pku_core`(tone `subject-pku`) → `cssci`(tone `subject-cssci`)。
- **`buildDomesticTags(j)`**：遍历 `domestic_indexes` 映射到 `DOMESTIC_TAGS`（北核/CSSCI/CSCD/科技核心/AMI，紫色系 tone），去重。
- **`isDomesticJournal(j, domesticTags)`**：`category==='中文期刊'` 或 `subjects` 含 `中文期刊` 或有 `domestic_index_labels` / `domesticTags` / `domestic_indexes` 任一即为国内刊。详情页额外加"标题含中文"兜底。

## 3. 期刊搜索结果卡片

### 3.1 数据流

`search()` → `fetchAllJournals`（一次拉云端排序后的前 200 条，前端分页/多选筛选）→ `_decorate(list)` 生成视图模型 → `applyFilter` 过滤排序 → `pagedList` 渲染。点击卡片 `goDetail`：把整条记录塞进 `getApp().globalData.journalDetail` 后跳详情页（详情页优先用它，免二次请求）。

### 3.2 `_decorate` 产出的卡片字段（[journal.js](../miniprogram/pages/journal/journal.js) `_decorate`）

- `title`（`cleanJournalTitle`）、`abbrUp`、`issn`/`eissn`、`oa`、`journalKey`
- `subjectsAll`/`subjects`：供「学科领域」多选筛选用（大小写不敏感匹配）
- `subjectTags`：见 `buildSubjectTags`
- `metricTags`：见 `buildMetricTags`

### 3.3 `buildMetricTags`（指标 chip 顺序）

`IF x`(orange，`if_value` 存在时) → `JCR Qx`(blue，**只要 `jcr_quartile` 存在就加**) → 国内收录 chip（紫色系） → `EI`(gray)。

### 3.4 渲染（[journal.wxml](../miniprogram/pages/journal/journal.wxml) `.journal-card`）

标题 → `subjectTags` 学科 chip + `OA` chip → `ISSN`/`eISSN` → `metricTags` 指标 chip。整卡 `bindtap="goDetail"`。

## 4. 期刊详情页

### 4.1 数据流（[journalDetail.js](../miniprogram/pages/journalDetail/journalDetail.js) `onLoad`）

优先用 `globalData.journalDetail`（刚从卡片带过来的整条记录）；否则按 `issn` / `id` 调 `journalQuery action:'get'`，`get` 落空且非 issn 时再 `action:'search'` 兜底一次。拿到原始记录后 `_decorate` 成视图模型，`_years` 生成历年表。

### 4.2 `_decorate` 关键字段

- 头部：`title`、`abbrUp`、`categoryLabel`（非「中文期刊」的 `category`，否则「学术期刊」）、`domesticTags`、`indexLabel`、`publisherText`、`supervisorText`、`sponsorText`
- `isDomesticJournal`：与 recordCards 对齐（第 2 节），决定头部与分支走向
- 学科分类详情三件套：
  - `categoryDetails`：解析 `category_details` 字符串为 `{name, edition, quartile}`（外文刊用；`edition` 即 SCIE/ESCI/SSCI）
  - `domesticCategoryDetails`：国内目录分类 `{source, name}`（北核/CSSCI/科技核心/AMI；每目录只取最新版，CSCD 不出学科）
  - `categoryDetailsAll`：`mergeCategoryDetails` 把 **JCR 行排前**（来源取 `category_details` 括号内的子库版本 `SCIE/SSCI/ESCI/AHCI`，与外文刊一致，不标笼统的「JCR」；右侧带分区）、国内目录排后，合成一张表（国内刊用）

### 4.3 布局分支（[journalDetail.wxml](../miniprogram/pages/journalDetail/journalDetail.wxml)）

- **头部 meta**：`isDomesticJournal` → 显示「主管单位 / 主办单位」；否则显示「出版商 / 期刊缩写」。
- **影响因子与分区（历年表）**：`!isDomesticJournal || years.length` 时显示——即**外文刊恒显示，国内刊只要有 JCR 年份数据也显示**。`years` 来自 `metrics_by_year`，为空时用单条 `if_value/jcr_quartile/jif_5y` 兜底一行；仍为空则国内刊不出此表（不留空表格）。
- **学科分类详情**：外文刊渲染 `categoryDetails`（右侧显示分区，左下 `edition` 徽标）；国内刊渲染 `categoryDetailsAll`（左下来源标 `SCIE/ESCI` 等子库版本 + `北核/CSSCI`，仅 JCR 行右侧带分区）。

## 5. ⚠️ 已知差异：国内刊的 JCR chip

搜索卡与历史/收藏卡对"国内刊是否显示 `JCR Qx` chip"处理**不同**，这是刻意保留的现状，不是 bug：

- 搜索页 [journal.js](../miniprogram/pages/journal/journal.js) `buildMetricTags`：`if (quartile) …` —— **国内刊也显示 JCR chip**（如 心理学报 卡片同时有 `JCR Q2` 和 北核/CSSCI/CSCD）。
- 历史/收藏 [recordCards.js](../miniprogram/utils/recordCards.js) `buildJournalMetricTags`：`if (quartile && !domestic) …` —— **国内刊隐藏 JCR chip**，只留国内收录标签。

改任一处的 chip 逻辑时，先确认是否要一并同步另一处。

## 6. tone → 样式 速查

chip 的 `tone` 决定底色，样式定义在各页 WXSS 与全局样式：

- 学科 chip：`subject-jcr`（橙）、`subject-pku` / `subject-cssci`（紫）
- 指标 chip：`orange`(IF)、`blue`(JCR)、`gray`(EI)、`green`(OA)
- 国内收录：`purple-light`(北核)、`purple`(CSSCI)、`purple-deep`(CSCD)、`purple-deeper`(科技核心)、`purple-deepest`(AMI)

新增 tone 必须在对应 WXSS 补 class；配色规则见 [miniprogram-design.md](../.claude/rules/miniprogram-design.md)。
