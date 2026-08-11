const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..', '..')
const seedPath = path.join(root, 'cloudfunctions', 'journalQuery', 'seedData.js')
const importPath = path.join(root, 'scripts', 'out', 'journals.import.json')
const outDir = path.join(__dirname, '..', 'data')
const outPath = path.join(outDir, 'journals.local.js')

function loadImportFile(file) {
  const rows = fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const { _id, updated_at, ...journal } = JSON.parse(line)
      return journal
    })

  return {
    journals: rows,
    note: 'For reference only; verify with the official database.',
    source: path.relative(root, file)
  }
}

function loadSeedFile(file) {
  delete require.cache[require.resolve(file)]
  const { SEED, NOTE } = require(file)
  if (!Array.isArray(SEED)) {
    throw new Error('cloudfunctions/journalQuery/seedData.js did not export SEED array')
  }
  return {
    journals: SEED,
    note: NOTE || '',
    source: path.relative(root, file)
  }
}

const data = fs.existsSync(importPath) ? loadImportFile(importPath) : loadSeedFile(seedPath)

fs.mkdirSync(outDir, { recursive: true })

const body = `// Generated locally by web/scripts/sync-journals.js from ${data.source}.
// This file may contain licensed data and is intentionally ignored by Git.
window.MIRA_JOURNAL_NOTE = ${JSON.stringify(data.note)};
window.MIRA_JOURNALS = ${JSON.stringify(data.journals)};
`

fs.writeFileSync(outPath, body, 'utf8')
console.log(`Synced ${data.journals.length} journals from ${data.source} to ${path.relative(root, outPath)}`)
