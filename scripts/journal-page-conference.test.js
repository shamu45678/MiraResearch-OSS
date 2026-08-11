#!/usr/bin/env node
'use strict'

const assert = require('assert')

let page
let navigatedTo
global.Page = (config) => { page = config }
global.getApp = () => ({ globalData: {} })
global.wx = {
  navigateTo(options) { navigatedTo = options.url }
}

require('../miniprogram/pages/journal/journal')
assert.ok(page)

const decorated = page._decorate([{
  _id: 'conf-fast',
  record_type: 'conference',
  catalog_type: 'ccf',
  title: 'USENIX Conference on File and Storage Technologies',
  abbr: 'FAST',
  isbn13: '978-1-23456-789-0',
  ccf_rank: 'A',
  ccf_category: '计算机体系结构/并行与分布计算/存储系统',
  source_note: 'CCF test record'
}])

assert.strictEqual(decorated.length, 1)
assert.strictEqual(decorated[0].isConference, true)
assert.strictEqual(decorated[0].metricTags[0].text, 'CCF A')
assert.strictEqual(decorated[0].metricTags[0].tone, 'ccf-rank')
assert.strictEqual(decorated[0].metaLeftLabel, 'ISBN')
assert.strictEqual(decorated[0].metaLeftValue, '978-1-23456-789-0')
assert.strictEqual(decorated[0].metaRightLabel, undefined)
assert.strictEqual(decorated[0].subjectTags[0].text, '计算机体系结构/并行与分布计算/存储系统')
assert.strictEqual(decorated[0].subjectTags[0].tone, 'subject-jcr')
assert.ok(!decorated[0].metricTags.some((tag) => /推荐会议|活跃系列|会议届次/.test(tag.text)))

page.goDetail({ currentTarget: { dataset: { item: decorated[0] } } })
assert.ok(navigatedTo)
assert.ok(navigatedTo.startsWith('/pages/conferenceDetail/conferenceDetail?id=conf-fast'))

const ei = page._decorate([{
  _id: 'conf-ei',
  record_type: 'conference',
  catalog_type: 'ei_series',
  title: 'EI test record',
  subjects: ['Computer Science'],
  isbn13: '978-0-98765-432-1',
  latest_indexed_year: 2026
}])[0]
assert.strictEqual(ei.subjectTags.length, 0)
assert.deepStrictEqual(ei.metricTags, [{ text: 'EI', tone: 'gray' }])
assert.strictEqual(ei.metaLeftLabel, 'ISBN')
assert.strictEqual(ei.metaLeftValue, '978-0-98765-432-1')
assert.strictEqual(ei.metaRightLabel, undefined)

// EI-only 期刊的 subjects/jcr_category 均来自 Compendex，不作为学科分类展示。
const eiOnlyJournal = page._decorate([{
  _id: '2332-7685',
  title: 'IEEE Life Sciences Letters',
  issn: '2332-7685',
  jcr_category: 'Biochemistry, Genetics and Molecular Biology (all)',
  subjects: ['Biochemistry, Genetics and Molecular Biology (all)'],
  ei: true,
  ei_subjects: ['Biochemistry, Genetics and Molecular Biology (all)']
}])[0]
assert.deepStrictEqual(eiOnlyJournal.subjects, [])
assert.deepStrictEqual(eiOnlyJournal.subjectTags, [])
assert.ok(eiOnlyJournal.metricTags.some((tag) => tag.text === 'EI'))

const { decorateRecords } = require('../miniprogram/utils/recordCards')
const savedEiOnlyJournal = decorateRecords([{
  _id: 'fav-ei-journal',
  kind: 'journal',
  title: 'IEEE Life Sciences Letters',
  payload: { journal: eiOnlyJournal },
  created_at: 0
}])[0]
assert.deepStrictEqual(savedEiOnlyJournal.j.subjects, [])
assert.deepStrictEqual(savedEiOnlyJournal.j.subjectTags, [])
assert.ok(savedEiOnlyJournal.j.metricTags.some((tag) => tag.text === 'EI'))

const savedConference = decorateRecords([{
  _id: 'fav-fast',
  kind: 'conference',
  title: 'USENIX Conference on File and Storage Technologies',
  payload: { id: 'conf-fast', conference: decorated[0] },
  created_at: 0
}])[0]
assert.strictEqual(savedConference.tagLabel, '信息查询 · 会议')
assert.strictEqual(savedConference.conf.key, 'conf-fast')
assert.strictEqual(savedConference.conf.subjectTags[0].text, '计算机体系结构/并行与分布计算/存储系统')
assert.strictEqual(savedConference.conf.subjectTags[0].tone, 'subject-jcr')
assert.deepStrictEqual(savedConference.conf.metricTags, [{ text: 'CCF A', tone: 'ccf-rank' }])

const savedEi = decorateRecords([{
  _id: 'fav-ei',
  kind: 'conference',
  title: 'EI test record',
  payload: { id: 'conf-ei', conference: ei },
  created_at: 0
}])[0]
assert.strictEqual(savedEi.conf.subjectTags.length, 0)
assert.deepStrictEqual(savedEi.conf.metricTags, [{ text: 'EI', tone: 'gray' }])
assert.strictEqual(savedEi.conf.metaLeftLabel, 'ISBN')
assert.strictEqual(savedEi.conf.metaLeftValue, '978-0-98765-432-1')
assert.strictEqual(savedEi.conf.metaRightLabel, undefined)

