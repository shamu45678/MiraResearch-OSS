#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const DEFAULT_INPUT = path.join(root, 'scripts', 'out', 'journals.import.json')
const DEFAULT_MANIFEST = path.join(root, 'miniprogram', 'images', 'journals', 'manifest.json')
const DEFAULT_LOCAL_CONFIG = path.join(root, 'miniprogram', 'config', 'localJournalCovers.js')
const DEFAULT_COVER_DIR = path.join(root, 'scripts', 'out', 'journal-covers')
const DEFAULT_WEB_DIR = ''
const DEFAULT_REPORT = path.join(root, 'scripts', 'out', 'journal-cover-fetch-report.json')
const DEFAULT_ELSEVIER_PUBLISHERS = 'ELSEVIER|PERGAMON|ACADEMIC PRESS|W B SAUNDERS|CHURCHILL LIVINGSTONE|MOSBY|CELL PRESS|LANCET'
const DEFAULT_SPRINGER_PUBLISHERS = 'SPRINGER|SPRINGERNATURE|BMC|NATURE PORTFOLIO|PALGRAVE'
const DEFAULT_MDPI_PUBLISHERS = 'MDPI'
const DEFAULT_FRONTIERS_PUBLISHERS = 'FRONTIERS'
const DEFAULT_IOP_PUBLISHERS = 'IOP'
const DEFAULT_RSC_PUBLISHERS = 'ROYAL SOC(?:IETY)? (?:OF )?CHEM'
const DEFAULT_WILEY_PUBLISHERS = 'WILEY'
// medsci-search has no publisher-specific coverage assumption: default matches any publisher
// so it can act as a catch-all for whatever elsevier-static/springer/mdpi/frontiers/iop/rsc miss.
const DEFAULT_MEDSCI_PUBLISHERS = '.*'

function parseArgs(argv) {
  const opts = {
    input: DEFAULT_INPUT,
    manifest: DEFAULT_MANIFEST,
    miniDir: DEFAULT_COVER_DIR,
    webDir: DEFAULT_WEB_DIR,
    report: DEFAULT_REPORT,
    strategy: 'elsevier-static',
    publisherRegex: '',
    offset: 0,
    limit: 0,
    maxDownloads: 0,
    concurrency: 8,
    timeoutMs: 20000,
    minBytes: 800,
    force: false,
    dryRun: false,
    noManifestWrite: false
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--input') opts.input = path.resolve(next())
    else if (arg === '--manifest') opts.manifest = path.resolve(next())
    else if (arg === '--mini-dir') opts.miniDir = path.resolve(next())
    else if (arg === '--web-dir') opts.webDir = path.resolve(next())
    else if (arg === '--report') opts.report = path.resolve(next())
    else if (arg === '--strategy') opts.strategy = next()
    else if (arg === '--publisher-regex') opts.publisherRegex = next()
    else if (arg === '--offset') opts.offset = Number(next()) || 0
    else if (arg === '--limit') opts.limit = Number(next()) || 0
    else if (arg === '--max-downloads') opts.maxDownloads = Number(next()) || 0
    else if (arg === '--concurrency') opts.concurrency = Number(next()) || 8
    else if (arg === '--timeout-ms') opts.timeoutMs = Number(next()) || 20000
    else if (arg === '--min-bytes') opts.minBytes = Number(next()) || 800
    else if (arg === '--force') opts.force = true
    else if (arg === '--dry-run') opts.dryRun = true
    else if (arg === '--no-manifest-write') opts.noManifestWrite = true
    else if (arg === '--help' || arg === '-h') {
      printHelp()
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  if (!opts.publisherRegex) {
    if (opts.strategy === 'springer-title-search' || opts.strategy === 'springer-index') {
      opts.publisherRegex = DEFAULT_SPRINGER_PUBLISHERS
    } else if (opts.strategy === 'mdpi-index') {
      opts.publisherRegex = DEFAULT_MDPI_PUBLISHERS
    } else if (opts.strategy === 'frontiers-index') {
      opts.publisherRegex = DEFAULT_FRONTIERS_PUBLISHERS
    } else if (opts.strategy === 'iop-page') {
      opts.publisherRegex = DEFAULT_IOP_PUBLISHERS
    } else if (opts.strategy === 'rsc-index') {
      opts.publisherRegex = DEFAULT_RSC_PUBLISHERS
    } else if (opts.strategy === 'medsci-search') {
      opts.publisherRegex = DEFAULT_MEDSCI_PUBLISHERS
    } else {
      opts.publisherRegex = DEFAULT_ELSEVIER_PUBLISHERS
    }
  }

  opts.concurrency = Math.min(Math.max(opts.concurrency, 1), 32)
  return opts
}

function printHelp() {
  console.log(`Usage:
  node scripts/fetch-journal-covers-batch.js [options]

Options:
  --input <path>              JSONL journal input. Default: scripts/out/journals.import.json
  --strategy <name>           elsevier-static | all-elsevier-probe | springer-title-search |
                              springer-index | mdpi-index | frontiers-index | iop-page | rsc-index |
                              medsci-search.
                              Default: elsevier-static
  --publisher-regex <regex>   Publisher filter for the selected strategy.
  --offset <n>                Skip first n matching journals.
  --limit <n>                 Process at most n matching journals.
  --max-downloads <n>         Stop after n successful downloads.
  --concurrency <n>           Parallel downloads. Default: 8.
  --mini-dir <path>           Upload staging cover directory. Default: scripts/out/journal-covers.
  --web-dir <path>            Optional web mirror directory. Omitted by default.
  --force                     Re-fetch even when a local cover already exists.
  --dry-run                   Print candidate URLs without downloading.
  --no-manifest-write         Keep downloads/report in staging without changing manifest/config.

Notes:
  Elsevier strategy:
    Tries https://ars.els-cdn.com/content/image/X{ISSN}.jpg using both ISSN and eISSN.

  Springer strategy:
    Searches link.springer.com for the exact title, extracts /journal/{JournalID}, then tries
    https://covers.springernature.com/journals/jpg_width_153_pixels/{JournalID}.jpg.

  Additional strategies:
    mdpi-index parses https://www.mdpi.com/about/journals and downloads official journal logos.
    frontiers-index parses https://www.frontiersin.org/journals and downloads official card images.
    iop-page opens https://iopscience.iop.org/journal/{ISSN} and downloads the journal cover image.
    rsc-index parses https://www.rsc.org/journals-books-databases/about-journals/ and downloads
      official per-journal cover images (matched by title).
    medsci-search searches https://www.medsci.cn/sci/index.do?fullname={title} (a Chinese
      third-party SCI journal database covering most publishers) and downloads the matched
      journal's cached cover image. No publisher filter by default (--publisher-regex ".*"),
      intended as a catch-all for journals that other strategies do not cover, including Wiley.
`)
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function readJsonLines(file) {
  if (!fs.existsSync(file)) throw new Error(`Input file not found: ${file}`)
  return fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line)
      } catch (err) {
        throw new Error(`Invalid JSON at ${file}:${index + 1}: ${err.message}`)
      }
    })
}

