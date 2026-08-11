const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const sourcesPath = path.join(__dirname, 'journal-cover-sources.json')
const manifestPath = path.join(root, 'miniprogram', 'images', 'journals', 'manifest.json')
const localConfigPath = path.join(root, 'miniprogram', 'config', 'localJournalCovers.js')
const miniDir = path.join(root, 'scripts', 'out', 'journal-covers')
const webDir = ''

const CONTENT_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif'
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function inferExt(contentType, url) {
  const cleanType = String(contentType || '').split(';')[0].trim().toLowerCase()
  if (CONTENT_EXT[cleanType]) return CONTENT_EXT[cleanType]
  const m = String(url || '').match(/\.([a-z0-9]+)(?:[?#].*)?$/i)
  return m ? m[1].toLowerCase() : 'jpg'
}

function sortByTitle(a, b) {
  return String(a.title || '').localeCompare(String(b.title || '')) ||
    String(a.issn || '').localeCompare(String(b.issn || ''))
}

function toLocalConfig(journals) {
  const rows = journals
    .slice()
    .sort((a, b) => String(a.issn || '').localeCompare(String(b.issn || '')))
    .map((j) => {
      const local = String(j.image_path || `/images/journals/${j.issn}.jpg`)
      const cloud = local.replace(/^\/+/, '')
      return `  '${j.issn}': { path: '${local}', cloudPath: '${cloud}' }`
    })
  return `// Auto-generated from miniprogram/images/journals/manifest.json
// ISSNs that have a bundled/uploadable cover under /images/journals/.
// Used by config/assets.js journalCover() as an offline fallback and cloud-path whitelist.
module.exports = {
${rows.join(',\n')}
}
`
}

async function downloadCover(item) {
  const res = await fetch(item.image_url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'accept': 'image/png,image/jpeg,image/gif,image/*,*/*;q=0.8'
    }
  })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  const contentType = res.headers.get('content-type') || ''
  const ext = inferExt(contentType, res.url || item.image_url)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (!bytes.length) throw new Error('empty response')
  const filename = `${item.issn}.${ext}`
  const miniFile = path.join(miniDir, filename)
  const webFile = webDir ? path.join(webDir, filename) : ''
  fs.writeFileSync(miniFile, bytes)
  if (webFile) fs.writeFileSync(webFile, bytes)
  return {
    ...item,
    image_path: `/images/journals/${filename}`,
    local_file: path.relative(root, miniFile).replace(/\\/g, '/'),
    ...(webFile ? { web_file: path.relative(root, webFile).replace(/\\/g, '/') } : {}),
    source_cover_url: item.image_url,
    source_journal_page_url: item.page_url,
    content_type: contentType,
    bytes: bytes.length,
    fetched_at: new Date().toISOString()
  }
}

async function main() {
  const source = readJson(sourcesPath, { covers: [] })
  const manifest = readJson(manifestPath, { journals: [] })
  fs.mkdirSync(miniDir, { recursive: true })
  if (webDir) fs.mkdirSync(webDir, { recursive: true })

  const byIssn = new Map((manifest.journals || []).map((j) => [j.issn, j]))
  const downloaded = []
  const failed = []

  for (const item of source.covers || []) {
    if (!item.issn || !item.image_url) continue
    try {
      const result = await downloadCover(item)
      byIssn.set(result.issn, { ...(byIssn.get(result.issn) || {}), ...result })
      downloaded.push(result)
      console.log(`Fetched ${result.issn} ${result.title}: ${result.bytes} bytes`)
    } catch (err) {
      failed.push({ item, error: err && err.message ? err.message : String(err) })
      console.warn(`Skipped ${item.issn} ${item.title}: ${failed[failed.length - 1].error}`)
    }
  }

  const journals = Array.from(byIssn.values()).sort(sortByTitle)
  const nextManifest = {
    generated_at: new Date().toISOString().slice(0, 10),
    image_source: 'Mixed publisher pages and journal cover caches; see scripts/journal-cover-sources.json',
    usage_note: 'Cover images may have reuse restrictions; verify permission before public/commercial reuse.',
    count: journals.length,
    journals
  }
  fs.writeFileSync(manifestPath, JSON.stringify(nextManifest, null, 2) + '\n', 'utf8')
  fs.writeFileSync(localConfigPath, toLocalConfig(journals), 'utf8')
  console.log(`Updated ${path.relative(root, manifestPath)} with ${journals.length} covers`)
  console.log(`Updated ${path.relative(root, localConfigPath)}`)
  console.log(`Downloaded ${downloaded.length} configured covers`)
  if (failed.length) {
    console.warn(`Failed ${failed.length} configured covers`)
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err)
  process.exit(1)
})
