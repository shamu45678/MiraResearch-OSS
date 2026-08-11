# CCF / EI 会议目录导入

## 当前版本：合并版（一个会议一条记录）

- 云数据库集合：`conferences`
- 导入文件：`scripts/out/conference-series-20260712/conferences.import.json`
- 汇总文件：`scripts/out/conference-series-20260712/conference-series-summary.json`
- 记录数：3,703 条（仅活跃会议）
  - EI 届次聚类得到的活跃会议：3,508 条（10,571 条届次并入 `instances`，含年份/届数/ISBN/线上标记）
  - 未能与 EI 届次对应的 CCF 推荐会议：195 条
  - 其中 CCF 与 EI 合并成功：191 条（补充包高/中置信匹配 125 + 届次简称守卫匹配 66）
  - 已剔除非活跃会议簇 2,275 个（EI 最新收录年早于 2024 且不在 CCF 现行推荐目录）
  - 近4届举办信息（`recent_events`）：2,807 个会议命中 Crossref（75.8%），7,838 条届次行带举办地，
    其余按 EI 届次兜底（仅年份/届数）；抓取结果在 `scripts/out/conference-venues-crossref-20260712/venues.jsonl`

合并规则：

- **只收录活跃会议**：EI 最新收录年 ≥ 2024（`ACTIVE_SINCE`）才入目录；CCF 2026 推荐会议不受此限，
  即使其 EI 记录停在 2023 之前也保留。

- EI 届次按「简称 + 规范化标题显著词相似度（阈值 0.55，与单个成员比较）」聚类；阈值偏严，
  宁可同一会议拆两条，也不把共用简称的不同会议（如 ICPE 的 Performance/Power Engineering）并成一条。
- EI 活跃系列的补充信息经 `latest_proceeding_title` 精确锚定到所在簇。
- 近5届工作包的 `series_no` 作为上游系列归属，用于把相似度聚类拆散的同系列届次合并回一簇（547 次合并）；
  仅"被唯一系列认领"的届次行参与合并——被多个系列同时认领的行（如 ACM/SPEC ICPE 的 Companion 卷被
  5 个系列认领）是上游按简称回填的噪声，不作为合并信号。各系列锚点标题一并参与，保证早年届次并进活跃主簇。
- CCF 并入优先用补充包 `ei_matched_latest_proceeding`（高/中置信）；未命中的再用近5届工作包的届次记录，
  且要求届次标题中以独立词形式出现 CCF 简称（防止 PPDP 之类误挂到 PPoPP）。
- 近4届举办信息（`recent_events`：年份/届数/线上标记/举办地）来自 **Crossref 论文集 event 元数据**，
  由 `scripts/fetch-conference-venues-crossref.js` 逐会抓取（断点续跑，日志在输出目录 fetch.log）；
  匹配守卫为"简称以独立词命中 + 标题显著词包含度 ≥0.6"（无简称时 ≥0.75），防止共简称会议串线。
  Crossref 未命中的年份按 EI 届次兜底（source: 'ei'，只有年份/届数）。
  近5届工作包的举办地字段（简称回显/季节词噪声多）已弃用，工作包仅保留系列归属与 CCF 匹配两个结构性用途。
  详情页「会议举办详情」表按 年份/届数/举办形式/举办地 展示，最多 4 行。

重新生成：

```powershell
# 1) 抓取/续传 Crossref 近4届举办信息（约 20—40 分钟，可中断后重跑续传）
node scripts/fetch-conference-venues-crossref.js `
  --catalog "scripts/out/conference-series-20260712/conferences.import.json" `
  --out "scripts/out/conference-venues-crossref-20260712" --concurrency 3

# 2) 重建导入文件
node scripts/build-conference-series.js `
  --raw "<会议目录工作包解压目录>" `
  --supplement "scripts/out/conference-supplement-source-20260711" `
  --events "scripts/out/conference-events-source-20260712" `
  --venues "scripts/out/conference-venues-crossref-20260712/venues.jsonl" `
  --out "scripts/out/conference-series-YYYYMMDD"

