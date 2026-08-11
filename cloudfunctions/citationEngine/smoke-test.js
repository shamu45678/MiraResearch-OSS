// smoke-test.js —— 本地冒烟测试（仅开发验证用，不参与云端调用）
//   node smoke-test.js          测「双条目 BibTeX → 多格式」按条目拆分（离线、确定性）
//   node smoke-test.js --doi    额外联网测多条 DOI
//   node smoke-test.js --title  额外联网测标题检索
const engine = require('./lib/engine')
const { fetchCslByTitle, titleSimilarity } = require('./lib/doi')

// 两条文献，验证「多条一起识别 + 按条目拆分」
const BIBTEX = `@article{vaswani2017attention,
  title={Attention is all you need},
  author={Vaswani, Ashish and Shazeer, Noam and Parmar, Niki and Uszkoreit, Jakob and Jones, Llion and Gomez, Aidan N and Kaiser, {\\L}ukasz and Polosukhin, Illia},
  journal={Advances in Neural Information Processing Systems},
  volume={30},
  pages={5998--6008},
  year={2017}
}
@article{he2016resnet,
  title={Deep residual learning for image recognition},
  author={He, Kaiming and Zhang, Xiangyu and Ren, Shaoqing and Sun, Jian},
  journal={CVPR},
  pages={770--778},
  year={2016}
}`

;(async () => {
  console.log('=== 样式清单 ===')
  for (const s of engine.listStyles()) console.log(`  ${s.id}  (${s.lang})  ${s.name}`)

  console.log('\n=== 双条目 BibTeX → 按条目拆分 × 各样式 ===')
  const items = await engine.formatEntries(BIBTEX)
  let bad = 0
  let rich = 0
  if (items.length !== 2) {
    console.log(`  ERROR: 期望 2 条目，实际 ${items.length} 条`)
    bad++
  }
  items.forEach((item, i) => {
    console.log(`\n# 条目 ${i + 1}：${item.title}`)
    for (const r of item.results) {
      console.log(`  [${r.name}]`)
      if (r.text) console.log('    ' + r.text)
      else { console.log('    ERROR: ' + r.error); bad++ }
      if (r.html && /<(i|em|b|strong|span)\b/i.test(r.html)) rich++
    }
  })
  if (!rich) {
    console.log('\n  ERROR: 未检测到富文本 HTML 标记')
    bad++
  }

  const aliasItems = await engine.formatEntries(BIBTEX, ['chicago'])
  const chicagoAlias = aliasItems[0] && aliasItems[0].results && aliasItems[0].results[0]
  if (!chicagoAlias || !chicagoAlias.text || chicagoAlias.styleId !== 'chicago-author-date') {
    console.log('\n  ERROR: 旧样式 id chicago 未能兼容到 chicago-author-date')
    bad++
  }

  console.log('\n=== 标题输入识别（离线） ===')
  const titleInput = 'Attention Is All You Need'
  if (engine.detectType(titleInput) !== 'title') {
    console.log('  ERROR: 普通标题未识别为 title')
    bad++
  }
  const titleLines = engine.splitTitleLines(`${titleInput}\nDeep Residual Learning for Image Recognition`)
  if (titleLines.length !== 2) {
    console.log(`  ERROR: 标题按行切分失败，实际 ${titleLines.length} 条`)
    bad++
  }
  if (titleSimilarity(titleInput, 'Attention is all you need') < 0.99) {
    console.log('  ERROR: 标题相似度未命中大小写归一化')
    bad++
  }
  if (process.argv.includes('--doi')) {
    const { fetchCslByDoi } = require('./lib/doi')
    console.log('\n=== 多条 DOI 测试 ===')
    try {
      const dois = ['10.1038/nature14539', '10.1038/nature16961']
      const csls = []
      for (const d of dois) csls.push(await fetchCslByDoi(d, 'test@example.com'))
      const r = await engine.formatEntries(csls, ['gb-t-7714-2015-numeric', 'apa', 'ieee'])
      console.log(`  解析到 ${r.length} 条`)
      r.forEach((item) => {
        console.log(`  - ${item.title}`)
        for (const x of item.results) console.log(`      [${x.name}] ${x.text || ('ERR ' + x.error)}`)
      })
    } catch (e) {
      console.log('  DOI 测试失败/跳过：', e.message)
    }
  }

  if (process.argv.includes('--title')) {
    console.log('\n=== 标题检索测试 ===')
    try {
      const queries = [
        'Attention Is All You Need',
        'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding'
      ]
      for (const query of queries) {
        const csl = await fetchCslByTitle(query, 'test@example.com')
        const r = await engine.formatEntries([csl], ['apa'])
        console.log(`  解析到 ${r.length} 条：${r[0] && r[0].title}`)
        if (!r.length || titleSimilarity(query, r[0].title) < 0.75) bad++
      }
    } catch (e) {
      console.log('  标题测试失败：', e.message)
      bad++
    }
  }
  console.log(`\n=== 结果：${items.length} 条目；${bad} 处错误；${rich} 处含富文本 HTML 标记 ===`)
  process.exit(bad > 0 ? 1 : 0)
})().catch((e) => { console.error('FATAL', e); process.exit(1) })
