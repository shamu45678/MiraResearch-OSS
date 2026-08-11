#!/usr/bin/env node
/**
 * download-en-covers.js —— 英文封面「匹配缺失 ISSN + 并发下载」
 * ------------------------------------------------------------------
 * 与 match-harvest-covers.js 同逻辑（按刊名 norm 匹配、竖版/尺寸校验），
 * 但用并发池提速，专供 T&F/SAGE 等数千本的大批量。
 *
 * 用法：node scripts/download-en-covers.js <harvest1.json> [harvest2.json ...]
 * 产物：scripts/out/journal-covers-cn-batch/{ISSN}.{jpg|png} + scripts/out/en-batch-matched.json
 * 可调：MIN_W(默认180) MIN_BYTES(默认3000) CONC(默认12) 环境变量。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const execFileP = promisify(execFile)

const ROOT = path.resolve(__dirname, '..')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const COVER_DONE = path.join(ROOT, 'scripts/out/journal-covers')
const OUT_DIR = path.join(ROOT, 'scripts/out/journal-covers-cn-batch')
const MATCHED = path.join(ROOT, 'scripts/out/en-batch-matched.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
const MIN_W = Number(process.env.MIN_W) || 180
const MIN_BYTES = Number(process.env.MIN_BYTES) || 3000
const CONC = Number(process.env.CONC) || 12

function norm(s){return String(s||'').toLowerCase().replace(/[\s　]+/g,'').replace(/[’'"“”·．.,:：;；\-—_()（）\[\]&]/g,'').replace(/journal|thejournalof|zhongguo/g,'').trim()}
function imageKind(b){ if(b[0]===0x89&&b[1]===0x50)return 'png'; if(b[0]===0xff&&b[1]===0xd8)return 'jpg'; return null }
function imageDim(b){
  if(b[0]===0x89&&b[1]===0x50) return {w:b.readUInt32BE(16),h:b.readUInt32BE(20)}
  if(b[0]===0xff&&b[1]===0xd8){let o=2;while(o+9<b.length){if(b[o]!==0xff){o++;continue}const m=b[o+1];if(m>=0xc0&&m<=0xcf&&m!==0xc4&&m!==0xc8&&m!==0xcc)return{h:b.readUInt16BE(o+5),w:b.readUInt16BE(o+7)};o+=2+b.readUInt16BE(o+2)}}
  return null
}
async function curlGet(url, referer){
  try{
    const args=['-sL','--max-time','25','-A',UA, ...(referer?['-e',referer]:[]), url]
    const { stdout } = await execFileP('curl', args, { maxBuffer: 60*1024*1024, encoding: 'buffer' })
    return stdout && stdout.length ? stdout : null
  }catch(e){ return null }
}
async function fetchBuf(url, referer){
  const ctrl=new AbortController(); const t=setTimeout(()=>ctrl.abort(),25000)
  try{
    const res=await fetch(url,{redirect:'follow',signal:ctrl.signal,headers:{'user-agent':UA,accept:'image/*,*/*;q=0.8',...(referer?{referer}:{})}})
    if(!res.ok) return null
    return Buffer.from(await res.arrayBuffer())
  }catch(e){ return null }
  finally{ clearTimeout(t) }
}
async function dl(url, referer){
  // node fetch 优先，失败(含 TLS/连接层被拦，如 SAGE)转 curl 兜底
  let buf = await fetchBuf(url, referer)
  if(!buf || !imageKind(buf)) { const c = await curlGet(url, referer); if(c) buf = c }
  if(!buf) return {ok:false,reason:'fetch+curl failed'}
  const kind=imageKind(buf); if(!kind) return {ok:false,reason:'not-image'}
  if(buf.length<MIN_BYTES) return {ok:false,reason:'too-small'}
  const dim=imageDim(buf)
  if(dim && (dim.w<MIN_W || !(dim.h>=dim.w*1.15))) return {ok:false,reason:`bad-dim ${dim.w}x${dim.h}`}
  return {ok:true,buf,kind,dim,finalUrl:url}
}

async function main(){
  const files=process.argv.slice(2)
  if(!files.length){ console.error('usage: node scripts/download-en-covers.js <harvest.json> ...'); process.exit(1) }
  let harvest=[]
  for(const f of files){ const j=JSON.parse(fs.readFileSync(path.resolve(f),'utf8')); harvest.push(...(Array.isArray(j)?j:(j.rows||[]))) }

  const have=new Set(fs.readdirSync(COVER_DONE).map(f=>f.replace(/\.(jpg|jpeg|png|webp|gif)$/i,'')))
  const idx=new Map()
  for(const line of fs.readFileSync(IMPORT,'utf8').split('\n').filter(Boolean)){
    let j;try{j=JSON.parse(line)}catch{continue}
    const coverKey=String(j.issn||j.eissn||'').trim(); if(!coverKey) continue
    if(have.has(j.issn)||have.has(j.eissn)) continue
    for(const k of [j.title,j.alt_title,j.abbr]){const n=norm(k); if(n&&!idx.has(n)) idx.set(n,{coverKey,title:j.title})}
  }
  fs.mkdirSync(OUT_DIR,{recursive:true})

  // 先匹配，去重（同一 coverKey 只下一次）
  const tasks=[]; const usedKey=new Set()
  for(const h of harvest){
    const j=idx.get(norm(h.title)); if(!j) continue
    if(usedKey.has(j.coverKey)) continue; usedKey.add(j.coverKey)
    // 若批量目录已存在则跳过（可断点续跑）
    if(fs.existsSync(path.join(OUT_DIR,j.coverKey+'.jpg'))||fs.existsSync(path.join(OUT_DIR,j.coverKey+'.png'))) continue
    tasks.push({h,j})
  }
  console.log(`匹配缺失并待下载: ${tasks.length}（并发 ${CONC}）`)

  const matched=[]; let done=0, ok=0, fail=0
  let i=0
  async function worker(){
    while(i<tasks.length){
      const {h,j}=tasks[i++]
      const r=await dl(h.url,h.page)
      done++
      if(r.ok){ ok++; fs.writeFileSync(path.join(OUT_DIR,`${j.coverKey}.${r.kind}`),r.buf)
        matched.push({issn:j.coverKey,title:j.title,cover_url:r.finalUrl||h.url,dim:`${r.dim?r.dim.w:'?'}x${r.dim?r.dim.h:'?'}`,bytes:r.buf.length}) }
      else fail++
      if(done%100===0) console.log(`  ${done}/${tasks.length}  ok=${ok} fail=${fail}`)
    }
  }
  await Promise.all(Array.from({length:CONC},()=>worker()))
  fs.writeFileSync(MATCHED, JSON.stringify(matched,null,2))
  console.log(`\n—— 下载完成：成功 ${ok}，失败 ${fail}（共匹配 ${tasks.length}）——`)
  console.log('封面:', path.relative(ROOT,OUT_DIR))
  console.log('明细:', path.relative(ROOT,MATCHED))
}
main()
