'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const test = require('node:test')

const ROOT = path.resolve(__dirname, '..')
const { buildDocs } = require('./import-journals.js')
const { createEiOnly } = require('./merge-ei-journals.js')

const HEADER = ['issn', 'eissn', 'title']

test('CSV import preserves media-specific ISSN fields', () => {
  const warnings = []
  const docs = buildDocs([
    HEADER,
    ['1234-5678', '', 'Print only'],
    ['', '8765-4321', 'Electronic only']
  ], warnings)

  assert.deepEqual(warnings, [])
  assert.equal(docs[0]._id, '1234-5678')
  assert.equal(docs[0].issn, '1234-5678')
  assert.equal(docs[0].eissn, '')
  assert.equal(docs[1]._id, '8765-4321')
  assert.equal(docs[1].issn, '')
  assert.equal(docs[1].eissn, '8765-4321')
})

test('EI-only records do not synthesize a missing media identifier', () => {
  const created = createEiOnly({
    issn: '',
    eissn: '8765-4321',
    chinese_title: '',
    source_title: 'Electronic Journal',
    publisher: 'Example Publisher',
    subjects: []
  }, '2026-07-11')

  assert.equal(created._id, '8765-4321')
  assert.equal(created.issn, '')
  assert.equal(created.eissn, '8765-4321')
})

test('CNKI enrichment fills print ISSN without inventing eISSN', (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraresearch-cnki-id-'))
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))
  const input = path.join(tempDir, 'journals.jsonl')
  const source = path.join(tempDir, 'cnki.csv')
  const report = path.join(tempDir, 'report.json')
  const doc = {
    _id: 'domestic-test',
    title: '测试期刊',
    issn: '',
    eissn: '',
    domestic: true,
    domestic_indexes: [{ code: 'pku_core', label: '北核', title: '测试期刊' }]
  }
  fs.writeFileSync(input, `${JSON.stringify(doc)}\n`, 'utf8')
  fs.writeFileSync(
    source,
    '期刊名称,曾用刊名,主办单位,出版周期,ISSN,CN,出版地,创刊时间,code,url\n' +
      '测试期刊,,测试主办,月刊,1234-5678,CN 00-0000,北京,2020,test-code,https://example.test\n',
    'utf8'
  )

  const result = spawnSync('python', [
    '-X', 'utf8',
    path.join(__dirname, 'enrich-domestic-from-cnki.py'),
    '--input', input,
    '--source', source,
    '--report', report,
    '--write'
  ], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  const updated = JSON.parse(fs.readFileSync(input, 'utf8').trim())
  assert.equal(updated.issn, '1234-5678')
  assert.equal(updated.eissn, '')
  assert.equal(updated.eissn_source_note, undefined)
})

test('journal templates suppress legacy duplicate eISSNs', () => {
  const templates = [
    'miniprogram/pages/journal/journal.wxml',
    'miniprogram/pages/journalDetail/journalDetail.wxml',
    'miniprogram/pages/favorites/favorites.wxml',
    'miniprogram/pages/history/history.wxml'
  ]
  for (const template of templates) {
    const source = fs.readFileSync(path.join(ROOT, template), 'utf8')
    assert.match(source, /eissn\s*&&[^\n]*eissn\s*!==[^\n]*issn/)
  }
})