// 合并版记录：一条会议同时带 CCF 等级与 EI 收录，无 catalog_type
const merged = page._decorate([{
  _id: 'conf-merged',
  record_type: 'conference',
  in_ccf: true,
  ei_indexed: true,
  title: 'European Conference on Computer Systems',
  abbr: 'EuroSys',
  isbn13: '9781111111111',
  isbn_list: ['9781111111111', '9782222222222'],
  ccf_rank: 'A',
  ccf_category: '计算机体系结构/并行与分布计算/存储系统',
  instance_count: 2,
  instances: [
    { year: 2026, title: 'EuroSys 2026 - Proceedings', isbn13: '9781111111111', location: '', location_status: '' },
    { year: 2025, title: 'EuroSys 2025 - Proceedings', isbn13: '9782222222222', location: '线上', location_status: '高' }
  ]
}])[0]
assert.deepStrictEqual(merged.metricTags, [
  { text: 'CCF A', tone: 'ccf-rank' },
  { text: 'EI', tone: 'gray' }
])
assert.strictEqual(merged.subjectTags[0].text, '计算机体系结构/并行与分布计算/存储系统')

const savedMerged = decorateRecords([{
  _id: 'fav-merged',
  kind: 'conference',
  title: 'European Conference on Computer Systems',
  payload: { id: 'conf-merged', conference: merged },
  created_at: 0
}])[0]
assert.deepStrictEqual(savedMerged.conf.metricTags, [
  { text: 'CCF A', tone: 'ccf-rank' },
  { text: 'EI', tone: 'gray' }
])
assert.strictEqual(savedMerged.conf.subjectTags[0].text, '计算机体系结构/并行与分布计算/存储系统')

let detailPage
global.Page = (config) => { detailPage = config }
require('../miniprogram/pages/conferenceDetail/conferenceDetail')
const detailConference = detailPage._decorate({
  _id: 'detail-ei',
  title: 'EI test record',
  catalog_type: 'ei_series',
  isbn13: '978-0-98765-432-1',
  organizer_candidate: 'Example Organizer',
  publisher: 'Example Publisher',
  abbr: 'EITEST'
})
assert.strictEqual(detailConference.isbnText, '978-0-98765-432-1')
assert.strictEqual(detailConference.organizerLabel, undefined)
assert.strictEqual(detailConference.organizerText, 'Example Organizer')
assert.strictEqual(detailConference.publisherText, 'Example Publisher')
assert.strictEqual(detailConference.abbrText, 'EITEST')
assert.strictEqual(Object.hasOwn(detailConference, 'sourceNote'), false)
assert.strictEqual(typeof detailPage.copyValue, 'undefined')

// 详情页合并版记录：CCF + EI 同显；会议举办详情表优先读 recent_events（Crossref 近4届）
const detailMerged = detailPage._decorate({
  _id: 'detail-merged',
  title: 'European Conference on Computer Systems',
  in_ccf: true,
  ei_indexed: true,
  ccf_rank: 'A',
  ccf_category: '计算机体系结构/并行与分布计算/存储系统',
  ccf_edition: 'CCF 2026 (7th edition)',
  indexed_years: [2025, 2026],
  instance_count: 2,
  instances: [
    { year: 2026, edition: null, online: false, title: 'EuroSys 2026 - Proceedings', isbn13: '9781111111111' },
    { year: 2025, edition: null, online: false, title: 'EuroSys 2025 - Proceedings', isbn13: '9782222222222' }
  ],
  recent_events: [
    { year: 2026, edition: 21, online: false, location: 'Edinburgh Scotland UK', source: 'crossref' },
    { year: 2025, edition: 20, online: false, location: 'Rotterdam Netherlands', source: 'crossref' },
    { year: 2024, edition: null, online: true, location: '', source: 'ei' }
  ]
})
assert.strictEqual(detailMerged.isCcf, true)
assert.strictEqual(detailMerged.isEi, true)
assert.strictEqual(detailMerged.catalogEdition, 'CCF 2026 (7th edition)')
assert.strictEqual(detailMerged.indexedRecordCount, '2 届')
assert.deepStrictEqual(detailMerged.eventRows, [
  { year: '2026', edition: '第21届', form: '线下', location: 'Edinburgh Scotland UK' },
  { year: '2025', edition: '第20届', form: '线下', location: 'Rotterdam Netherlands' },
  { year: '2024', edition: '-', form: '线上', location: '-' }
])

// 无 recent_events 的旧 payload：按 instances 聚合兜底（同年多卷合并）
const detailFallback = detailPage._decorate({
  _id: 'detail-fallback',
  title: 'Fallback Conference',
  ei_indexed: true,
  instances: [
    { year: 2025, edition: 12, online: false, title: 'FBC 2025 - Proceedings', isbn13: '9784444444444' },
    { year: 2025, edition: null, online: false, title: 'FBC 2025 - Companion', isbn13: '9785555555555' },
    { year: 2024, edition: null, online: true, title: 'FBC 2024 - Virtual Proceedings', isbn13: '9786666666666' }
  ]
})
assert.deepStrictEqual(detailFallback.eventRows, [
  { year: '2025', edition: '第12届', form: '线下', location: '-' },
  { year: '2024', edition: '-', form: '线上', location: '-' }
])

// 旧收藏 payload（合并前 catalog_type 记录）仍能正确判定目录归属
const detailLegacy = detailPage._decorate({
  _id: 'detail-legacy',
  title: 'EI legacy record',
  catalog_type: 'ei_proceeding',
  isbn13: '9783333333333'
})
assert.strictEqual(detailLegacy.isCcf, false)
assert.strictEqual(detailLegacy.isEi, true)
assert.deepStrictEqual(detailLegacy.eventRows, [])

console.log(JSON.stringify({ ok: true, title: decorated[0].title, navigation: navigatedTo }))
