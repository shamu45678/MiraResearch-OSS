#!/usr/bin/env node
/**
 * match-harvest-covers.js —— 把浏览器收割的「刊名→封面URL」匹配到缺失 ISSN 并下载
 * ------------------------------------------------------------------
 * 输入：一个或多个 harvest JSON（形如 {rows:[{title,url,page}]} 或 [{title,url}]）。
 * 流程：按刊名（normalize 后匹配 title/alt_title/abbr）对到 journals.import.json 里
 *       尚无封面的期刊 → 下载封面 → 校验竖版且够大 → 存 scripts/out/journal-covers-cn-batch/。
 *
 * 用法：node scripts/match-harvest-covers.js <harvest1.json> [harvest2.json ...]
 * 产物：journal-covers-cn-batch/{ISSN}.{jpg|png} + cn-batch-matched.json（含 issn/title/url 供接入 sources）
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const IMPORT = path.join(ROOT, 'scripts/out/journals.import.json')
const COVER_DONE = path.join(ROOT, 'scripts/out/journal-covers')
const OUT_DIR = path.join(ROOT, 'scripts/out/journal-covers-cn-batch')
const MATCHED = path.join(ROOT, 'scripts/out/cn-batch-matched.json')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
const MIN_W = Number(process.env.MIN_W) || 240
const MIN_BYTES = Number(process.env.MIN_BYTES) || 12000
const CJK_RE = /[\u4e00-\u9fff]/
const BAD_COVER_URL_RE = /(errorcover|default(?:cover)?|nocover|no-cover|placeholder|logo|icon|banner|blank|spacer|alliance|\/NV_SKIN\/)/i

function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/[\s　]+/g, '')
    .replace(/[’'"“”·．.,:：;；\-—_()（）\[\]&]/g, '')
    .replace(/journal|thejournalof|zhongguo/g, '')
    .trim()
}
function normIssn(s) {
  const raw = String(s || '').toUpperCase().replace(/[^0-9X]/g, '')
  return /^\d{7}[\dX]$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : ''
}
function imageKind(b){ if(b[0]===0x89&&b[1]===0x50)return 'png'; if(b[0]===0xff&&b[1]===0xd8)return 'jpg'; return null }
function imageDim(b){
  if(b[0]===0x89&&b[1]===0x50) return {w:b.readUInt32BE(16),h:b.readUInt32BE(20)}
  if(b[0]===0xff&&b[1]===0xd8){let o=2;while(o+9<b.length){if(b[o]!==0xff){o++;continue}const m=b[o+1];if(m>=0xc0&&m<=0xcf&&m!==0xc4&&m!==0xc8&&m!==0xcc)return{h:b.readUInt16BE(o+5),w:b.readUInt16BE(o+7)};o+=2+b.readUInt16BE(o+2)}}
  return null
}
async function dl(url, referer){
  if (BAD_COVER_URL_RE.test(String(url || ''))) return {ok:false,reason:'placeholder-url'}
  const ctrl=new AbortController(); const t=setTimeout(()=>ctrl.abort(),25000)
  try{
    const res=await fetch(url,{redirect:'follow',signal:ctrl.signal,headers:{'user-agent':UA,accept:'image/*,*/*;q=0.8',...(referer?{referer}:{})}})
    if(!res.ok) return {ok:false,reason:'http '+res.status}
    if (BAD_COVER_URL_RE.test(String(res.url || ''))) return {ok:false,reason:'placeholder-url'}
    const buf=Buffer.from(await res.arrayBuffer())
    const kind=imageKind(buf); if(!kind) return {ok:false,reason:'not-image'}
    if(buf.length<MIN_BYTES) return {ok:false,reason:'too-small '+buf.length+'b'}
    const dim=imageDim(buf)
    if(dim && (dim.w<MIN_W || !(dim.h>=dim.w*1.15))) return {ok:false,reason:`bad-dim ${dim.w}x${dim.h}`}
    return {ok:true,buf,kind,dim,finalUrl:res.url}
  }catch(e){ return {ok:false,reason:String(e&&e.message||e)} }
  finally{ clearTimeout(t) }
}

