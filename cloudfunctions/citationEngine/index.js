// citationEngine —— 引用生成引擎云函数
//
// action:
//   'styles'  返回内置样式清单
//   'format'  入参 { type:'auto'|'doi'|'title'|'bibtex'|'ris', raw, styleIds?, lang?, mailto? }
//             输出 { meta, items:[{title,doi,results:[{styleId,name,text,html|error}]}], errors:[{input,error}] }
//             一次可识别多条：DOI 用空白/逗号/分号分隔；标题一行一条；BibTeX/RIS 含多个条目块。
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const engine = require('./lib/engine')
const { fetchCslByDoi, fetchCslByTitle } = require('./lib/doi')
const { DEFAULT_MAILTO } = require('./config')

const ok = (data) => ({ success: true, data })
const fail = (error) => ({ success: false, error })

/** 批量取多条 DOI 的 CSL-JSON：单条失败不影响其它，失败项收进 errors */
async function fetchManyCsl(dois, mailto) {
  const settled = await Promise.allSettled(dois.map((d) => fetchCslByDoi(d, mailto)))
  const csls = []
  const errors = []
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') csls.push(r.value)
    else errors.push({ input: dois[i], error: (r.reason && r.reason.message) || String(r.reason) })
  })
  return { csls, errors }
}

/** 批量按标题检索 CSL-JSON：一条标题失败不影响其它，失败项收进 errors */
async function fetchManyTitleCsl(titles, mailto) {
  // 标题检索可能触发第三方匿名限流；限并发 2 而非全量并行，避免一个批次自相竞争，
  // 也避免完全串行时多条慢标题（Crossref 失败转 Semantic Scholar 重试）叠加撞上云函数总超时。
  // 单条失败不影响其它标题。
  const results = new Array(titles.length)
  let cursor = 0
  async function worker() {
    while (cursor < titles.length) {
      const i = cursor++
      try {
        results[i] = { ok: true, csl: await fetchCslByTitle(titles[i], mailto) }
      } catch (error) {
        results[i] = { ok: false, input: titles[i], error: (error && error.message) || String(error) }
      }
    }
  }
  await Promise.all([worker(), worker()])
  const csls = []
  const errors = []
  for (const r of results) {
    if (!r) continue
    if (r.ok) csls.push(r.csl)
    else errors.push({ input: r.input, error: r.error })
  }
  return { csls, errors }
}

async function handleFormat(event) {
  const { type = 'auto', raw = '', styleIds, lang, mailto, entries, sourceType } = event
  const input = String(raw || '').trim()

  const detected = (type === 'csljson' || type === 'csl') ? 'csljson' : (type === 'auto' ? engine.detectType(input) : type)
  const meta = { inputType: detected }
  let items = []
  let errors = []

  if (detected === 'csljson') {
    const source = Array.isArray(entries) ? entries : (entries ? [entries] : [])
    if (!source.length) throw new Error('缺少可复用的 CSL-JSON 元数据')
    meta.inputType = sourceType || 'csljson'
    items = await engine.formatEntries(source, styleIds, lang)
  } else if (detected === 'doi') {
    if (!input) throw new Error('请输入 DOI、标题、BibTeX 或 RIS 内容')
    // 经 CrossRef 取 CSL-JSON 元数据，支持多条
    const dois = engine.splitTokens(input)
    const fetched = await fetchManyCsl(dois, mailto || DEFAULT_MAILTO)
    errors = fetched.errors
    if (!fetched.csls.length) {
      throw new Error(errors[0] ? `DOI 解析失败：${errors[0].error}` : 'DOI 解析失败')
    }
    items = await engine.formatEntries(fetched.csls, styleIds, lang)
  } else if (detected === 'title') {
    if (!input) throw new Error('请输入 DOI、标题、BibTeX 或 RIS 内容')
    const titles = engine.splitTitleLines(input)
    const fetched = await fetchManyTitleCsl(titles, mailto || DEFAULT_MAILTO)
    errors = fetched.errors
    if (!fetched.csls.length) {
      throw new Error(errors[0] ? `标题解析失败：${errors[0].error}` : '标题解析失败')
    }
    items = await engine.formatEntries(fetched.csls, styleIds, lang)
  } else {
    if (!input) throw new Error('请输入 DOI、标题、BibTeX 或 RIS 内容')
    if (detected === 'unknown') meta.inputType = 'auto' // 交给 Citation.js 尽力识别（兜底）
    items = await engine.formatEntries(input, styleIds, lang)
  }

  meta.count = items.length
  return { meta, items, errors }
}

exports.main = async (event = {}) => {
  const action = event.action || 'format'
  try {
    if (action === 'styles') return ok(engine.listStyles())
    if (action === 'format') return ok(await handleFormat(event))
    return fail(`未知 action：${action}`)
  } catch (e) {
    return fail(e && e.message ? e.message : String(e))
  }
}
