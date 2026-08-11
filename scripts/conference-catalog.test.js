#!/usr/bin/env node
'use strict'

const assert = require('assert')
const path = require('path')
const { buildCatalog } = require('./build-conference-catalog')

const source = process.argv[2]
if (!source) throw new Error('usage: node scripts/conference-catalog.test.js <source-dir>')

const { docs, summary } = buildCatalog(path.resolve(source))
assert.strictEqual(summary.input.ccf, 386)
assert.strictEqual(summary.input.ei_series, 3715)
assert.strictEqual(summary.input.ei_proceedings, 13817)
assert.strictEqual(summary.output.total, docs.length)
assert.strictEqual(new Set(docs.map((doc) => doc._id)).size, docs.length)
assert.ok(docs.every((doc) => doc.record_type === 'conference'))
assert.ok(docs.every((doc) => doc.title && doc.search_text && doc.source_note))

const ccf = docs.find((doc) => doc.catalog_type === 'ccf' && doc.abbr === 'FAST')
assert.ok(ccf)
assert.strictEqual(ccf.ccf_rank, 'A')

const ei = docs.find((doc) => doc.catalog_type === 'ei_series' && doc.latest_indexed_year === 2026)
assert.ok(ei)
assert.strictEqual(ei.ei_indexed, true)

const proceeding = docs.find((doc) => doc.catalog_type === 'ei_proceeding' && doc.isbn13)
assert.ok(proceeding)
assert.strictEqual(proceeding.ei_indexed, true)

console.log(JSON.stringify({ ok: true, output: summary.output, duplicates_removed: summary.duplicates_removed }))
