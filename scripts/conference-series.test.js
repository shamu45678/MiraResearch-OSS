#!/usr/bin/env node
'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { buildCatalog, parseProceedingTitle, cleanDisplayTitle, titleHasAcronym, norm } = require('./build-conference-series')

const [rawDir, supplementDir, eventsDir, venuesFile] = process.argv.slice(2)
if (!rawDir || !supplementDir || !eventsDir) {
  throw new Error('usage: node scripts/conference-series.test.js <raw-dir> <supplement-dir> <events-dir> [venues.jsonl]')
}

// 标题解析：三种届次标题格式
assert.deepStrictEqual(
  (({ acro, year, base }) => ({ acro, year, base }))(parseProceedingTitle('CC 2026 - Proceedings of the 35th ACM SIGPLAN International Conference on Compiler Construction')),
  { acro: 'CC', year: 2026, base: 'Proceedings of the ACM SIGPLAN International Conference on Compiler Construction' }
)
assert.deepStrictEqual(
  (({ acro, year }) => ({ acro, year }))(parseProceedingTitle('*SEM 2021 - 10th Conference on Lexical and Computational Semantics, Proceedings of the Conference')),
  { acro: '*SEM', year: 2021 }
)
assert.deepStrictEqual(
  (({ acro, year }) => ({ acro, year }))(parseProceedingTitle('Proceedings of the 31st ACM SIGPLAN Annual Symposium on Principles and Practice of Parallel Programming, PPoPP 2026')),
  { acro: 'PPoPP', year: 2026 }
)

// 简称词边界守卫：PPDP 届次不得当作 PPoPP
assert.strictEqual(titleHasAcronym('Proceedings ..., PPoPP 2026', 'PPoPP'), true)
assert.strictEqual(titleHasAcronym('Proceedings of the 27th International Symposium on Principles and Practice of Declarative Programming, PPDP 2025', 'PPoPP'), false)

assert.strictEqual(
  cleanDisplayTitle('CC  - Proceedings of the 30th ACM SIGPLAN International Conference on Compiler Construction', 'CC'),
  'ACM SIGPLAN International Conference on Compiler Construction'
)

const { docs, summary } = buildCatalog(path.resolve(rawDir), path.resolve(supplementDir), path.resolve(eventsDir), venuesFile || '')

assert.strictEqual(summary.input.ei_proceedings, 13817)
assert.strictEqual(summary.input.ei_series, 3715)
assert.strictEqual(summary.input.ccf, 386)
assert.strictEqual(summary.output.total, docs.length)
assert.strictEqual(new Set(docs.map((doc) => doc._id)).size, docs.length)
assert.ok(docs.every((doc) => doc.record_type === 'conference'))
assert.ok(docs.every((doc) => doc.title && doc.search_text && doc.source_note))
assert.ok(docs.every((doc) => doc.catalog_type === undefined))
assert.ok(docs.every((doc) => doc.in_ccf || doc.ei_indexed))
// 只收录活跃会议：非 CCF 记录的 EI 最新收录年必须不早于 2024
assert.ok(docs.every((doc) => doc.in_ccf || doc.latest_indexed_year >= 2024))
assert.ok(summary.output.dropped_inactive_clusters > 2000)
// 全部 EI 系列与 CCF 记录都被吸收：series_attached + shared = 3715，CCF 合并+独立 = 386
assert.strictEqual(summary.merge.series_attached + summary.merge.series_shared_cluster, 3715)
assert.strictEqual(
  summary.merge.ccf_matched_supplement + summary.merge.ccf_matched_events + summary.output.standalone_ccf,
  386
)
// 届次数合理：活跃簇仍保留其 2020—2026 全部届次，只整簇剔除非活跃会议
const instanceTotal = docs.reduce((sum, doc) => sum + doc.instance_count, 0)
assert.ok(instanceTotal <= 13817 && instanceTotal > 8000, `instances=${instanceTotal}`)

// PPoPP：CCF A + EI 合并为一条，且未混入 PPDP 届次
const ppopp = docs.filter((doc) => doc.abbr === 'PPoPP')
assert.strictEqual(ppopp.length, 1)
assert.strictEqual(ppopp[0].in_ccf, true)
assert.strictEqual(ppopp[0].ei_indexed, true)
assert.strictEqual(ppopp[0].ccf_rank, 'A')
assert.ok(ppopp[0].instances.every((instance) => !/declarative programming|PPDP/i.test(instance.title)))

// FAST：合并为一条 CCF A + EI
const fast = docs.filter((doc) => doc.abbr === 'FAST' && doc.in_ccf)
assert.strictEqual(fast.length, 1)
assert.strictEqual(fast[0].ccf_rank, 'A')