function normIssn(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
  if (!/^\d{7}[\dX]$/.test(raw)) return ''
  return `${raw.slice(0, 4)}-${raw.slice(4)}`
}

function issnDigits(issn) {
  return String(issn || '').toUpperCase().replace(/[^0-9X]/g, '')
}

function absoluteUrl(url, base) {
  try {
    return new URL(url, base).href
  } catch (err) {
    return ''
  }
}

function scanExisting(dir) {
  const map = new Map()
  if (!fs.existsSync(dir)) return map
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!item.isFile()) continue
    const m = item.name.match(/^(\d{4}-[\dX]{4})\.(jpg|jpeg|png|webp)$/i)
    if (m) map.set(m[1].toUpperCase(), path.join(dir, item.name))
  }
  return map
}

function buildCandidate(journal, opts, publisherRe) {
  const issn = normIssn(journal.issn || journal._id || journal.eissn)
  if (!issn) return null

  const indexedStrategies = new Set(['mdpi-index', 'frontiers-index', 'iop-page', 'rsc-index'])
  if (opts.strategy === 'elsevier-static' || opts.strategy === 'springer-title-search' || opts.strategy === 'springer-index' || opts.strategy === 'medsci-search' || indexedStrategies.has(opts.strategy)) {
    const publisher = String(journal.publisher || '')
    if (!publisherRe.test(publisher)) return null
  } else if (opts.strategy !== 'all-elsevier-probe') {
    throw new Error(`Unsupported strategy: ${opts.strategy}`)
  }

  const ids = [journal.issn, journal.eissn]
    .map(normIssn)
    .filter(Boolean)
  const uniqueIds = Array.from(new Set(ids.length ? ids : [issn]))
  let urls
  if (opts.strategy === 'springer-index' || opts.strategy === 'mdpi-index' || opts.strategy === 'frontiers-index' || opts.strategy === 'iop-page' || opts.strategy === 'rsc-index') {
    // Cover URL resolved in downloadOne through the selected strategy index/page.
    urls = []
  } else if (opts.strategy === 'springer-title-search') {
    urls = [{
      id: 'springer-search',
      search: true,
      url: `https://link.springer.com/search?query=${encodeURIComponent(`"${journal.title || ''}"`)}`
    }]
  } else if (opts.strategy === 'medsci-search') {
    urls = [{
      id: 'medsci-search',
      search: true,
      url: `https://www.medsci.cn/sci/index.do?fullname=${encodeURIComponent(journal.title || '')}`
    }]
  } else {
    urls = uniqueIds.map((id) => ({
      id,
      url: `https://ars.els-cdn.com/content/image/X${issnDigits(id)}.jpg`
    }))
  }

  return {
    issn,
    eissn: normIssn(journal.eissn),
    title: journal.title || '',
    publisher: journal.publisher || '',
    source: opts.strategy,
    urls
  }
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        accept: 'image/jpeg,image/*,*/*;q=0.8'
      }
    })
  } finally {
    clearTimeout(timer)
  }
}

