#!/usr/bin/env node
/**
 * import-journals.js —— 期刊对照表「批量导入」转换脚本（零依赖）
 * ------------------------------------------------------------------
 * 用途：把你整理好的真实期刊数据（CSV）转换成可直接导入云数据库的产物：
 *
 *   1) out/journals.import.json  —— 换行分隔 JSON（JSON Lines），每行一条文档、含 _id。
 *      → 微信云开发控制台 → 数据库 → journals 集合 → 「导入」选此文件即可整批写入。
 *
 *   2) out/seedData.js           —— 兼容旧流程的生成产物；当前运行路径不再使用 seed 数据。
 *
 * 用法：
 *   node scripts/import-journals.js [csv路径] [--out 目录]
 *
 *   csv路径        默认 scripts/journals.template.csv
 *   --out 目录     产物输出目录，默认 scripts/out
 *   --write-seed   已停用：请改用 journals.import.json 在云开发控制台导入。
 *
 * CSV 列（首行必须是表头，列名固定，顺序随意，缺列按空处理）：
 *   issn,eissn,title,alt_title,abbr,publisher,if_value,if_year,
 *   jcr_quartile,jcr_category,subjects,oa,
 *   jif_5y,jif_rank,category_details,metrics_by_year,source_note
 *
 *   - title 必填；issn / eissn 至少一个可归一化为 XXXX-XXXX，否则跳过该行。
 *   - if_value / if_year：留空或 NA/-/— 记为 null。
 *   - jcr_quartile：Q1..Q4（大小写随意），其余记为 ''。
 *   - subjects：可用 ; ｜ | 、 ， 分隔多个学科标签。
 *   - metrics_by_year：可填 JSON 数组，或 2025:10.2,Q1,1/100,12.3;2024:9.8,Q1,2/98,11.7。
 *   - oa：true/false、1/0、是/否、y/n 皆可。
 *   - source_note：留空则填默认「数据仅供参考，非官方来源」。
 */
'use strict'

const fs = require('fs')
const path = require('path')

const DEFAULT_NOTE = '数据仅供参考，非官方来源'
const FIELDS = [
  'issn', 'eissn', 'title', 'alt_title', 'abbr', 'publisher',
  'if_value', 'if_year', 'jcr_quartile', 'jcr_category',
  'subjects', 'oa', 'jif_5y', 'jif_rank',
  'category_details', 'metrics_by_year', 'source_note'
]

/* ---------- 1. 解析命令行参数 ---------- */
function parseArgs(argv) {
  const opts = { csv: null, out: null, writeSeedRequested: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--write-seed') opts.writeSeedRequested = true
    else if (a === '--out') opts.out = argv[++i]
    else if (!a.startsWith('--') && !opts.csv) opts.csv = a
  }
  return opts
}

/* ---------- 2. 健壮的 CSV 解析（处理引号/转义/逗号/换行/BOM） ---------- */
function parseCSV(text) {
  text = text.replace(/^﻿/, '') // 去 BOM
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } // 转义双引号
        else inQuotes = false
      } else field += c
    } else if (c === '"') {
      inQuotes = true
    } else if (c === ',') {
      row.push(field); field = ''
    } else if (c === '\r') {
      // 忽略，等待 \n
    } else if (c === '\n') {
      row.push(field); field = ''
      rows.push(row); row = []
    } else field += c
  }
  // 收尾最后一行（无换行结尾时）
  if (field.length || row.length) { row.push(field); rows.push(row) }
  // 丢弃完全空白行
  return rows.filter((r) => r.some((v) => String(v).trim() !== ''))
}