// CC（Compiler Construction）：2020—2026 七届聚为一簇（2020 届标题无 ACM SIGPLAN，上游活跃系列漏聚）
const cc = docs.find((doc) => doc.abbr === 'CC' && /Compiler Construction/.test(doc.title))
assert.ok(cc)
assert.ok(cc.instance_count >= 7, `CC instances=${cc.instance_count}`)
assert.deepStrictEqual(cc.indexed_years, [2020, 2021, 2022, 2023, 2024, 2025, 2026])

// ICPE：共用简称的 Performance Engineering 与 Power Engineering 不得并簇
const icpe = docs.filter((doc) => (doc.abbr || '').toUpperCase() === 'ICPE')
assert.ok(icpe.length >= 2)
for (const doc of icpe) {
  const hasPerformance = doc.instances.some((instance) => /Performance/i.test(instance.title))
  const hasPower = doc.instances.some((instance) => /Power Engineering/i.test(instance.title))
  assert.ok(!(hasPerformance && hasPower), `ICPE 簇混入不同会议：${doc.title}`)
}

// *SEM 最新收录停在 2022，属非活跃会议，应被整簇剔除
const sem = docs.filter((doc) => (doc.abbr || '').toUpperCase() === '*SEM')
assert.strictEqual(sem.length, 0)

// 线上/届数：Virtual/Online 届次被标为线上；届数序数被解析；zip 举办地字段已弃用
const allInstances = docs.flatMap((doc) => doc.instances)
assert.ok(allInstances.every((instance) => instance.location === undefined && instance.location_status === undefined))
assert.ok(allInstances.some((instance) => instance.online))
assert.ok(allInstances.filter((instance) => instance.edition).length > 5000)
const ccLatest = cc.instances.find((instance) => instance.year === 2026)
assert.strictEqual(ccLatest.edition, 35)
assert.strictEqual(ccLatest.online, false)

// 近4届举办信息：每条不超过 4 行、按年份倒序；EI 兜底行标 source: 'ei'
for (const doc of docs) {
  assert.ok(Array.isArray(doc.recent_events) && doc.recent_events.length <= 4)
  for (let i = 1; i < doc.recent_events.length; i++) {
    assert.ok(doc.recent_events[i - 1].year > doc.recent_events[i].year)
  }
  for (const event of doc.recent_events) {
    assert.ok(event.source === 'crossref' || event.source === 'ei')
  }
}
if (venuesFile) {
  assert.ok(summary.venues.docs_with_crossref > 1000, `docs_with_crossref=${summary.venues.docs_with_crossref}`)
  assert.ok(summary.venues.recent_event_locations > 3000, `locations=${summary.venues.recent_event_locations}`)
  assert.ok(docs.some((doc) => doc.recent_events.some((event) => event.location)))
}

// 近5届工作包：同一系列(series_no)的届次必须落在同一张卡上，且不因活跃过滤丢失
const eiEventRows = JSON.parse(fs.readFileSync(path.join(path.resolve(eventsDir), 'ei_event_details.json'), 'utf8'))
const docByInstanceTitle = new Map()
for (const doc of docs) {
  for (const instance of doc.instances) docByInstanceTitle.set(norm(instance.title), doc._id)
}
const seriesGroups = new Map()
for (const row of eiEventRows) {
  if (!seriesGroups.has(row.series_no)) seriesGroups.set(row.series_no, [])
  seriesGroups.get(row.series_no).push(row)
}
// 被多个系列同时认领的届次行是上游噪声，不参与"是否拆散"的判定；丢失检查覆盖全部行
const claimCount = new Map()
for (const rows of seriesGroups.values()) {
  for (const key of new Set(rows.map((row) => norm(row.source_title)))) {
    claimCount.set(key, (claimCount.get(key) || 0) + 1)
  }
}
let splitSeries = 0
let lostUniqueRows = 0
let lostMultiRows = 0
for (const rows of seriesGroups.values()) {
  const ids = new Set()
  for (const row of rows) {
    const key = norm(row.source_title)
    const id = docByInstanceTitle.get(key)
    if (!id) {
      if (claimCount.get(key) === 1) lostUniqueRows++
      else lostMultiRows++
    } else if (claimCount.get(key) === 1) {
      ids.add(id)
    }
  }
  if (ids.size > 1) splitSeries++
}
assert.strictEqual(splitSeries, 0, `拆散的系列数=${splitSeries}`)
assert.strictEqual(lostUniqueRows, 0, `丢失的唯一认领届次=${lostUniqueRows}`)
// 多重认领行属于上游简称回填噪声，其所在的非活跃会议被正常剔除即可
assert.ok(lostMultiRows < 1000, `丢失的多重认领届次=${lostMultiRows}`)

// 独立 CCF 条目保持完整目录信息
const standalone = docs.filter((doc) => doc.in_ccf && !doc.ei_indexed)
assert.strictEqual(standalone.length, summary.output.standalone_ccf)
assert.ok(standalone.every((doc) => doc.ccf_rank && doc.ccf_category))

console.log(JSON.stringify({ ok: true, output: summary.output, merge: summary.merge }))