function normTitle(input) {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '')
}

function titleKeys(input) {
  const raw = String(input || '').trim()
  const keys = []
  const add = (value) => {
    const key = normTitle(value)
    if (key && !keys.includes(key)) keys.push(key)
    const noThe = key.replace(/^the/, '')
    if (noThe && noThe !== key && !keys.includes(noThe)) keys.push(noThe)
  }
  add(raw)
  for (const part of raw.split(/[-:]/)) {
    const trimmed = part.trim()
    if (trimmed.length >= 8) add(trimmed)
  }
  return keys
}

function decodeHtml(input) {
  return String(input || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

// Crawl link.springer.com alphabetical journal index (server-rendered) to build a
// normalizedTitle -> 5-digit JournalID map. Covers all Springer/BMC/Palgrave journals.
async function crawlSpringerIndex(opts) {
  const map = new Map()
  const re = /\/journal\/(\d+)"\s+data-test="atoz-item">\s*([^<]+?)\s*<\/a>/g
  const letters = '0abcdefghijklmnopqrstuvwxyz'.split('')
  for (const letter of letters) {
    for (let page = 1; page <= 80; page++) {
      let html
      try {
        const res = await fetchWithTimeout(`https://link.springer.com/journals/${letter}/${page}`, opts.timeoutMs)
        if (!res.ok) break
        html = await res.text()
      } catch (err) {
        break
      }
      let count = 0
      for (const m of html.matchAll(re)) {
        for (const title of titleKeys(m[2])) {
          if (title && !map.has(title)) map.set(title, m[1])
        }
        count++
      }
      if (count === 0) break
      if (!html.includes(`/journals/${letter}/${page + 1}`)) break
    }
    console.log(`Springer index '${letter}': cumulative ${map.size} titles`)
  }
  return map
}

async function crawlMdpiIndex(opts) {
  const url = 'https://www.mdpi.com/about/journals'
  const res = await fetchWithTimeout(url, opts.timeoutMs)
  if (!res.ok) throw new Error(`MDPI journal index ${res.status}`)
  const html = await res.text()
  const map = new Map()
  const titleMap = new Map()
  const rowRe = /<tr\b[\s\S]*?<\/tr>/gi
  for (const rowMatch of html.matchAll(rowRe)) {
    const row = rowMatch[0]
    if (!/class=["'][^"']*journal-name-cell/i.test(row)) continue
    const hrefMatch = row.match(/<a[^>]+href=["']([^"']*\/journal\/[^"']+)["'][^>]*>[\s\S]*?<\/a>/i)
    const imgMatch = row.match(/<img[^>]+src=["']([^"']+)["'][^>]*>/i)
    const titleMatch = row.match(/<img[^>]+title=["']([^"']+)["']/i) || row.match(/<div>\s*([^<]+?)\s*<\/div>/i)
    const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)).map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    const issn = cells.map(normIssn).find(Boolean)
    const imageUrl = imgMatch ? absoluteUrl(decodeHtml(imgMatch[1]), url) : ''
    const pageUrl = hrefMatch ? absoluteUrl(decodeHtml(hrefMatch[1]), url) : ''
    const title = titleMatch ? decodeHtml(titleMatch[1]).trim() : ''
    if (!imageUrl || !title) continue
    const entry = { id: issn || normTitle(title), url: imageUrl, pageUrl, title, sourceNote: 'MDPI official journal index logo.' }
    if (issn) map.set(issn, entry)
    titleMap.set(normTitle(title), entry)
  }
  return { byIssn: map, byTitle: titleMap }
}

async function crawlFrontiersIndex(opts) {
  const url = 'https://www.frontiersin.org/journals'
  const res = await fetchWithTimeout(url, opts.timeoutMs)
  if (!res.ok) throw new Error(`Frontiers journal index ${res.status}`)
  const html = await res.text()
  const map = new Map()
  const cardRe = /<div[^>]+class=["'][^"']*JournalCard\b[\s\S]*?(?=<div[^>]+class=["'][^"']*JournalCard\b|<\/main>)/gi
  for (const cardMatch of html.matchAll(cardRe)) {
    const card = cardMatch[0]
    const hrefMatch = card.match(/<a[^>]+href=["']([^"']*\/journals\/[^"']+)["'][^>]*>/i)
    const imgMatch = card.match(/<img[^>]+src=["']([^"']+)["'][^>]*alt=["']([^"']+)["'][^>]*>/i)
      || card.match(/<img[^>]+alt=["']([^"']+)["'][^>]*src=["']([^"']+)["'][^>]*>/i)
    if (!hrefMatch || !imgMatch) continue
    const imageUrl = imgMatch[2] && imgMatch[2].startsWith('http') ? imgMatch[2] : imgMatch[1]
    const title = imgMatch[2] && imgMatch[2].startsWith('http') ? imgMatch[1] : imgMatch[2]
    if (!imageUrl || !title) continue
    map.set(normTitle(decodeHtml(title)), {
      id: decodeHtml(title),
      url: absoluteUrl(decodeHtml(imageUrl), url),
      pageUrl: absoluteUrl(decodeHtml(hrefMatch[1]), url),
      title: decodeHtml(title),
      sourceNote: 'Frontiers official journals list card image.'
    })
  }
  return map
}

async function crawlRscIndex(opts) {
  const url = 'https://www.rsc.org/journals-books-databases/about-journals/'
  const res = await fetchWithTimeout(url, opts.timeoutMs)
  if (!res.ok) throw new Error(`RSC journal index ${res.status}`)
  const html = await res.text()
  const map = new Map()
  const re = /<img[^>]+src=["']([^"']*cover[^"']*)["'][^>]*alt=["']([^"']+)["']/gi
  for (const m of html.matchAll(re)) {
    const title = decodeHtml(m[2]).replace(/\s*journal cover\s*$/i, '').trim()
    const imageUrl = decodeHtml(m[1])
    if (!title || !imageUrl) continue
    const entry = {
      id: title,
      url: absoluteUrl(imageUrl, url),
      pageUrl: url,
      title,
      sourceNote: 'RSC official journals list cover image.'
    }
    for (const key of titleKeys(title)) {
      if (!map.has(key)) map.set(key, entry)
    }
  }
  return map
}

function slugifyFrontiersTitle(title) {
  const raw = String(title || '').trim()
  const withoutPrefix = raw.replace(/^frontiers\s+in\s+/i, '')
  const variants = [withoutPrefix, raw]
    .map((item) => item
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, ''))
    .filter(Boolean)
  return Array.from(new Set(variants))
}

async function discoverSpringerCoverUrls(candidate, opts) {
  const searchUrl = candidate.urls[0] && candidate.urls[0].url
  if (!searchUrl) return []
  const res = await fetchWithTimeout(searchUrl, opts.timeoutMs)
  if (!res.ok) throw new Error(`springer search ${res.status}`)
  const html = await res.text()
  const ids = []
  const seen = new Set()
  for (const match of html.matchAll(/\/journal\/(\d+)/g)) {
    const id = match[1]
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
    if (ids.length >= 8) break
  }
  return ids.map((id) => ({
    id,
    searchUrl,
    url: `https://covers.springernature.com/journals/jpg_width_153_pixels/${id}.jpg`
  }))
}

function normTitleLoose(input) {
  return String(input || '')
    .toUpperCase()
    .replace(/&AMP;/g, '&')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
}

// medsci.cn's journal search page (server-rendered, no JS needed) exposes each result's
// issn/eissn/cover fields as `key=value` pairs inside a debug-style text block ahead of the
// visible cards. We parse that when present (gives exact ISSN matching), and fall back to
// the visible cover-image cards (matched by normalized title) if it is ever absent so the
// strategy degrades gracefully to the same title-matching precision as springer-title-search.
async function discoverMedsciCoverUrls(candidate, opts) {
  const errors = []
  const searchUrl = candidate.urls[0] && candidate.urls[0].url
  if (!searchUrl) return []
  let html
  try {
    const res = await fetchWithTimeout(searchUrl, opts.timeoutMs)
    if (!res.ok) throw new Error(`medsci search ${res.status}`)
    html = await res.text()
  } catch (err) {
    errors.push(err && err.message ? err.message : String(err))
    candidate._discoveryErrors = errors
    return []
  }

  const wantTitle = normTitleLoose(candidate.title)
  const wantIssn = normIssn(candidate.issn)
  const wantEissn = normIssn(candidate.eissn)

  const entries = []
  const chunks = html.split('GetPortalToolImpactFactorPageResponse(')
  for (let i = 1; i < chunks.length; i++) {
    const chunk = chunks[i]
    const issnM = chunk.match(/\bissn=([\dX]{4}-?[\dX]{4}|N\/A)/i)
    const eissnM = chunk.match(/\beissn=([\dX]{4}-?[\dX]{4}|N\/A)/i)
    const coverM = chunk.match(/\bcover=([^,]*),/)
    const nameM = chunk.match(/\bfullname=([^,]*),/)
    entries.push({
      issn: normIssn(issnM && issnM[1]),
      eissn: normIssn(eissnM && eissnM[1]),
      cover: coverM ? coverM[1].trim() : '',
      title: nameM ? decodeHtml(nameM[1]).trim() : ''
    })
  }

  let match = entries.find((e) => e.cover && (
    (wantIssn && (e.issn === wantIssn || e.eissn === wantIssn)) ||
    (wantEissn && (e.issn === wantEissn || e.eissn === wantEissn))
  ))

  if (!match) {
    match = entries.find((e) => e.cover && normTitleLoose(e.title) === wantTitle)
  }

  if (!match) {
    const cardRe = /!\[([^\]]*)\]\((https:\/\/img\.medsci\.cn\/[^\s)]+)[^)]*\)/g
    for (const m of html.matchAll(cardRe)) {
      const title = decodeHtml(m[1]).trim()
      if (normTitleLoose(title) === wantTitle) {
        match = { cover: m[2], title }
        break
      }
    }
  }

  if (!match || !match.cover) {
    errors.push('medsci-search: no matching journal cover found')
    candidate._discoveryErrors = errors
    return []
  }

  return [{
    id: 'medsci',
    url: match.cover,
    searchUrl,
    pageUrl: searchUrl,
    sourceNote: 'MedSci (medsci.cn) third-party journal cover cache, matched by ISSN/title via journal search.'
  }]
}