/* ---------- 3. 字段归一化 ---------- */
function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  if (!/^\d{7}[\dX]$/.test(raw)) return null
  return raw.slice(0, 4) + '-' + raw.slice(4)
}
function toNumberOrNull(v) {
  const s = String(v == null ? '' : v).trim()
  if (s === '' || /^(na|n\/a|-|—|null)$/i.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
function toQuartile(v) {
  const s = String(v || '').trim().toUpperCase()
  return /^Q[1-4]$/.test(s) ? s : ''
}
function toBool(v) {
  const s = String(v || '').trim().toLowerCase()
  return ['true', '1', 'y', 'yes', '是', 't', 'oa'].includes(s)
}
function toSubjects(v) {
  return String(v || '')
    .split(/[;｜|、，]/)
    .map((s) => s.trim())
    .filter(Boolean)
}
function normalizeMetric(item) {
  if (!item || typeof item !== 'object') return null
  const year = toNumberOrNull(item.year || item.if_year || item.data_year)
  const ifValue = toNumberOrNull(item.if_value !== undefined ? item.if_value : (item.jif || item.ifv))
  const jif5 = toNumberOrNull(item.jif_5y || item.jif5 || item.five_year_if)
  const q = toQuartile(item.jcr_quartile || item.quartile)
  const rank = String(item.jif_rank || item.rank || '').trim()
  if (year === null && ifValue === null && jif5 === null && !q && !rank) return null
  return { year, if_value: ifValue, jcr_quartile: q, jif_rank: rank, jif_5y: jif5 }
}
function toMetricsByYear(v) {
  const s = String(v || '').trim()
  if (!s) return []
  try {
    const parsed = JSON.parse(s)
    if (Array.isArray(parsed)) return parsed.map(normalizeMetric).filter(Boolean)
  } catch (e) {}
  return s.split(/[;；|｜]/).map((part) => {
    const pair = part.split(':')
    if (pair.length < 2) return null
    const vals = pair.slice(1).join(':').split(/[,，]/).map((x) => x.trim())
    return normalizeMetric({
      year: pair[0].trim(),
      if_value: vals[0],
      jcr_quartile: vals[1],
      jif_rank: vals[2],
      jif_5y: vals[3]
    })
  }).filter(Boolean)
}

/* ---------- 4. CSV 行 -> 文档 ---------- */
function buildDocs(rows, warnings) {
  const header = rows[0].map((h) => String(h).trim().toLowerCase())
  const idx = {}
  FIELDS.forEach((f) => { idx[f] = header.indexOf(f) })
  if (idx.title === -1 || (idx.issn === -1 && idx.eissn === -1)) {
    throw new Error('CSV 表头缺少必需列 title 或 issn/eissn；实际表头：' + header.join(','))
  }

  const cell = (r, f) => (idx[f] >= 0 ? (r[idx[f]] || '').trim() : '')
  const byId = new Map()

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    const lineNo = i + 1
    const issnNorm = normIssn(cell(r, 'issn'))
    const eissnNorm = normIssn(cell(r, 'eissn'))
    const primaryId = issnNorm || eissnNorm
    const title = cell(r, 'title')
    if (!primaryId) { warnings.push(`第 ${lineNo} 行：ISSN/eISSN「${cell(r, 'issn') || cell(r, 'eissn')}」非法，已跳过`); continue }
    if (!title) { warnings.push(`第 ${lineNo} 行：缺少 title，已跳过`); continue }

    const doc = {
      _id: primaryId,
      issn: issnNorm || '',
      eissn: eissnNorm || '',
      title,
      alt_title: cell(r, 'alt_title'),
      abbr: cell(r, 'abbr'),
      publisher: cell(r, 'publisher'),
      if_value: toNumberOrNull(cell(r, 'if_value')),
      if_year: toNumberOrNull(cell(r, 'if_year')),
      jcr_quartile: toQuartile(cell(r, 'jcr_quartile')),
      jcr_category: cell(r, 'jcr_category'),
      subjects: toSubjects(cell(r, 'subjects')),
      oa: toBool(cell(r, 'oa')),
      jif_5y: toNumberOrNull(cell(r, 'jif_5y')),
      jif_rank: cell(r, 'jif_rank'),
      category_details: cell(r, 'category_details'),
      metrics_by_year: toMetricsByYear(cell(r, 'metrics_by_year')),
      source_note: cell(r, 'source_note') || DEFAULT_NOTE,
      updated_at: Date.now()
    }
    if (byId.has(primaryId)) warnings.push(`第 ${lineNo} 行：ISSN/eISSN ${primaryId} 重复，后者覆盖前者`)
    byId.set(primaryId, doc)
  }
  return [...byId.values()]
}

/* ---------- 5. 生成 seedData.js 文本 ---------- */
function renderSeedFile(docs) {
  // 兼容旧流程：SEED 不含 _id / updated_at；当前运行路径不再使用 seed 数据。
  const seed = docs.map(({ _id, updated_at, ...rest }) => rest)
  const body = seed.map((d) => '  ' + JSON.stringify(d)).join(',\n')
  return `// seedData.js —— 由 scripts/import-journals.js 从 CSV 生成（真实数据）
// 合规：影响因子 / JCR 分区为受版权约束的商业数据，请确保你导入的是已获授权或公开可见的数值。
// 前端统一标注「数据仅供参考，非官方来源」。
const NOTE = ${JSON.stringify(DEFAULT_NOTE)}

const SEED = [
${body}
]

module.exports = { SEED, NOTE }
`
}

/* ---------- 6. 主流程 ---------- */
function main() {
  const opts = parseArgs(process.argv.slice(2))
  const repoRoot = path.resolve(__dirname, '..')
  const csvPath = path.resolve(opts.csv || path.join(__dirname, 'journals.template.csv'))
  const outDir = path.resolve(opts.out || path.join(__dirname, 'out'))

  if (!fs.existsSync(csvPath)) {
    console.error(`✗ 找不到 CSV 文件：${csvPath}`)
    process.exit(1)
  }

  const text = fs.readFileSync(csvPath, 'utf8')
  const rows = parseCSV(text)
  if (rows.length < 2) {
    console.error('✗ CSV 内容为空或只有表头')
    process.exit(1)
  }

  const warnings = []
  const docs = buildDocs(rows, warnings)
  if (!docs.length) {
    console.error('✗ 没有任何有效记录可导出，请检查 CSV 内容')
    if (warnings.length) console.error(warnings.map((w) => '  · ' + w).join('\n'))
    process.exit(1)
  }

  fs.mkdirSync(outDir, { recursive: true })

  // 产物 1：JSON Lines（云开发控制台导入）
  const jsonl = docs.map((d) => JSON.stringify(d)).join('\n') + '\n'
  const jsonlPath = path.join(outDir, 'journals.import.json')
  fs.writeFileSync(jsonlPath, jsonl, 'utf8')

  // 产物 2：seedData.js（兼容旧流程；当前运行路径不再使用 seed 数据）
  const seedText = renderSeedFile(docs)
  const seedOutPath = path.join(outDir, 'seedData.js')
  fs.writeFileSync(seedOutPath, seedText, 'utf8')

  /* ---------- 输出报告 ---------- */
  console.log('—— MiraResearch 期刊数据导入转换 ——')
  console.log(`源文件：${path.relative(repoRoot, csvPath)}`)
  console.log(`有效记录：${docs.length} 条`)
  if (warnings.length) {
    console.log(`警告 ${warnings.length} 条：`)
    warnings.forEach((w) => console.log('  · ' + w))
  }
  console.log('')
  console.log('产物：')
  console.log(`  1) ${path.relative(repoRoot, jsonlPath)}   （云开发控制台「导入」用）`)
  console.log(`  2) ${path.relative(repoRoot, seedOutPath)}   （兼容旧流程；当前运行路径不使用）`)
  if (opts.writeSeedRequested) {
    console.log('  ! --write-seed 已停用：未写入 cloudfunctions/journalQuery/seedData.js')
  }
  console.log('')
  console.log('下一步：')
  console.log('  控制台导入：云开发控制台 → 数据库 → journals 集合 → 导入 → 选 journals.import.json')
  console.log('  （冲突处理建议选「更新已有记录」；按 _id 幂等覆盖）')
}

if (require.main === module) main()

module.exports = { buildDocs, parseCSV }
