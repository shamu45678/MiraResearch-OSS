# scripts · 期刊数据批量导入

把你整理好的**真实期刊数据（CSV）**转换成可直接写入云数据库的 JSONL 产物。零依赖，只需本机有 Node.js（16+，项目用 v22 验证）。

## 一、准备 CSV

复制模板 [journals.template.csv](journals.template.csv)，把示例行替换成你的真实数据。首行必须是表头，列名固定（顺序随意、可缺列）：

| 列 | 说明 | 必填 |
| --- | --- | --- |
| `issn` | 主 ISSN，自动归一化为 `XXXX-XXXX`；可留空并回退到 eISSN | |
| `eissn` | 电子 ISSN；`issn/eissn` 至少一个有效，否则跳过该行 | |
| `title` | 刊名（期刊出版语言的正式刊名，一本期刊只有一个真名） | ✅ |
| `alt_title` | 别名 / 其他语言译名（如中文期刊在 EI 等数据库里的英文转写名），仅参与检索匹配，不作为展示名称 | |
| `abbr` | 常用缩写 | |
| `publisher` | 出版商 | |
| `if_value` | 影响因子（数字）；留空或 `NA`/`-`/`—` 记为 `null` | |
| `if_year` | IF 所属年度 | |
| `jcr_quartile` | `Q1`..`Q4`（大小写随意），其余记为空 | |
| `jcr_category` | JCR 学科类别（含逗号时用英文双引号包裹整格） | |
| `subjects` | 学科标签，多个用 `;` `\|` `、` `，` 任一分隔 | |
| `oa` | 是否开放获取：`true/false`、`1/0`、`是/否`、`y/n` | |
| `jif_5y` | 5 年影响因子（数字）；留空或 `NA`/`-`/`—` 记为 `null` | |
| `jif_rank` | JIF 排名（如 `1/333`） | |
| `category_details` | 各学科分区详情（如 `ONCOLOGY(SCIE):Q1 1/333;MEDICINE(SCIE):Q2 23/336`） | |
| `metrics_by_year` | 按年份指标；可填 JSON 数组，或 `2025:10.2,Q1,1/100,12.3;2024:9.8,Q1,2/98,11.7`，每段依次为 `年份:影响因子,JCR分区,JIF排名,5年影响因子` | |
| `source_note` | 来源标注；留空填默认「数据仅供参考，非官方来源」 | |

> ⚠️ 合规：影响因子 / JCR 分区为受版权约束的商业数据。请只导入你**已获授权或公开可见**的数值；前端所有指标处已标注「仅供参考、非官方来源」。

## 二、运行转换

```bash
# 默认转换 scripts/journals.template.csv
node scripts/import-journals.js

# 指定你自己的 CSV
node scripts/import-journals.js path/to/your.csv

# 指定输出目录（默认 scripts/out）
node scripts/import-journals.js your.csv --out scripts/out
```

产物（`scripts/out/`，已在 .gitignore 内）：

- **`journals.import.json`** —— 换行分隔 JSON（每行一条、含 `_id`），用于导入云数据库。
- **`seedData.js`** —— 脚本兼容产物；当前小程序运行路径不再使用 seed 数据。

非法行会被跳过并在终端列出警告，不影响其余记录。

## 三、写入云数据库

云开发控制台 → 数据库 → `journals` 集合 → 「导入」→ 选 `journals.import.json`。
冲突处理建议选「更新已有记录」——文档以 `_id`（= 主 ISSN）寻址，可幂等覆盖、反复重灌。
导入后，期刊页的刊名模糊 / ISSN 精确查询即时生效。

## 四、合并 EI Compendex 目录

若已准备好 `scripts/out/ei-compendex/ei_compendex_journals_052026.csv`，可运行：

```bash
node scripts/merge-ei-journals.js
```

脚本会先备份当前 `scripts/out/journals.import.json`，再按 ISSN/eISSN 优先、刊名兜底的规则合并 EI 目录：已存在的 JCR 记录只补 `ei: true` 与 EI 来源字段，缺失的 EI-only 期刊新增到导入集。

## 五、国内期刊目录抓取与合并

```bash
python -X utf8 scripts/fetch-domestic-journal-indexes.py   # 抓取/解析各目录 → scripts/out/domestic-indexes/
node scripts/merge-domestic-indexes.js                      # 合并进 journals.import.json（自动备份）
```

当前覆盖五个目录：北大核心 2023、CSSCI 2025-2026、CSCD 2025-2026、中国科技核心（科技统计源）2025 学术卷、AMI 综合评价 2022（老牌刊/新刊/外文刊，含主办单位与顶级—入库五级等级）。原始 PDF 及 sha256 记录在 `scripts/out/domestic-indexes/metadata.json`；解析器对行数、序号连续性、等级分布做硬校验，源数据变更会直接报错。

注意：

- AMI 外文刊的「中文刊名」仅存进 `domestic_indexes[].title_cn` 供参考，**不参与**刊名匹配（预公布版存在中文名标错的情况）。
- 仅由 AMI / 中国科技核心引入、且没有 JCR/WoS、EI、北核、CSSCI、CSCD 证据的期刊会被跳过；已在导入集中的同类记录可用 `node scripts/merge-domestic-indexes.js --prune-weak-only` 清理。
- 合并按 `domestic_indexes[].code` 幂等 upsert，可重复执行；每次运行前自动生成 `journals.import.pre-domestic-*.json` 备份。
- 合并只改本地导入文件，需按「三、写入云数据库」手动导入后小程序才生效。

## 六、期刊封面图

批量封面原图集中保存在 `scripts/out/journal-covers/`，不要放进小程序包。小程序运行时应使用压缩后的云端缩略图：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-journal-cover-thumbnails.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\upload-cloud-assets.ps1 -BaseUrl "https://你的云托管域名"
```

第一条会生成 `scripts/out/journal-covers-mini/`，默认把封面缩到 `320x426` 以内；第二条默认上传这个小图目录到云端 `images/journals/`。小程序包已在 `project.config.json` 忽略 `images/journals`，详情页只按 ISSN 请求当前一本期刊的封面，避免首包和首屏被批量封面拖慢。

## 七、脚本与产物约定

- 根目录中的数据脚本保留稳定入口名称；带日期的脚本属于可追溯的一次性迁移或补数任务，不在未核对输入/输出依赖时随意移动。
- `scripts/out/` 统一承载下载原件、中间数据、导入文件、报告和运行前快照，并由 Git 忽略。
- `scripts/out/journals.import.json`、当前会议导入目录、原始封面和外部数据源可能无法低成本重建，工作区清理默认保留。
- 浏览器 profile、smoke 临时目录、部署构建产物和 `node_modules/` 由 `scripts/maintenance/clean-workspace.ps1` 定向清理，避免使用覆盖整个 `scripts/out/` 的删除命令。