async function discoverIopCoverUrls(candidate, opts) {
  const ids = Array.from(new Set([candidate.issn, candidate.eissn].map(normIssn).filter(Boolean)))
  const errors = []
  for (const id of ids) {
    const pageUrl = `https://iopscience.iop.org/journal/${id}`
    try {
      const res = await fetchWithTimeout(pageUrl, opts.timeoutMs)
      if (!res.ok) {
        errors.push(`${id}: page ${res.status}`)
        continue
      }
      const html = await res.text()
      const imgMatch = html.match(/<img[^>]+src=["']([^"']*journal_cover[^"']*)["'][^>]*>/i)
        || html.match(/["'](https?:\/\/[^"']*journal_cover[^"']*)["']/i)
      if (!imgMatch) {
        errors.push(`${id}: no journal_cover image`)
        continue
      }
      const url = absoluteUrl(decodeHtml(imgMatch[1]), pageUrl)
      if (url) return [{ id, url, searchUrl: pageUrl, sourceNote: 'IOPscience journal page cover image.' }]
    } catch (err) {
      errors.push(`${id}: ${err && err.message ? err.message : String(err)}`)
    }
  }
  if (errors.length) candidate._discoveryErrors = errors
  return []
}

async function discoverFrontiersCoverUrls(candidate, opts) {
  const errors = []
  for (const slug of slugifyFrontiersTitle(candidate.title)) {
    const pageUrl = `https://www.frontiersin.org/journals/${slug}`
    try {
      const res = await fetchWithTimeout(pageUrl, opts.timeoutMs)
      if (!res.ok) {
        errors.push(`${slug}: page ${res.status}`)
        continue
      }
      const html = await res.text()
      if (!html.toLowerCase().includes('frontiers')) {
        errors.push(`${slug}: not a Frontiers journal page`)
        continue
      }

      const imgMatch = html.match(/<img[^>]+src=["']([^"']*WebsiteJpg_XL-[^"']+\.jpg)["'][^>]*>/i)
        || html.match(/["'](https?:\/\/[^"']*WebsiteJpg_XL-[^"']+\.jpg)["']/i)
      if (imgMatch) {
        return [{
          id: slug,
          url: absoluteUrl(decodeHtml(imgMatch[1]), pageUrl),
          searchUrl: pageUrl,
          pageUrl,
          sourceNote: 'Frontiers official journal page hero image.'
        }]
      }

      const ogMatch = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["'][^>]*>/i)
      if (ogMatch) {
        const webp = decodeHtml(ogMatch[1])
        const jpg = webp
          .replace(/WebsiteWebP_XL-/i, 'WebsiteJpg_XL-')
          .replace(/\.webp(?:[?#].*)?$/i, '.jpg')
        return [{
          id: slug,
          url: jpg,
          searchUrl: pageUrl,
          pageUrl,
          sourceNote: 'Frontiers official journal page hero image.'
        }]
      }

      errors.push(`${slug}: no journal hero image`)
    } catch (err) {
      errors.push(`${slug}: ${err && err.message ? err.message : String(err)}`)
    }
  }
  if (errors.length) candidate._discoveryErrors = errors
  return []
}

function looksLikeJpeg(bytes) {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8
}

function looksLikePng(bytes) {
  return bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
}

function inferImageExt(contentType, bytes, url) {
  const cleanType = String(contentType || '').split(';')[0].trim().toLowerCase()
  if (cleanType === 'image/jpeg' || cleanType === 'image/jpg') return 'jpg'
  if (cleanType === 'image/png') return 'png'
  if (looksLikeJpeg(bytes)) return 'jpg'
  if (looksLikePng(bytes)) return 'png'
  const m = String(url || '').match(/\.([a-z0-9]+)(?:[?#].*)?$/i)
  const ext = m ? m[1].toLowerCase() : ''
  return ['jpg', 'jpeg', 'png'].includes(ext) ? (ext === 'jpeg' ? 'jpg' : ext) : ''
}

function sourceNoteFor(candidate, source) {
  if (source.sourceNote) return source.sourceNote
  if (candidate.source === 'springer-title-search') return 'Springer Nature Cover Search image discovered via exact title search.'
  if (candidate.source === 'springer-index') return 'Springer Nature cover matched via link.springer.com alphabetical journal index.'
  if (candidate.source === 'mdpi-index') return 'MDPI official journal index logo.'
  if (candidate.source === 'frontiers-index') return 'Frontiers official journals list card image.'
  if (candidate.source === 'iop-page') return 'IOPscience journal page cover image.'
  if (candidate.source === 'rsc-index') return 'RSC official journals list cover image.'
  if (candidate.source === 'medsci-search') return 'MedSci (medsci.cn) third-party journal cover cache, matched by ISSN/title via journal search.'
  return 'Elsevier static journal cover image by ISSN/eISSN.'
}

function coverRoleFor(strategy) {
  if (strategy === 'mdpi-index') return 'publisher_journal_logo'
  if (strategy === 'frontiers-index') return 'publisher_journal_card_image'
  if (strategy === 'rsc-index') return 'publisher_journal_cover_image'
  if (strategy === 'medsci-search') return 'third_party_cover_cache'
  return 'publisher_static_cover'
}

async function downloadOne(candidate, opts) {
  const errors = []
  let sources = candidate.urls
  if (candidate.source === 'springer-title-search') {
    try {
      sources = await discoverSpringerCoverUrls(candidate, opts)
      if (!sources.length) errors.push('springer search: no journal id found')
    } catch (err) {
      errors.push(err && err.message ? err.message : String(err))
      sources = []
    }
  } else if (candidate.source === 'springer-index') {
    const id = opts.springerIndex
      ? titleKeys(candidate.title).map((key) => opts.springerIndex.get(key)).find(Boolean)
      : null
    if (id) {
      sources = [{ id, url: `https://covers.springernature.com/journals/jpg_width_153_pixels/${id}.jpg` }]
    } else {
      sources = []
      errors.push('springer-index: title not found in index')
    }
  } else if (candidate.source === 'mdpi-index') {
    const index = opts.mdpiIndex
    const source = index && (
      index.byIssn.get(candidate.issn) ||
      index.byIssn.get(candidate.eissn) ||
      index.byTitle.get(normTitle(candidate.title))
    )
    sources = source ? [source] : []
    if (!sources.length) errors.push('mdpi-index: title/ISSN not found in official index')
  } else if (candidate.source === 'frontiers-index') {
    const source = opts.frontiersIndex ? opts.frontiersIndex.get(normTitle(candidate.title)) : null
    sources = source ? [source] : await discoverFrontiersCoverUrls(candidate, opts)
    if (!sources.length) errors.push('frontiers-index: title not found in official list')
  } else if (candidate.source === 'iop-page') {
    sources = await discoverIopCoverUrls(candidate, opts)
    if (!sources.length) {
      errors.push((candidate._discoveryErrors || ['iop-page: no cover image found']).join('; '))
    }
  } else if (candidate.source === 'rsc-index') {
    const source = opts.rscIndex
      ? titleKeys(candidate.title).map((key) => opts.rscIndex.get(key)).find(Boolean)
      : null
    sources = source ? [source] : []
    if (!sources.length) errors.push('rsc-index: title not found in official list')
  } else if (candidate.source === 'medsci-search') {
    sources = await discoverMedsciCoverUrls(candidate, opts)
    if (!sources.length) {
      errors.push((candidate._discoveryErrors || ['medsci-search: no cover image found']).join('; '))
    }
  }

  for (const source of sources) {
    try {
      const res = await fetchWithTimeout(source.url, opts.timeoutMs)
      if (!res.ok) {
        errors.push(`${source.id}: ${res.status}`)
        continue
      }
      const contentType = res.headers.get('content-type') || ''
      const bytes = Buffer.from(await res.arrayBuffer())
      if (bytes.length < opts.minBytes) {
        errors.push(`${source.id}: too small (${bytes.length} bytes)`)
        continue
      }
      const ext = inferImageExt(contentType, bytes, source.url)
      if (!ext) {
        errors.push(`${source.id}: not supported image (${contentType || 'unknown type'})`)
        continue
      }

      const fileName = `${candidate.issn}.${ext}`
      const miniFile = path.join(opts.miniDir, fileName)
      const webFile = opts.webDir ? path.join(opts.webDir, fileName) : ''
      fs.writeFileSync(miniFile, bytes)
      if (webFile) fs.writeFileSync(webFile, bytes)

      return {
        ok: true,
        entry: Object.assign({
          issn: candidate.issn,
          eissn: candidate.eissn,
          title: candidate.title,
          publisher: candidate.publisher,
          cover_role: coverRoleFor(candidate.source),
          image_path: `/images/journals/${fileName}`,
          local_file: path.relative(root, miniFile).replace(/\\/g, '/'),
          source_cover_url: source.url,
          source_search_url: source.searchUrl,
          source_journal_page_url: source.pageUrl,
          source_strategy: candidate.source,
          source_note: sourceNoteFor(candidate, source),
          content_type: contentType,
          bytes: bytes.length,
          fetched_at: new Date().toISOString()
        }, webFile ? { web_file: path.relative(root, webFile).replace(/\\/g, '/') } : {})
      }
    } catch (err) {
      errors.push(`${source.id || source.url}: ${err && err.message ? err.message : String(err)}`)
    }
  }
  return { ok: false, error: errors.join('; ') || 'no candidate URL' }
}

function sortManifest(a, b) {
  return String(a.title || '').localeCompare(String(b.title || '')) ||
    String(a.issn || '').localeCompare(String(b.issn || ''))
}

function writeManifest(file, byIssn) {
  const journals = Array.from(byIssn.values()).sort(sortManifest)
  const manifest = {
    generated_at: new Date().toISOString().slice(0, 10),
    image_source: 'Mixed publisher static images and curated fallback sources.',
    usage_note: 'Cover images may have reuse restrictions; verify permission before public/commercial reuse.',
    count: journals.length,
    journals
  }
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  writeLocalConfig(DEFAULT_LOCAL_CONFIG, manifest)
  return manifest
}

function readExistingLocalKeys(file) {
  if (!fs.existsSync(file)) return new Set()
  const text = fs.readFileSync(file, 'utf8')
  return new Set(Array.from(text.matchAll(/['"](\d{4}-[\dX]{4})['"]\s*:/gi), (m) => m[1].toUpperCase()))
}

function writeLocalConfig(file, manifest) {
  const existingKeys = readExistingLocalKeys(file)
  const rows = []
  for (const item of manifest.journals || []) {
    const issn = normIssn(item.issn)
    const imagePath = String(item.image_path || `/images/journals/${issn}.jpg`)
    const ext = path.extname(imagePath).toLowerCase()
    if (!issn || (ext === '.jpg' && !existingKeys.has(issn))) continue
    const local = imagePath.charAt(0) === '/' ? imagePath : `/${imagePath}`
    const cloud = local.replace(/^\/+/, '')
    rows.push(`  '${issn}': { path: '${local}', cloudPath: '${cloud}' }`)
  }

  const text = `// Auto-generated from miniprogram/images/journals/manifest.json
// ISSNs whose cover filenames need explicit cloud-path mapping (for example png files).
// Bulk jpg covers are addressed by config/assets.js as images/journals/{ISSN}.jpg.
module.exports = {
${rows.sort().join(',\n')}
}
`
  fs.writeFileSync(file, text, 'utf8')
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  fs.mkdirSync(opts.miniDir, { recursive: true })
  if (opts.webDir) fs.mkdirSync(opts.webDir, { recursive: true })
  fs.mkdirSync(path.dirname(opts.report), { recursive: true })

  const journals = readJsonLines(opts.input)
  const manifest = readJson(opts.manifest, { journals: [] })
  const byIssn = new Map((manifest.journals || []).map((item) => [normIssn(item.issn), item]).filter(([issn]) => issn))
  const existing = scanExisting(opts.miniDir)
  const publisherRe = new RegExp(opts.publisherRegex, 'i')
  const allCandidates = []
  let skippedExisting = 0

  for (const journal of journals) {
    const candidate = buildCandidate(journal, opts, publisherRe)
    if (!candidate) continue
    if (!opts.force && existing.has(candidate.issn.toUpperCase())) {
      skippedExisting++
      continue
    }
    allCandidates.push(candidate)
  }

  const sliced = allCandidates.slice(opts.offset, opts.limit > 0 ? opts.offset + opts.limit : undefined)
  const candidates = sliced
  const report = {
    generated_at: new Date().toISOString(),
    input: path.relative(root, opts.input).replace(/\\/g, '/'),
    strategy: opts.strategy,
    publisher_regex: opts.publisherRegex,
    total_journals: journals.length,
    manifest_before: byIssn.size,
    matching_missing_candidates: allCandidates.length,
    skipped_existing: skippedExisting,
    offset: opts.offset,
    limit: opts.limit,
    dry_run: opts.dryRun,
    attempted: 0,
    downloaded: 0,
    failed: 0,
    successes: [],
    failures: []
  }

  console.log(`Input journals: ${journals.length}`)
  console.log(`Manifest covers before: ${byIssn.size}`)
  console.log(`Matching missing candidates: ${allCandidates.length}`)
  console.log(`Processing candidates: ${candidates.length}`)
  console.log(`Strategy: ${opts.strategy}`)

  if (opts.dryRun) {
    candidates.slice(0, 30).forEach((candidate) => {
      console.log(`${candidate.issn}\t${candidate.publisher}\t${candidate.title}\t${candidate.urls.map((u) => u.url).join(' | ')}`)
    })
    fs.writeFileSync(opts.report, JSON.stringify(report, null, 2) + '\n', 'utf8')
    console.log(`Dry-run report: ${path.relative(root, opts.report)}`)
    return
  }

  if (opts.strategy === 'springer-index') {
    console.log('Crawling Springer alphabetical journal index (server-rendered)...')
    opts.springerIndex = await crawlSpringerIndex(opts)
    console.log(`Springer index built: ${opts.springerIndex.size} journal titles`)
  } else if (opts.strategy === 'mdpi-index') {
    console.log('Crawling MDPI journal index...')
    opts.mdpiIndex = await crawlMdpiIndex(opts)
    console.log(`MDPI index built: ${opts.mdpiIndex.byIssn.size} ISSNs, ${opts.mdpiIndex.byTitle.size} titles`)
  } else if (opts.strategy === 'frontiers-index') {
    console.log('Crawling Frontiers journals list...')
    opts.frontiersIndex = await crawlFrontiersIndex(opts)
    console.log(`Frontiers index built: ${opts.frontiersIndex.size} titles`)
  } else if (opts.strategy === 'rsc-index') {
    console.log('Crawling RSC journals list...')
    opts.rscIndex = await crawlRscIndex(opts)
    console.log(`RSC index built: ${opts.rscIndex.size} titles`)
  }

  await runDownloadPool(candidates, opts, downloadOne, async (candidate, result) => {
      report.attempted++
      if (result.ok) {
        byIssn.set(result.entry.issn, { ...(byIssn.get(result.entry.issn) || {}), ...result.entry })
        existing.set(result.entry.issn.toUpperCase(), path.join(opts.miniDir, path.basename(result.entry.local_file)))
        report.downloaded++
        report.successes.push(result.entry)
        console.log(`OK ${report.downloaded}: ${result.entry.issn} ${result.entry.title} (${result.entry.bytes} bytes)`)
      } else {
        report.failed++
        if (report.failures.length < 200) {
          report.failures.push({
            issn: candidate.issn,
            title: candidate.title,
            publisher: candidate.publisher,
            error: result.error
          })
        }
      }

      if ((report.attempted % 100) === 0) {
        console.log(`Progress attempted=${report.attempted} downloaded=${report.downloaded} failed=${report.failed}`)
      }
  })
  if (opts.noManifestWrite) {
    report.manifest_after = byIssn.size
    report.manifest_write_skipped = true
  } else {
    const nextManifest = writeManifest(opts.manifest, byIssn)
    report.manifest_after = nextManifest.count
    report.manifest_path = path.relative(root, opts.manifest).replace(/\\/g, '/')
  }
  fs.writeFileSync(opts.report, JSON.stringify(report, null, 2) + '\n', 'utf8')

  console.log(`Manifest covers after: ${report.manifest_after}${opts.noManifestWrite ? ' (write skipped)' : ''}`)
  console.log(`Downloaded: ${report.downloaded}`)
  console.log(`Failed: ${report.failed}`)
  console.log(`Report: ${path.relative(root, opts.report)}`)
}

async function runDownloadPool(candidates, opts, downloadFn, onResult = async () => {}) {
  const concurrency = Math.max(1, Number(opts.concurrency) || 1)
  const maxDownloads = Math.max(0, Number(opts.maxDownloads) || 0)
  let index = 0
  let successful = 0
  // 成功预算按"租约"计（含在途任务）：租约总数不超过 maxDownloads，失败即释放。
  // 既严格不超发成功上限，又保持滚动并发——空出的 worker 立刻领取下一个候选，
  // 不像分批屏障那样每批都被最慢一条（最长 20s 超时）拖住。
  let leased = 0

  async function worker() {
    while (index < candidates.length) {
      if (maxDownloads && leased >= maxDownloads) return
      leased++
      const candidate = candidates[index++]
      const result = await downloadFn(candidate, opts)
      if (result && result.ok) successful++
      else leased-- // 失败释放预算，由本 worker 或其它在途 worker 继续领取
      await onResult(candidate, result)
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return { attempted: index, successful }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : err)
    process.exit(1)
  })
}

module.exports = { runDownloadPool }
