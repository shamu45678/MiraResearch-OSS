// lib/engine.js —— 引用生成引擎（基于 Citation.js / citeproc-js）
//
// 设计要点：
//  - 绝不手写各格式字符串拼接，全部交给 citeproc-js 按 CSL 样式渲染。
//  - 按需把本地 styles/*.csl 与 locales/*.xml 注册进 Citation.js。
//  - 输入支持：CSL-JSON 对象（DOI/标题取得）、BibTeX 字符串、RIS 字符串。
const fs = require('fs')
const path = require('path')
const { Cite, plugins } = require('@citation-js/core')
require('@citation-js/plugin-bibtex') // 解析 BibTeX 输入
require('@citation-js/plugin-ris')    // 解析 RIS 输入
require('@citation-js/plugin-doi')    // 兜底：允许直接传 DOI 字符串（主路径仍走 lib/doi.js）
require('@citation-js/plugin-csl')    // citeproc 输出
const { STYLES, LOCALES } = require('../config')

let _localesRegistered = false
const _registeredStyles = new Set()

function normalizeStyleId(id) {
  return STYLE_ALIASES[id] || id
}

function resolveStyles(styleIds) {
  const ids = (styleIds && styleIds.length) ? styleIds.map(normalizeStyleId) : STYLES.map((s) => s.id)
  return ids.map((id) => STYLES.find((s) => s.id === id)).filter(Boolean)
}

/** 把本地 CSL 样式与 locale 注册进 Citation.js（按需注册，复用云函数热实例） */
function ensureRegistered(styleIds) {
  const config = plugins.config.get('@csl')

  if (!_localesRegistered) {
    const localeDir = path.join(__dirname, '..', 'locales')
    for (const lang of LOCALES) {
      const xml = fs.readFileSync(path.join(localeDir, `locales-${lang}.xml`), 'utf8')
      config.locales.add(lang, xml)
    }
    _localesRegistered = true
  }

  const styleDir = path.join(__dirname, '..', 'styles')
  for (const s of resolveStyles(styleIds)) {
    if (_registeredStyles.has(s.id)) continue
    const xml = fs.readFileSync(path.join(styleDir, s.file), 'utf8')
    config.templates.add(s.id, xml)
    _registeredStyles.add(s.id)
  }
}

/** 返回样式清单（供前端选择器使用） */
function listStyles() {
  return STYLES.map((s) => ({ id: s.id, name: s.name, lang: s.lang }))
}

const STYLE_ALIASES = {
  chicago: 'chicago-author-date',
  'chicago-author-date-18th': 'chicago-author-date',
  gbt: 'gb-t-7714-2015-numeric',
  gb7714: 'gb-t-7714-2015-numeric',
  'gb-t-7714': 'gb-t-7714-2015-numeric',
  gb7714authordate: 'gb-t-7714-2015-author-date',
  'gb-t-7714-author-date': 'gb-t-7714-2015-author-date'
}

const DOI_RE = /^(https?:\/\/(dx\.)?doi\.org\/|doi:)?10\.\d{4,9}\/\S+$/i

/** 把输入按空白/逗号/分号切成多个 token（用于多条 DOI） */
function splitTokens(input) {
  return String(input)
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** 把输入按行切成多个标题（标题中可能包含逗号/冒号，不按标点拆分） */
function splitTitleLines(input) {
  return String(input || '')
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** 输入类型自动识别（支持一行或多行多条 DOI） */
function detectType(input) {
  const s = String(input).trim()
  if (/^\s*@\w+\s*\{/.test(s)) return 'bibtex'
  if (/^\s*TY\s+-\s+/m.test(s)) return 'ris'
  const tokens = splitTokens(s)
  if (tokens.length && tokens.every((t) => DOI_RE.test(t))) return 'doi'
  if (s.length >= 4) return 'title'
  return 'unknown'
}

/** 取条目标题（CSL title 可能是字符串或数组） */
function entryTitle(entry) {
  const t = entry && entry.title
  if (Array.isArray(t)) return t[0] || ''
  return t || ''
}

/** 用指定样式把单条 Cite 渲染成多种格式 */
function renderOne(cite, ids, lang) {
  return ids.map((id) => {
    const styleId = normalizeStyleId(id)
    const style = STYLES.find((s) => s.id === styleId)
    if (!style) return { styleId: id, name: id, error: '未知引用格式' }
    try {
      const options = { template: style.id, lang: lang || style.lang }
      const text = cite.format('bibliography', { ...options, format: 'text' }).trim()
      const html = cite.format('bibliography', { ...options, format: 'html' }).trim()
      return { styleId: style.id, name: style.name, text, html }
    } catch (e) {
      return { styleId: style.id, name: style.name, error: e.message || String(e) }
    }
  })
}

/**
 * 把一条/多条文献「按条目」渲染为多种引用格式
 * @param {object|object[]|string} input CSL-JSON 对象/数组 / BibTeX 字符串 / RIS 字符串
 * @param {string[]} styleIds 需要的样式 id；为空则全部
 * @param {string} [lang] 强制渲染语言；为空则用样式默认 lang
 * @returns {Promise<Array<{title,doi,results:Array<{styleId,name,text?,html?,error?}>}>>}
 */
async function formatEntries(input, styleIds, lang) {
  const ids = (styleIds && styleIds.length) ? styleIds : STYLES.map((s) => s.id)
  ensureRegistered(ids)
  const cite = await Cite.async(input)
  const entries = cite.data || []
  return entries.map((entry) => ({
    title: entryTitle(entry),
    doi: entry.DOI || '',
    csl: entry,
    results: renderOne(new Cite(entry), ids, lang)
  }))
}

module.exports = { ensureRegistered, listStyles, detectType, splitTokens, splitTitleLines, formatEntries }
