#!/usr/bin/env node
'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')

const out = process.argv[2]
if (!out) throw new Error('usage: node scripts/merge-conference-supplement.test.js <output-dir>')

const docs = fs.readFileSync(path.join(out, 'conferences.import.json'), 'utf8')
  .split(/\r?\n/)
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line))
const summary = JSON.parse(fs.readFileSync(path.join(out, 'conference-supplement-summary.json'), 'utf8'))

assert.strictEqual(docs.length, 17911)
assert.strictEqual(summary.ccf.unmatched, 0)
assert.strictEqual(summary.ei_series.unmatched, 0)
assert.strictEqual(summary.ccf.fallback, 12)
assert.strictEqual(summary.ei_series.fallback, 1)

const ppopp = docs.find((doc) => doc.abbr === 'PPoPP' && doc.catalog_type === 'ccf')
assert.ok(ppopp)
assert.strictEqual(ppopp.organizer_candidate, 'ACM SIGPLAN')
assert.strictEqual(ppopp.issn, '1542-0205')
assert.strictEqual(ppopp.isbn13, '9798400723100')

const mesm = docs.find((doc) => doc.catalog_type === 'ei_series' && /Middle Eastern Simulation/.test(doc.title))
assert.ok(mesm)
assert.strictEqual(mesm.isbn13, '9789492859341')
assert.strictEqual(mesm.frequency, '可能每年')

console.log(JSON.stringify({ ok: true, total: docs.length, fallback: { ccf: summary.ccf.fallback, ei_series: summary.ei_series.fallback } }))
