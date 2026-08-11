#!/usr/bin/env node
/**
 * 一次性(20260710):下载 Thieme 缺封面命中列表 out/thieme-compact-result.json
 * (格式 [issn, "doi/cover_sm.jpg"]) 到共享批次目录 journal-covers-cn-batch。
 * 优先尝试 cover_big.jpg（更高清），失败则回退用列表给的 cover_sm.jpg。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'scripts/out/journal-covers-cn-batch')
const rows = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/out/thieme-compact-result.json'), 'utf8'))
const BASE = 'https://www.thieme-connect.de/media/'

function imageKind(b){ if(b[0]===0xff&&b[1]===0xd8)return 'jpg'; if(b[0]===0x89&&b[1]===0x50)return 'png'; return null }

async function tryFetch(url){
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 25000)
  try{
    const res = await fetch(url, {signal: ctrl.signal})
    if(!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return imageKind(buf) ? buf : null
  }catch(e){ return null }
  finally{ clearTimeout(t) }
}

async function main(){
  fs.mkdirSync(OUT_DIR, {recursive:true})
  const tasks = rows.filter(([issn]) => !fs.existsSync(path.join(OUT_DIR, `${issn}.jpg`)))
  console.log(`待下载: ${tasks.length}`)
  let ok=0, fail=0, i=0
  const failures=[]
  async function worker(){
    while(i<tasks.length){
      const [issn, relPath] = tasks[i++]
      const doi = relPath.split('/')[0]
      let buf = await tryFetch(BASE + doi + '/cover_big.jpg')
      if(!buf) buf = await tryFetch(BASE + relPath)
      if(!buf || buf.length < 2000){ fail++; failures.push(issn); continue }
      fs.writeFileSync(path.join(OUT_DIR, `${issn}.jpg`), buf)
      ok++
    }
  }
  await Promise.all(Array.from({length:2}, worker))
  console.log(`完成: ok=${ok} fail=${fail}`)
  if(failures.length) console.log('失败:', failures.join(','))
}
main()
