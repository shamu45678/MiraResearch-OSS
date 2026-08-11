#!/usr/bin/env node
/**
 * 一次性(20260710):下载 IGI Global 缺封面命中列表 out/igi-compact-result.json
 * (格式 [expected_issn, matched, filename, returned_issn]) 到共享批次目录
 * scripts/out/journal-covers-cn-batch/{ISSN}.{ext}，供 build-integrate-thumbs.js 拾取。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'scripts/out/journal-covers-cn-batch')
const rows = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/out/igi-compact-result.json'), 'utf8'))
const BASE = 'https://coverimages.igi-global.com/cover-images/covers/'

function imageKind(b){ if(b[0]===0x89&&b[1]===0x50)return 'png'; if(b[0]===0xff&&b[1]===0xd8)return 'jpg'; if(b[0]===0x52&&b[1]===0x49)return 'webp'; return null }

async function main(){
  fs.mkdirSync(OUT_DIR, {recursive:true})
  const tasks = rows.filter(r => r[1]===1 && r[2])
  console.log(`待下载: ${tasks.length}`)
  let ok=0, fail=0
  const failures=[]
  for (const [issn,,fname] of tasks) {
    const url = BASE + fname
    try{
      const res = await fetch(url)
      if(!res.ok) { fail++; failures.push([issn,'http-'+res.status]); continue }
      const buf = Buffer.from(await res.arrayBuffer())
      const kind = imageKind(buf)
      if(!kind || buf.length < 2000) { fail++; failures.push([issn,'bad-image '+buf.length]); continue }
      fs.writeFileSync(path.join(OUT_DIR, `${issn}.${kind}`), buf)
      ok++
    }catch(e){ fail++; failures.push([issn, e.message]) }
  }
  console.log(`完成: ok=${ok} fail=${fail}`)
  if(failures.length) console.log('失败:', JSON.stringify(failures))
}
main()
