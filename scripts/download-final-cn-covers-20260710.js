#!/usr/bin/env node
/** Download the final three Chinese-title cover gaps found on 2026-07-10. */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'scripts/out/journal-covers-cn-final-20260710')
const REPORT = path.join(ROOT, 'scripts/out/cn-final-cover-report-20260710.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'

const SOURCES = [
  {
    issn: '1003-7802',
    title: '长城',
    page: 'https://www.chinawriter.com.cn/n1/2024/0102/c418987-40151223.html',
    url: 'https://www.chinawriter.com.cn/NMediaFile/2024/0102/MAIN1704178220752CJE8LS9MVK.jpg',
    source: '中国作家网《长城》2024年第1期目录'
  },
  {
    issn: '0559-7218',
    title: '山花',
    page: 'https://www.chinawriter.com.cn/n1/2024/0910/c418988-40317058.html',
    url: 'https://www.chinawriter.com.cn/NMediaFile/2024/0910/MAIN1725940976269DYRZQQG107.png',
    source: '中国作家网《山花》2024年第9期目录'
  },
  {
    issn: '1022-0666',
    title: '航空太空及民航学刊',
    page: 'https://www.airitilibrary.com/Publication/Information?publicationID=10220666&type=%E6%9C%9F%E5%88%8A&tabName=1',
    url: 'https://www.airitilibrary.com/jnltitledo/10220666-c.jpg',
    source: 'Airiti Library 中国航空太空学会学刊历史刊页面',
    minWidth: 100,
    quality_note: 'Airiti only exposes a 107x150 historical cover; accepted as an exact-ISSN low-resolution exception.'
  }
]

function imageKind(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
  return ''
}

function imageDim(buffer) {
  if (buffer[0] === 0x89 && buffer[1] === 0x50) {
    return { w: buffer.readUInt32BE(16), h: buffer.readUInt32BE(20) }
  }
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

async function download(item) {
  const minWidth = item.minWidth || 180
  for (const kind of ['jpg', 'png']) {
    const existing = path.join(OUT, `${item.issn}.${kind}`)
    if (!fs.existsSync(existing)) continue
    const buffer = fs.readFileSync(existing)
    const dim = imageDim(buffer)
    if (imageKind(buffer) && buffer.length >= 8000 && dim && dim.w >= minWidth && dim.h >= dim.w * 1.15) {
      return {
        ...item,
        ok: true,
        reused: true,
        bytes: buffer.length,
        dimensions: `${dim.w}x${dim.h}`,
        file: path.relative(ROOT, existing)
      }
    }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)
  try {
    let buffer
    let fetchError = ''
    try {
      const response = await fetch(item.url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'user-agent': UA, referer: item.page, accept: 'image/*,*/*;q=0.8' }
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      buffer = Buffer.from(await response.arrayBuffer())
    } catch (error) {
      fetchError = String(error && error.message || error)
      buffer = execFileSync('curl.exe', [
        '-sL', '--max-time', '30', '-A', UA, '-e', item.page, item.url
      ], { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 })
    }
    const kind = imageKind(buffer)
    const dim = imageDim(buffer)
    if (!kind) throw new Error(`not an image (${buffer.length} bytes; fetch=${fetchError || 'ok'})`)
    if (buffer.length < 8000) throw new Error(`image too small (${buffer.length} bytes)`)
    if (!dim || dim.w < minWidth || dim.h < dim.w * 1.15) {
      throw new Error(`invalid cover dimensions (${dim ? `${dim.w}x${dim.h}` : 'unknown'})`)
    }
    const file = path.join(OUT, `${item.issn}.${kind}`)
    fs.writeFileSync(file, buffer)
    return {
      ...item,
      ok: true,
      bytes: buffer.length,
      dimensions: `${dim.w}x${dim.h}`,
      file: path.relative(ROOT, file)
    }
  } catch (error) {
    return { ...item, ok: false, error: String(error && error.message || error) }
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true })
  const results = []
  for (const item of SOURCES) {
    process.stdout.write(`${item.issn} ${item.title} ... `)
    const result = await download(item)
    results.push(result)
    console.log(result.ok ? `ok ${result.dimensions} ${result.bytes} bytes` : `failed ${result.error}`)
  }
  const report = {
    generated_at: new Date().toISOString(),
    total: results.length,
    succeeded: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok).length,
    results
  }
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8')
  if (report.failed) process.exitCode = 1
}

main().catch((error) => {
  console.error(error && error.stack || error)
  process.exit(1)
})
