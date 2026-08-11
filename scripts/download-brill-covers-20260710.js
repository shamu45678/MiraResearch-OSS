#!/usr/bin/env node
/**
 * Recover Brill journal codes from the existing OpenAlex/KBART homepage map,
 * then download covers from Brill's public coverimage endpoint.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')

const execFileP = promisify(execFile)

const ROOT = path.resolve(__dirname, '..')
const MISSING = path.join(ROOT, 'scripts/out/journal-gap-audit-20260710/cover-missing-en.jsonl')
const KBART = path.join(ROOT, 'scripts/out/kbart/openalex-homepages-20260708-brill-degruyter-r2.tsv')
const OUT = path.join(ROOT, 'scripts/out/journal-covers-en-brill-20260710')
const REPORT = path.join(ROOT, 'scripts/out/brill-cover-report-20260710.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
const BAD_CODES = new Set(['default.aspx', 'ejournals'])

function text(value) {
  return String(value || '').trim()
}

function imageKind(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50) return 'png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpg'
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return ''
}

function imageDim(buffer) {
  if (buffer[0] === 0x89 && buffer[1] === 0x50) return { w: buffer.readUInt32BE(16), h: buffer.readUInt32BE(20) }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset++; continue }
      const marker = buffer[offset + 1]
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { h: buffer.readUInt16BE(offset + 5), w: buffer.readUInt16BE(offset + 7) }
      }
      const length = buffer.readUInt16BE(offset + 2)
      if (!length) break
      offset += 2 + length
    }
  }
  return null
}

function deriveCode(url) {
  const value = text(url)
  const patterns = [
    /brill\.com\/(?:view|abstract)\/journals\/([^/?#]+)/i,
    /brill\.nl\/([^/?#]+)/i,
    /ingentaconnect\.com\/content\/brill\/([^/?#]+)/i
  ]
  for (const pattern of patterns) {
    const match = value.match(pattern)
    if (!match) continue
    const code = match[1].toLowerCase()
    if (!/^[a-z0-9-]{2,24}$/.test(code) || BAD_CODES.has(code)) return ''
    return code
  }
  return ''
}

function readMissing() {
  const map = new Map()
  for (const line of fs.readFileSync(MISSING, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue
    const item = JSON.parse(line)
    map.set(text(item.cover_key), item)
  }
  return map
}

function readKbart() {
  const lines = fs.readFileSync(KBART, 'utf8').split(/\r?\n/).filter(Boolean)
  const header = lines[0].split('\t')
  return lines.slice(1).map((line) => {
    const cells = line.split('\t')
    return Object.fromEntries(header.map((name, index) => [name, cells[index] || '']))
  })
}

async function download(task) {
  const url = `https://brill.com/coverimage?doc=${encodeURIComponent(`/journals/${task.code}/${task.code}-overview.xml`)}&width=300`
  const page = `https://brill.com/abstract/journals/${task.code}/${task.code}-overview.xml`
  try {
    for (const kind of ['jpg', 'png', 'webp']) {
      const existing = path.join(OUT, `${task.issn}.${kind}`)
      if (fs.existsSync(existing)) {
        const buffer = fs.readFileSync(existing)
        const dim = imageDim(buffer)
        if (imageKind(buffer) && buffer.length >= 3000 && dim && dim.w >= 180 && dim.h >= dim.w * 1.15) {
          return {
            ...task,
            ok: true,
            reused: true,
            url,
            page,
            file: path.relative(ROOT, existing),
            bytes: buffer.length,
            dimensions: `${dim.w}x${dim.h}`,
            sha256: crypto.createHash('sha256').update(buffer).digest('hex')
          }
        }
      }
    }
    const { stdout } = await execFileP('curl.exe', [
      '-sL', '--max-time', '12', '-A', UA, '-e', page, url
    ], { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 })
    const buffer = Buffer.from(stdout)
    const kind = imageKind(buffer)
    const dim = imageDim(buffer)
    if (!kind) throw new Error(`not-image ${buffer.length} bytes`)
    if (buffer.length < 3000) throw new Error(`too-small ${buffer.length} bytes`)
    if (!dim || dim.w < 180 || dim.h < dim.w * 1.15) throw new Error(`bad-dim ${dim ? `${dim.w}x${dim.h}` : 'unknown'}`)
    const file = path.join(OUT, `${task.issn}.${kind}`)
    fs.writeFileSync(file, buffer)
    return {
      ...task,
      ok: true,
      url,
      page,
      file: path.relative(ROOT, file),
      bytes: buffer.length,
      dimensions: `${dim.w}x${dim.h}`,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex')
    }
  } catch (error) {
    return { ...task, ok: false, url, page, error: String(error && error.message || error) }
  }
}

async function main() {
  const missing = readMissing()
  const tasks = []
  const seen = new Set()
  for (const row of readKbart()) {
    const issn = text(row.print_identifier)
    if (text(row.publisher_name) !== 'BRILL' || !missing.has(issn) || seen.has(issn)) continue
    const code = deriveCode(row.title_url)
    if (!code) continue
    seen.add(issn)
    tasks.push({ issn, title: text(row.publication_title), code, mapped_from: text(row.title_url) })
  }

  fs.mkdirSync(OUT, { recursive: true })
  const results = []
  let nextIndex = 0
  async function worker() {
    while (nextIndex < tasks.length) {
      const index = nextIndex++
      const task = tasks[index]
      const result = await download(task)
      results[index] = result
      console.log(`${index + 1}/${tasks.length} ${task.issn} ${task.code}: ${result.ok ? 'ok' : result.error}`)
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  }
  await Promise.all(Array.from({ length: 4 }, () => worker()))

  const hashCounts = {}
  for (const item of results.filter((row) => row.ok)) hashCounts[item.sha256] = (hashCounts[item.sha256] || 0) + 1
  const repeatedHashes = Object.entries(hashCounts).filter(([, count]) => count > 1).map(([sha256, count]) => ({ sha256, count }))
  const report = {
    generated_at: new Date().toISOString(),
    tasks: tasks.length,
    succeeded: results.filter((row) => row.ok).length,
    failed: results.filter((row) => !row.ok).length,
    repeated_hashes: repeatedHashes,
    results
  }
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify({
    tasks: report.tasks,
    succeeded: report.succeeded,
    failed: report.failed,
    repeated_hashes: report.repeated_hashes.length,
    report: path.relative(ROOT, REPORT)
  }, null, 2))
}

main().catch((error) => {
  console.error(error && error.stack || error)
  process.exit(1)
})
