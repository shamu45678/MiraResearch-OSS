#!/usr/bin/env node
/** 下载 LWW 封面:输入 [{issn,url}] → journal-covers-cn-batch/{issn}.jpg，带竖版/尺寸质检 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const IN = process.argv[2] || path.join(ROOT, 'scripts/out/lww-cover-urls-20260707.json')
const OUT = path.join(ROOT, 'scripts/out/journal-covers-cn-batch')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
const MIN_W = 140, MIN_BYTES = 3000
fs.mkdirSync(OUT, { recursive: true })

function imgKind(b){ if(b[0]===0x89&&b[1]===0x50)return 'png'; if(b[0]===0xff&&b[1]===0xd8)return 'jpg'; return null }
function imgDim(b){
  if(b[0]===0x89&&b[1]===0x50) return {w:b.readUInt32BE(16),h:b.readUInt32BE(20)}
  if(b[0]===0xff&&b[1]===0xd8){let o=2;while(o+9<b.length){if(b[o]!==0xff){o++;continue}const m=b[o+1];if(m>=0xc0&&m<=0xcf&&m!==0xc4&&m!==0xc8&&m!==0xcc)return{h:b.readUInt16BE(o+5),w:b.readUInt16BE(o+7)};o+=2+b.readUInt16BE(o+2)}}
  return null
}

const items = JSON.parse(fs.readFileSync(IN, 'utf8'))
let ok=0, fail=0, skip=0
const failures=[]
for (const { issn, url } of items) {
  if (fs.existsSync(path.join(OUT, issn+'.jpg')) || fs.existsSync(path.join(OUT, issn+'.png'))) { skip++; continue }
  try {
    const tmp = path.join(OUT, issn+'.tmp')
    execFileSync('curl', ['-sL','--max-time','25','-A',UA,'-o',tmp,url], { stdio: 'ignore' })
    const b = fs.readFileSync(tmp); fs.unlinkSync(tmp)
    const kind = imgKind(b)
    if (!kind) { fail++; failures.push({issn,reason:'not-image'}); continue }
    if (b.length < MIN_BYTES) { fail++; failures.push({issn,reason:'too-small '+b.length}); continue }
    const d = imgDim(b)
    if (d && (d.w < MIN_W || !(d.h >= d.w*1.10))) { fail++; failures.push({issn,reason:`bad-dim ${d.w}x${d.h}`}); continue }
    fs.writeFileSync(path.join(OUT, `${issn}.${kind}`), b)
    ok++
  } catch (e) { fail++; failures.push({issn,reason:String(e.message||e).slice(0,60)}) }
}
console.log(`LWW 下载完成: 成功 ${ok}, 失败 ${fail}, 已存在跳过 ${skip} (共 ${items.length})`)
if (failures.length) console.log('失败样例:', JSON.stringify(failures.slice(0,10)))
fs.writeFileSync(path.join(ROOT,'scripts/out/lww-download-report-20260707.json'), JSON.stringify({ok,fail,skip,failures},null,2))