# 3) 回归测试（venues 参数可选）
node scripts/conference-series.test.js `
  "<会议目录工作包解压目录>" `
  "scripts/out/conference-supplement-source-20260711" `
  "scripts/out/conference-events-source-20260712" `
  "scripts/out/conference-venues-crossref-20260712/venues.jsonl"
```

导入方式为**整库替换**：先在云开发控制台清空 `conferences` 集合（或删除重建），再导入
`conference-series-20260712/conferences.import.json`（JSON Lines）。合并版 `_id` 与旧版不同，
按 `_id` 更新导入会残留旧记录。旧收藏/历史里的会议 payload 仍按旧字段渲染，前端已做兼容。

---

## 历史版本：分目录版（2026-07-11，已被合并版取代，产物已清理）

以下产物目录已于 2026-07-12 清理，如需复现可用 `build-conference-catalog.js` +
`merge-conference-supplement.js` 从源工作包重建：

- 导入文件：`scripts/out/conference-catalog-20260711/conferences.import.json`
- 汇总文件：`scripts/out/conference-catalog-20260711/conference-catalog-summary.json`
- 记录数：17,911 条
  - CCF 2026 推荐会议：386 条
  - EI 活跃系列索引：3,714 条
  - EI 2020—2026 会议届次：13,811 条

`EI_Current_Book_Series` 未直接导入，因为官方说明指出其中可能包含非会议丛书。

## 重新生成

先把 `CCF_EI_会议目录工作包_20260711.zip` 解压到独立目录，然后运行：

```powershell
node scripts/build-conference-catalog.js `
  --source "<工作包解压目录>" `
  --out "scripts/out/conference-catalog-YYYYMMDD"
```

每次重新生成应使用新的日期目录，不覆盖旧结果。

## 合并 2026-07-11 补充信息

补充工作包可为 CCF 会议和 EI 活跃系列补入主办机构候选、出版商、举办频率、ISSN/eISSN、最新 ISBN-13
及相应的识别依据/置信度。先解压补充工作包，再基于已有目录输出生成新的导入目录：

```powershell
Expand-Archive `
  "$env:USERPROFILE\Downloads\CCF_EI_会议补充信息工作包_20260711.zip" `
  "scripts/out/conference-supplement-source-20260711"

node scripts/merge-conference-supplement.js `
  --base "scripts/out/conference-catalog-20260711/conferences.import.json" `
  --supplement "scripts/out/conference-supplement-source-20260711" `
  --out "scripts/out/conference-catalog-20260711-supplemented-r2"

node scripts/merge-conference-supplement.test.js `
  "scripts/out/conference-catalog-20260711-supplemented-r2"
```

导入补充版时选择 `conference-catalog-20260711-supplemented-r2/conferences.import.json`，冲突处理仍选“按 `_id` 更新”。
补充包中的 `organizer_candidate` 与 `frequency` 分别是候选/推定信息，必须同时保留其
`basis` 与 `confidence` 字段；它们不等同于会议官网确认的主办方或举办频率。

## 云数据库导入

1. 在微信云开发控制台准备集合 `conferences`（合并版导入前先清空旧记录）。
2. 进入集合的“导入”功能，选择对应版本的 `conferences.import.json`。
3. 文件格式选择 JSON Lines；合并版选“插入”（空集合），旧版增量修补选择按 `_id` 更新。
4. 为以下字段建立索引：
   - `title`
   - `abbr`
   - `isbn13`
   - `isbn_list`（合并版）
   - `search_text`
5. 重新上传并部署 `cloudfunctions/journalQuery`，选择“云端安装依赖”。

## 口径

- CCF 等级和 EI 收录是不同维度。合并版把同一会议的两类目录信息放在同一条记录上
  （`in_ccf` / `ei_indexed` / `ccf_rank`），但字段仍各自独立，不互相推断。
- 会议簇由 Compendex `NON-SERIALS` 届次启发式聚类而来，聚类与 CCF 匹配都可能有长尾误差；
  正式核验应回到会议官网与 Engineering Village。
- Source List 表示来源覆盖，不代表某篇具体论文已经完成 Compendex 检索。
- 举办地仅在届次标题明确编码时可提取（多为“线上”），不是完整的历届举办地档案；
  Source List 不提供独立举办地字段。
