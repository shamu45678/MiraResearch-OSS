#!/usr/bin/env node
'use strict'

const assert = require('assert')
const { _test } = require('./index')

assert.strictEqual(_test.normIsbn('978-1-954085-77-0'), '9781954085770')
assert.strictEqual(_test.normIssn('2161-2021'), '2161-2021')

const rows = [
  { record_type: 'conference', catalog_type: 'ei_proceeding', title: 'FAST 2025 Proceedings', isbn13: '9781954085770' },
  { record_type: 'conference', catalog_type: 'ccf', title: 'USENIX Conference on File and Storage Technologies', abbr: 'FAST', ccf_rank: 'A' },
  { record_type: 'journal', title: 'Fast Systems Journal', issn: '2161-2021', if_value: 2.1 }
]

const fast = _test.rankJournals(rows, 'FAST', null)
assert.strictEqual(fast[0].catalog_type, 'ccf')

const isbn = _test.rankJournals(rows, '978-1-954085-77-0', null)
assert.strictEqual(isbn[0].catalog_type, 'ei_proceeding')

// 合并版会议记录：in_ccf / ei_indexed 决定目录优先级，isbn_list 支持历届 ISBN 命中
const mergedRows = [
  { record_type: 'conference', in_ccf: false, ei_indexed: true, title: 'EuroSys Conference', abbr: 'EuroSys' },
  { record_type: 'conference', in_ccf: true, ei_indexed: true, ccf_rank: 'A', title: 'European Conference on Computer Systems', abbr: 'EuroSys', isbn_list: ['9781111111111', '9782222222222'] }
]
assert.strictEqual(_test.catalogPriority(mergedRows[1]), 300)
assert.strictEqual(_test.catalogPriority(mergedRows[0]), 200)

const eurosys = _test.rankJournals(mergedRows, 'EuroSys', null)
assert.strictEqual(eurosys[0].ccf_rank, 'A')

const listIsbn = _test.rankJournals(mergedRows, '978-2-22222-222-2', null)
assert.strictEqual(listIsbn[0].ccf_rank, 'A')

console.log(JSON.stringify({ ok: true, fast: fast[0].title, isbn: isbn[0].title, merged: eurosys[0].title }))