async function main(){
  const files = process.argv.slice(2)
  if(!files.length){ console.error('usage: node scripts/match-harvest-covers.js <harvest.json> ...'); process.exit(1) }
  // 1) 收割条目
  let harvest=[]
  for(const f of files){ const j=JSON.parse(fs.readFileSync(path.resolve(f),'utf8')); harvest.push(...(Array.isArray(j)?j:(j.rows||[]))) }
  // 2) 期刊索引（norm(title/alt_title) → journal），只保留缺封面的
  const have=new Set(fs.readdirSync(COVER_DONE).map(f=>f.replace(/\.(jpg|jpeg|png|webp|gif)$/i,'')))
  const idx=new Map()
  const idxIssn=new Map()
  for(const line of fs.readFileSync(IMPORT,'utf8').split('\n').filter(Boolean)){
    let j; try{j=JSON.parse(line)}catch{continue}
    if(!CJK_RE.test([j.title, j.alt_title].filter(Boolean).join(' '))) continue
    const coverKey = String(j.issn || j.eissn || '').trim()
    if(!coverKey) continue
    if(have.has(j.issn)||have.has(j.eissn)) continue
    j.coverKey = coverKey
    for(const id of [j.issn, j.eissn].map(normIssn).filter(Boolean)){ if(!idxIssn.has(id)) idxIssn.set(id,j) }
    for(const key of [j.title, j.alt_title, j.abbr]){ const n=norm(key); if(n&&!idx.has(n)) idx.set(n,j) }
  }
  fs.mkdirSync(OUT_DIR,{recursive:true})

  const matched=[], results=[]
  const doneIssn=new Set()
  for(const h of harvest){
    const n=norm(h.title)
    const hIssns = [h.issn, h.eissn].map(normIssn).filter(Boolean)
    const j = hIssns.map(id=>idxIssn.get(id)).find(Boolean) || idx.get(n)
    if(!j){ results.push({title:h.title,status:'no-issn-match'}); continue }
    const coverKey = j.coverKey || j.issn || j.eissn
    if(doneIssn.has(coverKey)) continue
    const r=await dl(h.url, h.page)
    if(!r.ok){ results.push({title:h.title,issn:coverKey,status:'dl-fail:'+r.reason,url:h.url}); continue }
    doneIssn.add(coverKey)
    fs.writeFileSync(path.join(OUT_DIR, `${coverKey}.${r.kind}`), r.buf)
    matched.push({issn:coverKey, title:j.title, harvest_title:h.title, cover_url:r.finalUrl||h.url, page_url:h.page||'', dim:`${r.dim?r.dim.w:'?'}x${r.dim?r.dim.h:'?'}`, bytes:r.buf.length})
    results.push({title:h.title,issn:coverKey,status:'OK',dim:`${r.dim?r.dim.w:'?'}x${r.dim?r.dim.h:'?'}`})
    console.log(`✓ ${coverKey} ${j.title}  ${r.dim?r.dim.w+'x'+r.dim.h:''}`)
  }
  fs.writeFileSync(MATCHED, JSON.stringify(matched,null,2))
  fs.writeFileSync(path.join(ROOT, 'scripts/out/cn-batch-results.json'), JSON.stringify(results,null,2))
  const okN=matched.length, noMatch=results.filter(r=>r.status==='no-issn-match').length, dlFail=results.filter(r=>String(r.status).startsWith('dl-fail')).length
  console.log(`\n—— 收割 ${harvest.length} 条 → 命中缺失并下载 ${okN} 张；未匹配 ISSN ${noMatch}；下载失败 ${dlFail} ——`)
  console.log('封面:', path.relative(ROOT,OUT_DIR))
  console.log('明细:', path.relative(ROOT,MATCHED))
}
main()
