#!/usr/bin/env node
/**
 * De Gruyter Brill 封面收割（纯 curl，无浏览器/校验）:
 *  sitemap-journals → 616 keys → 抓刊页取 print/online ISSN → 匹配缺失集合
 *  → 下载确定性封面 https://www.degruyterbrill.com/document/cover/journal_key/<KEY大写>/product
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const execFileP = promisify(execFile)

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'scripts/out/journal-covers-cn-batch')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
const CONC = 8, MIN_W = 150, MIN_BYTES = 3000
fs.mkdirSync(OUT, { recursive: true })

// 缺失 De Gruyter 集合：任意 issn/eissn → 主 issn（作文件名）
const missing = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/out/dg-missing-20260707.json'), 'utf8'))
const issnToPrimary = new Map()
for (const j of missing) {
  const primary = j.issn || j.eissn
  if (j.issn) issnToPrimary.set(j.issn, primary)
  if (j.eissn) issnToPrimary.set(j.eissn, primary)
}

// sitemap keys
const sm = fs.readFileSync(path.join(ROOT, 'scripts/out/dg-sitemap-journals.xml'), 'utf8')
const keys = [...new Set((sm.match(/journal\/key\/([^\/<]+)\/html/g) || []).map(s => s.match(/key\/([^\/<]+)\/html/)[1]))]
console.log('sitemap keys:', keys.length, '| 缺失集合:', missing.length)

function imgKind(b){ if(b[0]===0x89&&b[1]===0x50)return 'png'; if(b[0]===0xff&&b[1]===0xd8)return 'jpg'; return null }
function imgDim(b){ if(b[0]===0xff&&b[1]===0xd8){let o=2;while(o+9<b.length){if(b[o]!==0xff){o++;continue}const m=b[o+1];if(m>=0xc0&&m<=0xcf&&m!==0xc4&&m!==0xc8&&m!==0xcc)return{h:b.readUInt16BE(o+5),w:b.readUInt16BE(o+7)};o+=2+b.readUInt16BE(o+2)}}return null }

async function curlText(url){ const { stdout } = await execFileP('curl', ['-sL','--max-time','25','-A',UA,url], { maxBuffer: 40*1024*1024 }); return stdout }
async function curlBuf(url){ const { stdout } = await execFileP('curl', ['-sL','--max-time','25','-A',UA,url], { maxBuffer: 40*1024*1024, encoding: 'buffer' }); return stdout }

async function main(){
  let matched = 0, ok = 0, fail = 0, nomatch = 0
  const report = []
  let idx = 0
  async function worker(){
    while (idx < keys.length) {
      const key = keys[idx++]
      try {
        const html = await curlText(`https://www.degruyterbrill.com/journal/key/${key}/html`)
        const issns = [...html.matchAll(/class="issn (?:online|print)Issn">([0-9]{4}-[0-9]{3}[0-9xX])/gi)].map(m => m[1])
        let primary = null
        for (const s of issns) { if (issnToPrimary.has(s)) { primary = issnToPrimary.get(s); break } }
        if (!primary) { nomatch++; continue }
        matched++
        if (fs.existsSync(path.join(OUT, primary+'.jpg')) || fs.existsSync(path.join(OUT, primary+'.png'))) { ok++; continue }
        const buf = await curlBuf(`https://www.degruyterbrill.com/document/cover/journal_key/${key.toUpperCase()}/product`)
        const kind = imgKind(buf)
        if (!kind || buf.length < MIN_BYTES) { fail++; report.push({key,primary,reason:'bad/small'}); continue }
        const d = imgDim(buf)
        if (d && (d.w < MIN_W || !(d.h >= d.w*1.1))) { fail++; report.push({key,primary,reason:`dim ${d.w}x${d.h}`}); continue }
        fs.writeFileSync(path.join(OUT, `${primary}.${kind}`), buf)
        ok++
      } catch (e) { fail++; report.push({key,reason:String(e.message||e).slice(0,50)}) }
      if ((matched)%50===0 && matched) console.log(`  matched=${matched} ok=${ok} fail=${fail}`)
    }
  }
  await Promise.all(Array.from({length:CONC},()=>worker()))
  console.log(`\nDe Gruyter 完成: 命中缺失 ${matched}, 封面成功 ${ok}, 失败 ${fail}, 未命中 ${nomatch}`)
  fs.writeFileSync(path.join(ROOT,'scripts/out/dg-cover-report-20260707.json'), JSON.stringify({matched,ok,fail,nomatch,failures:report.slice(0,40)},null,2))
}
main()
