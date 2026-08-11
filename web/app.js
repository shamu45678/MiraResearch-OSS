(function () {
  const PAGE_SIZE = 10
  const STORE = {
    user: 'miraresearch.web.user',
    favorites: 'miraresearch.web.favorites',
    history: 'miraresearch.web.history',
    settings: 'miraresearch.web.settings',
    booted: 'miraresearch.web.booted'
  }

  const styles = [
    { id: 'apa', name: 'APA 7th' },
    { id: 'gbt', name: 'GB/T 7714-2015' },
    { id: 'ieee', name: 'IEEE' },
    { id: 'mla', name: 'MLA 9th' },
    { id: 'chicago', name: 'Chicago Author-Date' },
    { id: 'vancouver', name: 'Vancouver' }
  ]

  const sourceItems = [
    { title: '演示数据', source: '公开仓库虚构样例', desc: '默认记录仅用于验证页面与检索流程，不代表真实期刊或数据库收录。', updated: '2026-08-11' },
    { title: '自定义数据', source: '部署者自行配置', desc: '只应导入有权使用的数据，并保留来源、版本和许可说明。', updated: '2026-08-11' },
    { title: '文献引用解析', source: 'Crossref DOI Metadata / citeproc-js', desc: '参考文献条目解析与 CSL 样式渲染。', updated: '2026-08-11' }
  ]

  const guideQuick = [
    { n: '1', title: '查询期刊与会议', desc: '输入期刊或会议名称、ISSN、ISBN 或缩写，快速获取相关信息。' },
    { n: '2', title: '使用文献工具', desc: '生成参考文献，支持多种引用格式一键导出。' },
    { n: '3', title: '管理与收藏', desc: '收藏重要内容，查看历史记录，提升科研效率。' }
  ]

  const guideSections = [
    { key: 'journal', title: '信息查询使用方法', sub: '如何高效检索期刊与会议信息', desc: '在信息查询页输入期刊或会议名称 / ISSN / ISBN / 缩写，支持模糊匹配；点击结果进入详情，可查看期刊信息或会议目录信息。', route: 'journal' },
    { key: 'citation', title: '文献工具使用方法', sub: '如何生成和导出标准参考文献', desc: '在文献工具页粘贴 DOI、BibTeX 或 RIS，选择引用格式后点击解析，即可复制、收藏生成结果。', route: 'citation' },
    { key: 'fav', title: '收藏与历史记录', sub: '如何管理收藏内容和查看使用历史', desc: '期刊与文献都可加入收藏；查询历史会自动记录最近操作，可在个人中心随时回到收藏与历史。', route: 'favorites' },
    { key: 'faq', title: '常见问题', sub: '指标与引用格式如何校验', desc: '指标仅供科研辅助参考，正式投稿请以官方数据库为准；引用格式建议作为初稿，最终以目标期刊作者指南为准。' },
    { key: 'privacy', title: '隐私说明', sub: '了解我们如何保护你的个人信息', desc: '网页版演示数据保存在浏览器本地，不写入微信云开发数据；可在设置中清理本地缓存。' }
  ]

  const tools = [
    { id: 'journal', name: '信息查询', desc: '期刊信息 · 会议信息', image: './assets/ui/ic-journal.png', route: 'journal', tags: ['期刊信息', '会议信息'], action: '立即查询' },
    { id: 'citation', name: '文献工具', desc: '参考文献生成', image: './assets/ui/ic-citation.png', route: 'citation', tags: ['GB/T 7714', 'APA', 'IEEE'], action: '开始使用' }
  ]

  const commonTools = [
    { id: 'history', title: '查询历史', desc: '查看和管理历史查询记录', route: 'history' },
    { id: 'favorite', title: '我的收藏', desc: '管理收藏的期刊与文献', route: 'favorites' },
    { id: 'guide', title: '使用说明', desc: '了解功能使用方法与技巧', route: 'guide' },
    { id: 'data', title: '数据来源', desc: '查看数据来源与说明', route: 'data-source' }
  ]

  const tabs = [
    { route: 'home', label: '首页', icon: 'home', group: ['home'] },
    { route: 'tools', label: '工具', icon: 'tools', group: ['tools', 'journal', 'journal-detail', 'citation'] },
    { route: 'favorites', label: '收藏', icon: 'star', group: ['favorites'] },
    { route: 'profile', label: '我的', icon: 'me', group: ['profile', 'history', 'settings', 'feedback', 'data-source', 'guide'] }
  ]

  const state = {
    route: 'home',
    routeParam: '',
    topSearch: '',
    toast: '',
    journal: {
      keyword: '',
      searched: false,
      subject: '',
      quartile: '',
      oa: '',
      sort: 'relevance',
      page: 1
    },
    citation: {
      type: 'auto',
      style: 'apa',
      raw: '',
      parsed: false,
      items: [],
      page: 1,
      error: ''
    },
    favorites: {
      tab: 'journal',
      page: 1,
      manage: false
    },
    history: {
      tab: 'all',
      page: 1,
      sortAsc: false,
      manage: false
    },
    guideOpen: -1,
    feedback: {
      category: '功能建议',
      content: '',
      contact: ''
    },
    login: {
      open: false,
      identity: '',
      captchaInput: '',
      captchaAnswer: '',
      captchaQuestion: '',
      code: '',
      codeInput: '',
      sent: false
    }
  }

  const journals = (window.MIRA_JOURNALS || []).map(normalizeJournal)
  const note = window.MIRA_JOURNAL_NOTE || '数据仅供参考，非官方来源'
  const subjects = Array.from(new Set(journals.flatMap((j) => j.subjects || []))).sort((a, b) => a.localeCompare(b, 'zh-CN'))

  bootStorage()
  refreshCaptcha()
  parseHash()
  render()
  window.addEventListener('hashchange', () => {
    parseHash()
    render()
  })
  document.addEventListener('click', onClick)
  document.addEventListener('submit', onSubmit)
  document.addEventListener('input', onInput)
  document.addEventListener('change', onChange)

  function normalizeJournal(j, index) {
    const subjects = Array.isArray(j.subjects) ? j.subjects : []
    return {
      ...j,
      _index: index,
      title: j.title || '',
      alt_title: j.alt_title || '',
      abbr: j.abbr || '',
      issn: j.issn || '',
      eissn: j.eissn || '',
      subjects,
      ifText: valueOrDash(j.if_value),
      quartile: j.jcr_quartile || '-',
      categoryLabel: j.category || subjects[0] || '学术期刊',
      indexLabel: j.index_db || 'JCR',
      dataSource: j.data_source || '个人上传 / 公开元数据整理',
      source_note: j.source_note || note
    }
  }

  function bootStorage() {
    if (localStorage.getItem(STORE.booted)) return
    const now = Date.now()
    const favoriteJournals = journals.slice(0, 3).map((j, i) => ({
      _id: `fav-journal-${j.issn || i}`,
      kind: 'journal',
      title: j.title,
      created_at: now - (i + 1) * 3600000,
      payload: j
    }))
    const historyItems = journals.slice(0, 12).map((j, i) => ({
      _id: `hist-journal-${j.issn || i}`,
      kind: 'journal',
      title: j.title,
      summary: (j.subjects && j.subjects[0]) || '期刊',
      created_at: now - (i + 1) * 7200000,
      payload: { issn: j.issn, journal: j }
    }))
    writeJson(STORE.favorites, favoriteJournals)
    writeJson(STORE.history, historyItems)
    writeJson(STORE.settings, { defaultStyleId: 'apa', saveResults: true })
    localStorage.setItem(STORE.booted, '1')
  }

  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '')
    const parts = raw ? raw.split('/') : ['home']
    state.route = parts[0] || 'home'
    state.routeParam = parts.slice(1).map(decodeURIComponent).join('/')
  }

  function navigate(route, param) {
    const hash = param ? `#/${route}/${encodeURIComponent(param)}` : `#/${route}`
    if (location.hash === hash) {
      parseHash()
      render()
    } else {
      location.hash = hash
    }
  }

  function render() {
    const routeTitle = titleForRoute(state.route)
    document.getElementById('app').innerHTML = `
      <div class="app-shell">
        <aside class="sidebar">
          <button class="brand" data-action="nav" data-route="home" aria-label="MiraResearch 首页">
            <span class="brand-blue">Mira</span><span>Research</span>
          </button>
          <nav class="nav-list">
            ${tabs.map((tab) => {
              const active = isTabActive(tab)
              const icon = active ? `${tab.icon}-a` : tab.icon
              return `
                <button class="nav-item ${active ? 'active' : ''}" data-action="nav" data-route="${tab.route}">
                  <img src="./assets/tab/${icon}.png" alt="">
                  <span>${escapeHtml(tab.label)}</span>
                </button>
              `
            }).join('')}
          </nav>
        </aside>
        <main class="workspace">
          <section class="view" aria-label="${escapeAttr(routeTitle)}">
            ${renderRoute()}
          </section>
        </main>
      </div>
      ${state.login.open ? renderLoginModal() : ''}
      ${state.toast ? `<div class="toast">${escapeHtml(state.toast)}</div>` : ''}
    `
  }

  function renderRoute() {
    if (state.route === 'tools') return renderTools()
    if (state.route === 'journal') return renderJournal()
    if (state.route === 'journal-detail') return renderJournalDetail()
    if (state.route === 'citation') return renderCitation()
    if (state.route === 'favorites') return renderFavorites()
    if (state.route === 'history') return renderHistory()
    if (state.route === 'settings') return renderSettings()
    if (state.route === 'feedback') return renderFeedback()
    if (state.route === 'data-source') return renderDataSource()
    if (state.route === 'guide') return renderGuide()
    if (state.route === 'profile') return renderProfile()
    return renderHome()
  }

  function renderHome() {
    const recent = getHistory().slice(0, 3)
    return `
      <div class="hero-panel">
        <div class="hero-copy">
          <div class="brand-lg"><span class="brand-blue">Mira</span><span>Research</span></div>
          <p class="hero-sub">科研辅助，高效助力研究与学术写作</p>
          <form class="global-search" data-action="global-search">
            <input id="globalSearch" value="${escapeAttr(state.topSearch)}" placeholder="搜索期刊名称/ISSN/缩写">
            <button type="submit">搜索</button>
          </form>
        </div>
        <img src="./assets/ui/ill-flow.png" alt="" class="hero-asset">
      </div>
      <div class="tool-pair">
        ${tools.map((tool) => renderToolCard(tool)).join('')}
      </div>
      <div class="dashboard-grid">
        <div>
          <div class="panel">
            <div class="section-title">我的工具</div>
            <div class="service-grid">
              ${commonTools.map((item) => `
                <button class="service-card" data-action="nav" data-route="${item.route}">
                  <strong>${escapeHtml(item.title)}</strong>
                  <span>${escapeHtml(item.desc)}</span>
                </button>
              `).join('')}
            </div>
          </div>
          <div class="flow-banner">
            <div>
              <h2 class="flow-title">简化科研流程</h2>
              <p class="flow-desc">让研究与写作更高效</p>
              <span class="link-btn">了解更多 ›</span>
            </div>
            <img src="./assets/ui/ill-flow.png" alt="" class="flow-asset">
          </div>
        </div>
        <div class="panel">
          <div class="section-row">
            <div class="section-title" style="margin:0;">最近使用</div>
            <button class="link-btn" data-action="nav" data-route="history" style="font-size:12px;">查看全部 ›</button>
          </div>
          ${recent.length ? recent.map((item) => renderCompactRecord(item)).join('') : renderEmpty('暂无记录', '你还没有使用任何功能')}
        </div>
      </div>
    `
  }

  function renderTools() {
    return `
      <div class="page-title">
        <h1>核心功能</h1>
        <p>覆盖科研流程中的高频需求，助力研究更高效、更准确。</p>
      </div>
      <div class="core-tools">
        ${tools.map((tool) => `
          <article class="core-card">
            <img src="${tool.image}" alt="">
            <div>
              <h2>${escapeHtml(tool.name)}</h2>
              <p>${escapeHtml(tool.id === 'journal' ? '覆盖期刊与会议目录，快速检索期刊信息、会议信息与收录情况。' : '参考文献生成与管理，提升写作效率。')}</p>
              <div class="tag-line">${tool.tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join('')}</div>
              <button class="primary-btn" data-action="nav" data-route="${tool.route}">${escapeHtml(tool.action)}</button>
            </div>
          </article>
        `).join('')}
      </div>
      <h2 class="subheading">常用服务</h2>
      <div class="service-grid">
        ${commonTools.map((item) => `
          <button class="service-card" data-action="nav" data-route="${item.route}">
            <strong>${escapeHtml(item.title)}</strong>
            <span>${escapeHtml(item.desc)}</span>
          </button>
        `).join('')}
      </div>
    `
  }

  function renderJournal() {
    const result = state.journal.searched ? getJournalResults() : []
    const page = paginate(result, state.journal.page, PAGE_SIZE)
    return `
      <div class="page-title tight">
        <h1>信息查询</h1>
        <p>多维度检索期刊与会议信息，快速查看目录、收录与相关资料。</p>
      </div>
      <section class="query-panel">
        <div class="journal-search-line">
          <label>
            <span>关键词</span>
            <input id="journalKeyword" value="${escapeAttr(state.journal.keyword)}" placeholder="请输入期刊名称、ISSN 或缩写">
          </label>
          <label>
            <span>学科领域</span>
            <select id="journalSubject">
              <option value="">全部</option>
              ${subjects.map((s) => `<option value="${escapeAttr(s)}" ${state.journal.subject === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
            </select>
          </label>
          <label>
            <span>期刊分区</span>
            <select id="journalQuartile">
              <option value="">全部</option>
              ${['Q1', 'Q2', 'Q3', 'Q4'].map((q) => `<option value="${q}" ${state.journal.quartile === q ? 'selected' : ''}>${q}</option>`).join('')}
            </select>
          </label>
          <label>
            <span>开放获取</span>
            <select id="journalOa">
              <option value="">全部</option>
              <option value="oa" ${state.journal.oa === 'oa' ? 'selected' : ''}>开放获取</option>
              <option value="noa" ${state.journal.oa === 'noa' ? 'selected' : ''}>非开放获取</option>
            </select>
          </label>
          <button class="primary-btn" data-action="journal-search">搜索</button>
          <button class="ghost-btn" data-action="journal-reset">重置</button>
        </div>
      </section>

      ${!state.journal.searched ? renderEmpty('请输入检索信息', '未输入关键词时不展示期刊列表。') : `
        <div class="result-toolbar">
          <span>共找到 ${result.length} 条结果</span>
          <label class="sort-control">排序方式
            <select id="journalSort">
              <option value="relevance" ${state.journal.sort === 'relevance' ? 'selected' : ''}>相关度优先</option>
              <option value="if-desc" ${state.journal.sort === 'if-desc' ? 'selected' : ''}>影响因子降序</option>
              <option value="if-asc" ${state.journal.sort === 'if-asc' ? 'selected' : ''}>影响因子升序</option>
              <option value="title" ${state.journal.sort === 'title' ? 'selected' : ''}>刊名字母序</option>
            </select>
          </label>
        </div>
        ${result.length ? `
          <div class="journal-list">
            ${page.items.map((j) => renderJournalCard(j)).join('')}
          </div>
          ${renderPager('journal', page.info)}
        ` : renderEmpty('未查询到匹配期刊', '请调整关键词或筛选条件后重试。')}
      `}
    `
  }

  function renderJournalDetail() {
    if (!journals.length) return renderEmpty('暂无期刊数据', '请先同步期刊数据。')
    const j = findJournal(state.routeParam)
    if (!j) return renderEmpty('未查询到该期刊', '该记录缺少可定位的 ISSN，请从信息查询页重新进入。')
    const rows = yearRows(j)
    return `
      <button class="crumb" data-action="nav" data-route="journal">信息查询 / 期刊详情</button>
      <section class="detail-hero">
        <img src="${coverFor(j)}" alt="${escapeAttr(j.title)}" class="cover">
        <div class="detail-main">
          <div class="detail-title-row">
            <h1>${escapeHtml(j.title)}</h1>
            <button class="ghost-btn ${isJournalFav(j.issn) ? 'on' : ''}" data-action="toggle-journal-fav" data-issn="${escapeAttr(j.issn)}"><span class="ico ico-star ${isJournalFav(j.issn) ? 'on' : ''}"></span>收藏</button>
          </div>
          <div class="tag-line">
            ${j.abbr ? `<span>${escapeHtml(j.abbr.toUpperCase())}</span>` : ''}
            <span>${escapeHtml(j.quartile)}</span>
            <span>${j.oa ? 'OA' : '非 OA'}</span>
          </div>
          <div class="detail-kv">
            <div><span>出版商</span><strong>${escapeHtml(j.publisher || '-')}</strong></div>
            <div><span>ISSN</span><strong>${escapeHtml(j.issn || '-')}</strong></div>
            <div><span>eISSN</span><strong>${escapeHtml(j.eissn || '-')}</strong></div>
            <div><span>学科领域</span><strong>${escapeHtml(j.jcr_category || (j.subjects && j.subjects[0]) || '-')}</strong></div>
          </div>
          <p class="detail-note">${escapeHtml(j.source_note)}</p>
        </div>
      </section>
      <div class="detail-grid">
        <section class="section-block">
          <h2>影响因子与分区</h2>
          <div class="data-table">
            <div class="table-row table-head"><span>年份</span><span>影响因子</span><span>JCR</span></div>
            ${rows.length ? rows.map((row) => `<div class="table-row"><span>${escapeHtml(row.year)}</span><span>${escapeHtml(row.ifv)}</span><span>${escapeHtml(row.q)}</span></div>`).join('') : '<div class="table-empty">暂无按年份的指标数据</div>'}
          </div>
        </section>
        <section class="section-block">
          <h2>期刊信息</h2>
          <div class="info-list">
            <div><span>数据来源</span><strong>${escapeHtml(j.dataSource)}</strong></div>
            <div><span>开放获取</span><strong>${j.oa ? '是' : '否'}</strong></div>
            <div><span>常用缩写</span><strong>${escapeHtml(j.abbr || '-')}</strong></div>
            <div><span>学科标签</span><strong>${escapeHtml((j.subjects || []).join('、') || '-')}</strong></div>
          </div>
        </section>
      </div>
    `
  }

  function renderCitation() {
    const page = paginate(state.citation.items, state.citation.page, PAGE_SIZE)
    return `
      <div class="page-title tight">
        <h1>文献引用</h1>
        <p>粘贴 DOI、BibTeX 或 RIS，生成可复制的参考文献条目。</p>
      </div>
      <div class="citation-layout">
        <section class="section-block input-zone">
          <h2>粘贴文献信息</h2>
          <div class="seg">
            ${['auto', 'doi', 'bibtex', 'ris'].map((type) => `<button class="${state.citation.type === type ? 'active' : ''}" data-action="citation-type" data-type="${type}">${typeLabel(type)}</button>`).join('')}
          </div>
          <textarea id="citationRaw" maxlength="10000" placeholder="粘贴 DOI、BibTeX 或 RIS，可多条一起输入">${escapeHtml(state.citation.raw)}</textarea>
          <div class="field-foot"><span id="citationCount">${state.citation.raw.length}/10000</span><button class="link-btn" data-action="citation-clear">清空</button></div>
          <button class="primary-btn wide" data-action="citation-generate">解析并生成引用</button>
        </section>
        <section class="section-block format-zone">
          <h2>引用格式</h2>
          <div class="radio-list">
            ${styles.map((s) => `
              <label class="${state.citation.style === s.id ? 'selected' : ''}">
                <input type="radio" name="citationStyle" value="${s.id}" ${state.citation.style === s.id ? 'checked' : ''}>
                <span>${escapeHtml(s.name)}</span>
              </label>
            `).join('')}
          </div>
        </section>
      </div>
      ${state.citation.error ? `<div class="alert">${escapeHtml(state.citation.error)}</div>` : ''}
      ${state.citation.items.length ? `
        <section class="section-block">
          <div class="section-head">
            <h2>生成结果（${state.citation.items.length} 条）</h2>
            <button class="ghost-btn" data-action="citation-copy-all">复制全部</button>
          </div>
          <div class="citation-results">
            ${page.items.map((item, i) => renderCitationResult(item, page.info.startItem + i)).join('')}
          </div>
          ${renderPager('citation', page.info)}
        </section>
      ` : state.citation.parsed ? renderEmpty('未解析到有效条目', '请检查输入格式，或在小程序端使用已部署的 citationEngine 云函数。') : ''}
    `
  }

  function renderFavorites() {
    const all = getFavorites()
    const filtered = all.filter((item) => item.kind === state.favorites.tab)
    const page = paginate(filtered, state.favorites.page, PAGE_SIZE)
    return `
      <div class="page-title tight">
        <h1>收藏</h1>
        <p>统一管理收藏的期刊与文献，卡片字段沿用小程序结构。</p>
      </div>
      <div class="tab-toolbar">
        <div class="seg">
          <button class="${state.favorites.tab === 'journal' ? 'active' : ''}" data-action="fav-tab" data-tab="journal">期刊收藏</button>
          <button class="${state.favorites.tab === 'citation' ? 'active' : ''}" data-action="fav-tab" data-tab="citation">文献收藏</button>
        </div>
        <button class="ghost-btn" data-action="fav-manage">${state.favorites.manage ? '完成' : '管理'}</button>
      </div>
      <div class="list-count">共 ${filtered.length} 条${state.favorites.tab === 'journal' ? '期刊' : '文献'}</div>
      ${filtered.length ? `
        <div class="record-grid ${state.favorites.tab === 'journal' ? 'journal-records' : ''}">
          ${page.items.map((item) => state.favorites.tab === 'journal' ? renderJournalRecord(item, 'favorite') : renderCitationRecord(item, 'favorite')).join('')}
        </div>
        ${renderPager('favorites', page.info)}
      ` : renderEmpty('暂无收藏', `去使用工具后，可以把常用${state.favorites.tab === 'journal' ? '期刊' : '文献'}收藏在这里。`)}
    `
  }

  function renderHistory() {
    const all = getHistory()
    const counts = {
      all: all.length,
      journal: all.filter((i) => i.kind === 'journal').length,
      citation: all.filter((i) => i.kind === 'citation').length
    }
    const filtered = (state.history.tab === 'all' ? all : all.filter((i) => i.kind === state.history.tab))
      .slice()
      .sort((a, b) => state.history.sortAsc ? a.created_at - b.created_at : b.created_at - a.created_at)
    const page = paginate(filtered, state.history.page, PAGE_SIZE)
    return `
      <div class="page-title tight">
        <h1>查询历史</h1>
        <p>最近的信息查询和文献工具记录，默认每页展示 10 条。</p>
      </div>
      <div class="tab-toolbar">
        <div class="seg">
          <button class="${state.history.tab === 'all' ? 'active' : ''}" data-action="history-tab" data-tab="all">全部 ${counts.all}</button>
          <button class="${state.history.tab === 'journal' ? 'active' : ''}" data-action="history-tab" data-tab="journal">信息查询 ${counts.journal}</button>
          <button class="${state.history.tab === 'citation' ? 'active' : ''}" data-action="history-tab" data-tab="citation">文献工具 ${counts.citation}</button>
        </div>
        <div class="toolbar-actions">
          <button class="ghost-btn" data-action="history-sort">${state.history.sortAsc ? '按时间升序' : '按时间降序'}</button>
          <button class="ghost-btn" data-action="history-manage">${state.history.manage ? '完成' : '管理'}</button>
        </div>
      </div>
      ${filtered.length ? `
        <div class="history-list">
          ${page.items.map((item) => item.kind === 'journal' ? renderJournalRecord(item, 'history') : renderCitationRecord(item, 'history')).join('')}
        </div>
        ${renderPager('history', page.info)}
      ` : renderEmpty('暂无历史记录', '产生信息查询或文献解析后会显示在这里。')}
    `
  }

  function renderSettings() {
    const settings = getSettings()
    return `
      <div class="page-title tight">
        <h1>设置</h1>
        <p>管理账号、引用格式、本地缓存和隐私偏好。</p>
      </div>
      <section class="settings-list">
        ${renderSettingRow('账号与绑定', getUser() ? getUserLabel() : '未登录', 'open-login')}
        <div class="setting-row">
          <div><strong>默认引用格式</strong><span>设置文献引用的默认输出格式</span></div>
          <select id="defaultStyle">
            ${styles.map((s) => `<option value="${s.id}" ${settings.defaultStyleId === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        ${renderSettingRow('结果保存设置', settings.saveResults ? '自动保存到历史' : '不自动保存', 'toggle-save')}
        ${renderSettingRow('隐私与权限', '仅使用浏览器本地数据', 'privacy-note')}
        ${renderSettingRow('清除缓存', storageSizeText(), 'clear-cache')}
        ${renderSettingRow('关于版本', 'v1.2.0', 'about-version')}
      </section>
    `
  }

  function renderProfile() {
    const user = getUser()
    const favorites = getFavorites()
    const history = getHistory()
    return `
      <div class="page-title tight">
        <h1>个人中心</h1>
        <p>管理你的账号信息与使用偏好。</p>
      </div>
      <div class="profile-grid">
        <section class="profile-card">
          <div class="profile-avatar">${getUserInitial()}</div>
          <div>
            <h2>${escapeHtml(user ? getUserLabel() : '未登录用户')}</h2>
            <p>${user ? `${escapeHtml(user.method)} · ${escapeHtml(maskContact(user.identity))}` : '登录后可保存本地收藏、历史和默认引用格式。'}</p>
            <button class="primary-btn" data-action="${user ? 'logout' : 'open-login'}">${user ? '退出登录' : '邮箱/手机号登录'}</button>
          </div>
        </section>
        <section class="section-block">
          <div class="stat-grid compact">
            <div><strong>${favorites.filter((item) => item.kind === 'journal').length}</strong><span>期刊收藏</span></div>
            <div><strong>${history.length}</strong><span>历史记录</span></div>
            <div><strong>${favorites.filter((item) => item.kind === 'citation').length}</strong><span>文献收藏</span></div>
            <div><strong>${journals.length}</strong><span>期刊数据</span></div>
          </div>
        </section>
      </div>
      <h2 class="subheading">我的工具</h2>
      <div class="service-grid">
        ${commonTools.map((item) => `
          <button class="service-card" data-action="nav" data-route="${item.route}">
            <strong>${escapeHtml(item.title)}</strong>
            <span>${escapeHtml(item.desc)}</span>
          </button>
        `).join('')}
      </div>
      <section class="profile-links">
        <button data-action="nav" data-route="settings">设置</button>
        <button data-action="nav" data-route="feedback">建议</button>
        <button data-action="about-version">关于我们</button>
      </section>
    `
  }

  function renderFeedback() {
    const cats = ['功能建议', '界面问题', '数据问题', '其他']
    return `
      <div class="page-title tight">
        <h1>反馈建议</h1>
        <p>感谢你的反馈，建议将帮助我们持续改进产品体验。</p>
      </div>
      <div class="feedback-layout">
        <section class="section-block">
          <h2>反馈类型</h2>
          <div class="choice-grid">
            ${cats.map((cat) => `<button class="${state.feedback.category === cat ? 'active' : ''}" data-action="feedback-cat" data-cat="${cat}">${cat}</button>`).join('')}
          </div>
          <label class="field-block">
            <span>问题描述 *</span>
            <textarea id="feedbackContent" maxlength="1000" placeholder="请详细描述你遇到的问题或建议，提供的细节越多越有助于我们解决。">${escapeHtml(state.feedback.content)}</textarea>
          </label>
          <div class="field-foot"><span id="feedbackCount">${state.feedback.content.length}/1000</span></div>
          <label class="field-block">
            <span>联系方式（选填）</span>
            <input id="feedbackContact" value="${escapeAttr(state.feedback.contact)}" placeholder="请输入邮箱或手机号，便于后续联系">
          </label>
          <div class="upload-box">点击或拖拽上传截图<br><small>支持 JPG、PNG，单张图片不超过 10MB</small></div>
          <button class="primary-btn" data-action="submit-feedback">提交反馈</button>
        </section>
        <aside class="section-block help-card">
          <h2>温馨提示</h2>
          <p><strong>响应时间</strong><br>我们会在 1-3 个工作日内查看并回复你的反馈。</p>
          <p><strong>隐私保护</strong><br>我们会严格保护你的个人信息，仅用于反馈处理。</p>
          <p><strong>感谢支持</strong><br>你的每一条反馈，都是我们前进的动力。</p>
        </aside>
      </div>
    `
  }

  function renderDataSource() {
    return `
      <div class="page-title tight">
        <h1>数据来源</h1>
        <p>查看数据来源与覆盖范围，确保研究的可靠性与准确性。</p>
      </div>
      <div class="source-list">
        ${sourceItems.map((item) => `
          <article class="source-card">
            <h2>${escapeHtml(item.title)}</h2>
            <p><span>来源</span>${escapeHtml(item.source)}</p>
            <p><span>说明</span>${escapeHtml(item.desc)}</p>
            <small>更新时间 · ${escapeHtml(item.updated)}</small>
          </article>
        `).join('')}
      </div>
      <div class="notice-strip strong">本页期刊指标数据来自个人上传与整理，属于非权威数据来源，仅供科研辅助与界面演示参考，不代表官方结论。</div>
    `
  }

  function renderGuide() {
    return `
      <div class="page-title tight">
        <h1>使用说明</h1>
        <p>快速了解 MiraResearch 的核心功能和常见注意事项。</p>
      </div>
      <section class="section-block">
        <h2>快速上手</h2>
        <div class="quick-steps">
          ${guideQuick.map((item) => `
            <div class="step-row">
              <span>${escapeHtml(item.n)}</span>
              <div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.desc)}</p></div>
            </div>
          `).join('')}
        </div>
      </section>
      <div class="guide-list">
        ${guideSections.map((item, index) => `
          <article class="guide-item ${state.guideOpen === index ? 'open' : ''}">
            <button data-action="guide-toggle" data-index="${index}">
              <span><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.sub)}</small></span>
              <b>${state.guideOpen === index ? '收起' : '展开'}</b>
            </button>
            ${state.guideOpen === index ? `<p>${escapeHtml(item.desc)}</p>${item.route ? `<button class="link-btn" data-action="nav" data-route="${item.route}">去使用</button>` : ''}` : ''}
          </article>
        `).join('')}
      </div>
    `
  }

  function renderLoginModal() {
    return `
      <div class="modal-backdrop" data-action="close-login">
        <section class="login-modal" role="dialog" aria-modal="true" aria-label="登录" data-stop>
          <div class="modal-head">
            <h2>邮箱 / 手机号登录</h2>
            <button data-action="close-login" aria-label="关闭">×</button>
          </div>
          <label class="field-block">
            <span>邮箱或手机号</span>
            <input id="loginIdentity" value="${escapeAttr(state.login.identity)}" placeholder="请输入邮箱或手机号">
          </label>
          <div class="captcha-box">
            <label>
              <span>人机验证：${escapeHtml(state.login.captchaQuestion)}</span>
              <input id="captchaInput" value="${escapeAttr(state.login.captchaInput)}" placeholder="请输入计算结果">
            </label>
            <button class="ghost-btn" data-action="refresh-captcha">换一题</button>
          </div>
          <div class="code-row">
            <input id="codeInput" value="${escapeAttr(state.login.codeInput)}" placeholder="请输入验证码">
            <button class="primary-btn" data-action="send-code">${state.login.sent ? '重新发送' : '发送验证码'}</button>
          </div>
          <button class="primary-btn wide" data-action="submit-login">登录</button>
          <p class="modal-note">验证码发送前必须先通过人机验证。当前为本地演示登录，不支持微信或 QQ 登录。</p>
        </section>
      </div>
    `
  }

  function renderToolCard(tool) {
    return `
      <article class="tool-card" data-action="nav" data-route="${tool.route}">
        <h2>${escapeHtml(tool.name)}</h2>
        <p>${escapeHtml(tool.desc)}</p>
        <img src="${tool.image}" alt="">
      </article>
    `
  }

  function renderJournalCard(j) {
    return `
      <article class="journal-card" data-action="journal-detail" data-issn="${escapeAttr(j.issn)}">
        <img src="${coverFor(j)}" alt="" class="journal-cover">
        <div class="journal-main">
          <div class="journal-title-line">
            <h2>${escapeHtml(j.title)}</h2>
            <button class="star-btn ${isJournalFav(j.issn) ? 'on' : ''}" data-action="toggle-journal-fav" data-issn="${escapeAttr(j.issn)}" aria-label="收藏"><span class="ico ico-star ${isJournalFav(j.issn) ? 'on' : ''}"></span>收藏</button>
          </div>
          <div class="journal-meta-line">缩写 ${escapeHtml(j.abbr || '-')} · ISSN ${escapeHtml(j.issn || '-')} · eISSN ${escapeHtml(j.eissn || '-')}</div>
          <div class="tag-line">${(j.subjects || []).slice(0, 2).map((s) => `<span>${escapeHtml(s)}</span>`).join('')}${j.oa ? '<span>OA</span>' : ''}</div>
        </div>
        <div class="journal-metrics">
          <div><strong>${escapeHtml(j.quartile)}</strong><span>期刊分区</span></div>
          <div><strong>${escapeHtml(j.ifText)}</strong><span>${escapeHtml(String(j.if_year || ''))} 影响因子</span></div>
        </div>
      </article>
    `
  }

  function renderJournalRecord(item, mode) {
    const j = recordJournal(item)
    const removable = mode === 'favorite' ? state.favorites.manage : state.history.manage
    const timeLabel = mode === 'favorite' ? '收藏时间' : '查询时间'
    return `
      <article class="record-card journal-record">
        <div class="record-head">
          <span class="kind-tag">${mode === 'favorite' ? '期刊收藏' : '信息查询'}</span>
          ${removable ? `<button class="link-danger" data-action="${mode === 'favorite' ? 'remove-favorite' : 'remove-history'}" data-id="${escapeAttr(item._id)}">删除</button>` : `<button class="link-btn" data-action="journal-detail" data-issn="${escapeAttr(j.issn)}">查看详情</button>`}
        </div>
        <h2>${escapeHtml(j.title || item.title || '-')}</h2>
        <div class="tag-line">
          ${j.abbr ? `<span>${escapeHtml(j.abbr.toUpperCase())}</span>` : ''}
          ${(j.subjects || []).slice(0, 1).map((s) => `<span>${escapeHtml(s)}</span>`).join('')}
          <span>${escapeHtml(j.quartile || '-')}</span>
        </div>
        <div class="record-meta"><span>ISSN：${escapeHtml(j.issn || '-')}</span><span>eISSN：${escapeHtml(j.eissn || '-')}</span></div>
        <div class="record-meta"><span>最新影响因子：${escapeHtml(j.ifText || '-')}</span><span>${timeLabel}：${formatDate(item.created_at)}</span></div>
      </article>
    `
  }

  function renderCitationRecord(item, mode) {
    const c = recordCitation(item)
    const removable = mode === 'favorite' ? state.favorites.manage : state.history.manage
    const timeLabel = mode === 'favorite' ? '收藏时间' : '查询时间'
    return `
      <article class="record-card citation-record">
        <div class="record-head">
          <span class="kind-tag violet">${mode === 'favorite' ? '文献收藏' : '文献工具'}</span>
          ${removable ? `<button class="link-danger" data-action="${mode === 'favorite' ? 'remove-favorite' : 'remove-history'}" data-id="${escapeAttr(item._id)}">删除</button>` : `<button class="link-btn" data-action="restore-citation" data-id="${escapeAttr(item._id)}">查看结果</button>`}
        </div>
        <h2>${escapeHtml(c.title || item.title || '-')}</h2>
        ${c.authors ? `<p class="authors">${escapeHtml(c.authors)}</p>` : ''}
        <div class="tag-line">
          <span>${escapeHtml(c.type || '期刊论文')}</span>
          ${c.venue ? `<span>${escapeHtml(c.venue)}</span>` : ''}
        </div>
        ${c.doi ? `<div class="record-meta"><span>DOI：${escapeHtml(c.doi)}</span></div>` : ''}
        <div class="record-meta"><span>${timeLabel}：${formatDate(item.created_at)}</span></div>
      </article>
    `
  }

  function renderCitationResult(item, number) {
    return `
      <article class="citation-item">
        <div class="citation-number">${number}</div>
        <div class="citation-body">
          <h3>${escapeHtml(item.title || item.doi || '未命名文献')}</h3>
          <p>${escapeHtml(item.text)}</p>
          ${item.doi ? `<a href="https://doi.org/${escapeAttr(item.doi)}" target="_blank" rel="noreferrer">${escapeHtml(item.doi)}</a>` : ''}
        </div>
        <div class="item-actions">
          <button class="ghost-btn" data-action="copy-citation" data-id="${escapeAttr(item.id)}">复制</button>
          <button class="ghost-btn ${isCitationFav(item.id) ? 'on' : ''}" data-action="fav-citation" data-id="${escapeAttr(item.id)}"><span class="ico ico-star ${isCitationFav(item.id) ? 'on' : ''}"></span>收藏</button>
        </div>
      </article>
    `
  }

  function renderCompactRecord(item) {
    const label = item.kind === 'journal' ? '信息查询' : '文献工具'
    return `
      <button class="compact-record" data-action="${item.kind === 'journal' ? 'journal-detail' : 'restore-citation'}" data-issn="${escapeAttr(recordJournal(item).issn || '')}" data-id="${escapeAttr(item._id)}">
        <strong>${escapeHtml(item.title || '-')}</strong>
        <span>${label} · ${formatDate(item.created_at)}</span>
      </button>
    `
  }

  function renderSettingRow(title, value, action) {
    return `
      <button class="setting-row" data-action="${action}">
        <div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(rowSub(title))}</span></div>
        <em>${escapeHtml(value)}</em>
      </button>
    `
  }

  function rowSub(title) {
    const map = {
      '账号与绑定': '管理账号信息，绑定邮箱或手机号',
      '结果保存设置': '设置默认保存位置与自动保存选项',
      '隐私与权限': '管理隐私设置与数据访问权限',
      '清除缓存': '清除本地缓存，释放存储空间',
      '关于版本': '查看产品版本信息与更新日志'
    }
    return map[title] || ''
  }

  function renderPager(scope, info) {
    if (!info.totalItems) return ''
    return `
      <div class="pager">
        <span>第 ${info.startItem}-${info.endItem} 条，共 ${info.totalItems} 条</span>
        <div>
          <button class="ghost-btn" data-action="page" data-scope="${scope}" data-page="${info.currentPage - 1}" ${info.hasPrev ? '' : 'disabled'}>上一页</button>
          <strong>${info.currentPage} / ${info.totalPages}</strong>
          <button class="ghost-btn" data-action="page" data-scope="${scope}" data-page="${info.currentPage + 1}" ${info.hasNext ? '' : 'disabled'}>下一页</button>
        </div>
      </div>
    `
  }

  function renderEmpty(title, desc) {
    return `
      <div class="empty-state">
        <img src="./assets/ui/empty-doc.png" alt="">
        <h2>${escapeHtml(title)}</h2>
        <p>${escapeHtml(desc)}</p>
      </div>
    `
  }

  function onClick(event) {
    const stop = event.target.closest('[data-stop]')
    if (stop) event.stopPropagation()
    const target = event.target.closest('[data-action]')
    if (!target) return
    const action = target.dataset.action
    if (action === 'nav') navigate(target.dataset.route || 'home')
    if (action === 'journal-detail') {
      event.stopPropagation()
      const issn = target.dataset.issn
      if (issn) addJournalHistory(issn)
      navigate('journal-detail', issn)
    }
    if (action === 'journal-search') doJournalSearch()
    if (action === 'journal-reset') resetJournalSearch()
    if (action === 'toggle-journal-fav') {
      event.stopPropagation()
      toggleJournalFavorite(target.dataset.issn)
    }
    if (action === 'citation-type') {
      state.citation.type = target.dataset.type
      render()
    }
    if (action === 'citation-clear') {
      state.citation.raw = ''
      state.citation.items = []
      state.citation.parsed = false
      state.citation.error = ''
      render()
    }
    if (action === 'citation-generate') generateCitation()
    if (action === 'citation-copy-all') copyText(state.citation.items.map((item) => item.text).join('\n\n'))
    if (action === 'copy-citation') {
      const item = state.citation.items.find((it) => it.id === target.dataset.id)
      if (item) copyText(item.text)
    }
    if (action === 'fav-citation') toggleCitationFavorite(target.dataset.id)
    if (action === 'fav-tab') {
      state.favorites.tab = target.dataset.tab
      state.favorites.page = 1
      state.favorites.manage = false
      render()
    }
    if (action === 'fav-manage') {
      state.favorites.manage = !state.favorites.manage
      render()
    }
    if (action === 'history-tab') {
      state.history.tab = target.dataset.tab
      state.history.page = 1
      state.history.manage = false
      render()
    }
    if (action === 'history-sort') {
      state.history.sortAsc = !state.history.sortAsc
      render()
    }
    if (action === 'history-manage') {
      state.history.manage = !state.history.manage
      render()
    }
    if (action === 'remove-favorite') removeStoredItem(STORE.favorites, target.dataset.id)
    if (action === 'remove-history') removeStoredItem(STORE.history, target.dataset.id)
    if (action === 'restore-citation') restoreCitation(target.dataset.id)
    if (action === 'page') setPage(target.dataset.scope, Number(target.dataset.page))
    if (action === 'toggle-save') toggleSaveSetting()
    if (action === 'privacy-note') showToast('网页版演示数据仅保存在当前浏览器本地。')
    if (action === 'clear-cache') clearCache()
    if (action === 'about-version') showToast('MiraResearch Web v1.2.0')
    if (action === 'open-login') {
      state.login.open = true
      refreshCaptcha()
      render()
    }
    if (action === 'close-login') {
      state.login.open = false
      render()
    }
    if (action === 'refresh-captcha') {
      refreshCaptcha()
      render()
    }
    if (action === 'send-code') sendCode()
    if (action === 'submit-login') submitLogin()
    if (action === 'logout') logout()
    if (action === 'feedback-cat') {
      state.feedback.category = target.dataset.cat
      render()
    }
    if (action === 'submit-feedback') submitFeedback()
    if (action === 'guide-toggle') {
      const i = Number(target.dataset.index)
      state.guideOpen = state.guideOpen === i ? -1 : i
      render()
    }
  }

  function onSubmit(event) {
    const form = event.target.closest('[data-action="global-search"]')
    if (!form) return
    event.preventDefault()
    const input = document.getElementById('globalSearch')
    state.topSearch = input ? input.value.trim() : ''
    if (!state.topSearch) return showToast('请输入搜索内容')
    state.journal.keyword = state.topSearch
    state.journal.searched = true
    state.journal.page = 1
    navigate('journal')
  }

  function onInput(event) {
    const id = event.target.id
    if (id === 'globalSearch') state.topSearch = event.target.value
    if (id === 'journalKeyword') state.journal.keyword = event.target.value
    if (id === 'citationRaw') {
      state.citation.raw = event.target.value
      updateCounter('citationCount', `${state.citation.raw.length}/10000`)
    }
    if (id === 'feedbackContent') {
      state.feedback.content = event.target.value
      updateCounter('feedbackCount', `${state.feedback.content.length}/1000`)
    }
    if (id === 'feedbackContact') state.feedback.contact = event.target.value
    if (id === 'loginIdentity') state.login.identity = event.target.value
    if (id === 'captchaInput') state.login.captchaInput = event.target.value
    if (id === 'codeInput') state.login.codeInput = event.target.value
  }

  function onChange(event) {
    const id = event.target.id
    if (id === 'journalSubject') state.journal.subject = event.target.value
    if (id === 'journalQuartile') state.journal.quartile = event.target.value
    if (id === 'journalOa') state.journal.oa = event.target.value
    if (id === 'journalSort') {
      state.journal.sort = event.target.value
      state.journal.page = 1
      render()
    }
    if (event.target.name === 'citationStyle') {
      state.citation.style = event.target.value
      if (state.citation.items.length) regenerateCitationTexts()
      render()
    }
    if (id === 'defaultStyle') {
      const settings = getSettings()
      settings.defaultStyleId = event.target.value
      writeJson(STORE.settings, settings)
      state.citation.style = event.target.value
      showToast('已设为默认引用格式')
      render()
    }
  }

  function doJournalSearch() {
    state.journal.keyword = (document.getElementById('journalKeyword') || {}).value || state.journal.keyword
    state.journal.subject = (document.getElementById('journalSubject') || {}).value || ''
    state.journal.quartile = (document.getElementById('journalQuartile') || {}).value || ''
    state.journal.oa = (document.getElementById('journalOa') || {}).value || ''
    if (!state.journal.keyword.trim()) {
      state.journal.searched = false
      state.journal.page = 1
      showToast('请输入刊名或 ISSN')
      render()
      return
    }
    state.journal.searched = true
    state.journal.page = 1
    render()
  }

  function resetJournalSearch() {
    state.journal = { keyword: '', searched: false, subject: '', quartile: '', oa: '', sort: 'relevance', page: 1 }
    render()
  }

  function getJournalResults() {
    const keyword = state.journal.keyword.trim()
    const q = compact(keyword)
    let list = journals.map((journal) => ({ journal, score: journalScore(journal, q), distance: Math.abs(compact(journal.title).length - q.length) }))
    list = list.filter((item) => item.score > 0)
    if (state.journal.subject) list = list.filter((item) => (item.journal.subjects || []).includes(state.journal.subject))
    if (state.journal.quartile) list = list.filter((item) => item.journal.quartile === state.journal.quartile)
    if (state.journal.oa === 'oa') list = list.filter((item) => item.journal.oa)
    if (state.journal.oa === 'noa') list = list.filter((item) => !item.journal.oa)
    list.sort((a, b) => {
      if (state.journal.sort === 'if-desc') return Number(b.journal.if_value || 0) - Number(a.journal.if_value || 0)
      if (state.journal.sort === 'if-asc') return Number(a.journal.if_value || 0) - Number(b.journal.if_value || 0)
      if (state.journal.sort === 'title') return a.journal.title.localeCompare(b.journal.title)
      return b.score - a.score || a.distance - b.distance || Number(b.journal.if_value || 0) - Number(a.journal.if_value || 0)
    })
    return list.map((item) => item.journal)
  }

  function journalScore(j, q) {
    if (!q) return 0
    const issn = normIssn(q)
    if (issn && (normIssn(j.issn) === issn || normIssn(j.eissn) === issn)) return 10000
    const fields = [j.title, j.alt_title, j.abbr, j.issn, j.eissn, j.jcr_category, ...(j.subjects || [])].map(compact)
    let best = 0
    fields.forEach((field) => {
      if (!field) return
      if (field === q) best = Math.max(best, 9000)
      else if (field.startsWith(q)) best = Math.max(best, 8000)
      else if (field.includes(q)) best = Math.max(best, 6000)
    })
    return best
  }

  function generateCitation() {
    const raw = state.citation.raw.trim()
    if (!raw) {
      state.citation.error = '请输入 DOI、BibTeX 或 RIS'
      state.citation.parsed = true
      render()
      return
    }
    const parsed = parseCitation(raw, state.citation.type)
    state.citation.items = parsed.map((item, index) => buildCitationItem(item, index))
    state.citation.parsed = true
    state.citation.page = 1
    state.citation.error = state.citation.items.length ? '' : '未解析到有效条目'
    if (state.citation.items.length && getSettings().saveResults) addCitationHistory(state.citation.items, raw)
    render()
  }

  function regenerateCitationTexts() {
    state.citation.items = state.citation.items.map((item, index) => buildCitationItem(item.source, index))
  }

  function parseCitation(raw, type) {
    const inferred = type === 'auto' ? detectCitationType(raw) : type
    if (inferred === 'bibtex') return parseBibtex(raw)
    if (inferred === 'ris') return parseRis(raw)
    return parseDoi(raw)
  }

  function detectCitationType(raw) {
    if (/^\s*@\w+\s*\{/m.test(raw)) return 'bibtex'
    if (/^\s*TY\s*-/m.test(raw)) return 'ris'
    return 'doi'
  }

  function parseDoi(raw) {
    const matches = raw.match(/10\.\d{4,9}\/[^\s,;，；]+/gi) || []
    return matches.map((doi) => ({
      title: `DOI ${doi}`,
      authors: '',
      year: '',
      venue: 'Crossref DOI Metadata',
      doi,
      type: '期刊论文'
    }))
  }

  function parseBibtex(raw) {
    const entries = raw.split(/(?=@\w+\s*\{)/).filter((x) => x.trim())
    return entries.map((entry) => {
      const field = (name) => {
        const m = entry.match(new RegExp(`${name}\\s*=\\s*[\\{"]([^\\}"]+)`, 'i'))
        return m ? m[1].replace(/\s+/g, ' ').trim() : ''
      }
      return {
        title: field('title') || '未命名文献',
        authors: field('author').replace(/\s+and\s+/gi, ', '),
        year: field('year'),
        venue: field('journal') || field('booktitle'),
        doi: field('doi'),
        type: field('booktitle') ? '会议论文' : '期刊论文'
      }
    })
  }

  function parseRis(raw) {
    const chunks = raw.split(/\nER\s*-/i).filter((x) => x.trim())
    return chunks.map((chunk) => {
      const lines = chunk.split(/\r?\n/)
      const values = {}
      lines.forEach((line) => {
        const m = line.match(/^([A-Z0-9]{2})\s*-\s*(.*)$/)
        if (!m) return
        values[m[1]] = values[m[1]] ? `${values[m[1]]}; ${m[2]}` : m[2]
      })
      return {
        title: values.TI || values.T1 || '未命名文献',
        authors: values.AU || '',
        year: values.PY || values.Y1 || '',
        venue: values.JO || values.JF || values.T2 || '',
        doi: values.DO || '',
        type: /CONF|CPAPER/i.test(values.TY || '') ? '会议论文' : '期刊论文'
      }
    })
  }

  function buildCitationItem(source, index) {
    const style = styles.find((s) => s.id === state.citation.style) || styles[0]
    const text = formatReference(source, style.id)
    return {
      ...source,
      id: `${style.id}-${index}-${compact(source.doi || source.title).slice(0, 24)}`,
      styleId: style.id,
      styleName: style.name,
      text,
      source
    }
  }

  function formatReference(item, styleId) {
    const authors = item.authors || '作者待补全'
    const year = item.year || 'n.d.'
    const title = item.title || item.doi || '未命名文献'
    const venue = item.venue || '出版源待补全'
    const doi = item.doi ? ` https://doi.org/${item.doi}` : ''
    if (styleId === 'gbt') return `${authors}. ${title}[J]. ${venue}, ${year}.${doi}`
    if (styleId === 'ieee') return `${authors}, "${title}," ${venue}, ${year}.${doi}`
    if (styleId === 'mla') return `${authors}. "${title}." ${venue}, ${year}.${doi}`
    if (styleId === 'chicago') return `${authors}. ${year}. "${title}." ${venue}.${doi}`
    if (styleId === 'vancouver') return `${authors}. ${title}. ${venue}. ${year}.${doi}`
    return `${authors} (${year}). ${title}. ${venue}.${doi}`
  }

  function addJournalHistory(issn) {
    const j = findJournal(issn)
    if (!j) return
    const list = getHistory().filter((item) => !(item.kind === 'journal' && recordJournal(item).issn === j.issn))
    list.unshift({
      _id: `hist-journal-${j.issn}-${Date.now()}`,
      kind: 'journal',
      title: j.title,
      summary: (j.subjects && j.subjects[0]) || '期刊',
      created_at: Date.now(),
      payload: { issn: j.issn, journal: j }
    })
    writeJson(STORE.history, list)
  }

  function addCitationHistory(items, raw) {
    const list = getHistory()
    items.forEach((item) => {
      list.unshift({
        _id: `hist-citation-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        kind: 'citation',
        title: item.title || item.doi || '文献条目',
        summary: item.text,
        created_at: Date.now(),
        payload: { ...item, raw, type: state.citation.type }
      })
    })
    writeJson(STORE.history, list.slice(0, 100))
  }

  function toggleJournalFavorite(issn) {
    const j = findJournal(issn)
    if (!j) return
    let favorites = getFavorites()
    const existing = favorites.find((item) => item.kind === 'journal' && recordJournal(item).issn === j.issn)
    if (existing) {
      favorites = favorites.filter((item) => item._id !== existing._id)
    } else {
      favorites.unshift({
        _id: `fav-journal-${j.issn}-${Date.now()}`,
        kind: 'journal',
        title: j.title,
        summary: `IF ${j.ifText} · ${j.quartile}`,
        created_at: Date.now(),
        payload: j
      })
    }
    writeJson(STORE.favorites, favorites)
    render()
  }

  function toggleCitationFavorite(id) {
    const item = state.citation.items.find((it) => it.id === id)
    if (!item) return
    let favorites = getFavorites()
    const existing = favorites.find((fav) => fav.kind === 'citation' && fav.payload && fav.payload.id === id)
    if (existing) {
      favorites = favorites.filter((fav) => fav._id !== existing._id)
    } else {
      favorites.unshift({
        _id: `fav-citation-${Date.now()}`,
        kind: 'citation',
        title: item.title || item.doi || '文献条目',
        summary: item.text,
        created_at: Date.now(),
        payload: item
      })
    }
    writeJson(STORE.favorites, favorites)
    render()
  }

  function restoreCitation(id) {
    const item = getHistory().concat(getFavorites()).find((x) => x._id === id)
    if (!item || item.kind !== 'citation') return
    state.citation.raw = (item.payload && item.payload.raw) || item.summary || ''
    state.citation.items = item.payload && item.payload.text ? [item.payload] : []
    state.citation.parsed = !!state.citation.items.length
    state.citation.error = ''
    navigate('citation')
  }

  function setPage(scope, page) {
    if (scope === 'journal') state.journal.page = page
    if (scope === 'citation') state.citation.page = page
    if (scope === 'favorites') state.favorites.page = page
    if (scope === 'history') state.history.page = page
    render()
  }

  function toggleSaveSetting() {
    const settings = getSettings()
    settings.saveResults = !settings.saveResults
    writeJson(STORE.settings, settings)
    showToast(settings.saveResults ? '已开启自动保存' : '已关闭自动保存')
    render()
  }

  function clearCache() {
    const settings = getSettings()
    localStorage.removeItem(STORE.favorites)
    localStorage.removeItem(STORE.history)
    writeJson(STORE.settings, settings)
    showToast('已清除收藏与历史缓存，默认引用格式已保留')
    render()
  }

  function submitFeedback() {
    if (!state.feedback.content.trim()) return showToast('请先填写反馈内容')
    state.feedback.content = ''
    state.feedback.contact = ''
    state.feedback.category = '功能建议'
    showToast('反馈已记录在本地演示流程中')
    render()
  }

  function refreshCaptcha() {
    const a = 3 + Math.floor(Math.random() * 7)
    const b = 2 + Math.floor(Math.random() * 8)
    state.login.captchaQuestion = `${a} + ${b} = ?`
    state.login.captchaAnswer = String(a + b)
    state.login.captchaInput = ''
  }

  function sendCode() {
    const identity = state.login.identity.trim()
    if (!isEmail(identity) && !isPhone(identity)) return showToast('请输入有效邮箱或手机号')
    if (state.login.captchaInput.trim() !== state.login.captchaAnswer) return showToast('请先通过人机验证')
    state.login.code = String(100000 + Math.floor(Math.random() * 900000))
    state.login.sent = true
    showToast(`演示验证码：${state.login.code}`)
    render()
  }

  function submitLogin() {
    const identity = state.login.identity.trim()
    if (!state.login.sent) return showToast('请先发送验证码')
    if (state.login.codeInput.trim() !== state.login.code) return showToast('验证码不正确')
    writeJson(STORE.user, {
      identity,
      method: isEmail(identity) ? '邮箱' : '手机号',
      loggedAt: Date.now()
    })
    state.login.open = false
    state.login.codeInput = ''
    state.login.sent = false
    showToast('登录成功')
    render()
  }

  function logout() {
    localStorage.removeItem(STORE.user)
    showToast('已退出登录')
    render()
  }

  function removeStoredItem(key, id) {
    const list = readJson(key, []).filter((item) => item._id !== id)
    writeJson(key, list)
    render()
  }

  function getFavorites() {
    return readJson(STORE.favorites, [])
  }

  function getHistory() {
    return readJson(STORE.history, [])
  }

  function getSettings() {
    return readJson(STORE.settings, { defaultStyleId: 'apa', saveResults: true })
  }

  function getUser() {
    return readJson(STORE.user, null)
  }

  function getUserLabel() {
    const user = getUser()
    return user ? maskContact(user.identity) : '登录'
  }

  function getUserInitial() {
    const user = getUser()
    if (!user) return 'M'
    return user.identity.slice(0, 1).toUpperCase()
  }

  function readJson(key, fallback) {
    try {
      const value = localStorage.getItem(key)
      return value ? JSON.parse(value) : fallback
    } catch (e) {
      return fallback
    }
  }

  function writeJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value))
  }

  function findJournal(issn) {
    const normalized = normIssn(issn)
    if (!normalized) return null
    return journals.find((j) => normIssn(j.issn) === normalized || normIssn(j.eissn) === normalized) || null
  }

  function recordJournal(item) {
    const raw = (item.payload && item.payload.journal) || item.payload || {}
    return normalizeJournal(raw)
  }

  function recordCitation(item) {
    const p = item.payload || {}
    return {
      title: p.title || item.title || '',
      authors: p.authors || '',
      type: p.type || '期刊论文',
      venue: p.venue || '',
      doi: p.doi || '',
      text: p.text || item.summary || ''
    }
  }

  function isJournalFav(issn) {
    return getFavorites().some((item) => item.kind === 'journal' && recordJournal(item).issn === issn)
  }

  function isCitationFav(id) {
    return getFavorites().some((item) => item.kind === 'citation' && item.payload && item.payload.id === id)
  }

  function coverFor(j) {
    return './assets/ui/ic-journal.png'
  }

  function yearRows(j) {
    const rows = Array.isArray(j.metrics_by_year) ? j.metrics_by_year : []
    if (rows.length) {
      return rows.map((row) => ({
        year: valueOrDash(row.year || row.if_year),
        ifv: valueOrDash(row.if_value || row.jif),
        q: valueOrDash(row.jcr_quartile || row.quartile)
      }))
    }
    if (j.if_value !== undefined || j.quartile) {
      return [{ year: valueOrDash(j.if_year), ifv: valueOrDash(j.if_value), q: valueOrDash(j.quartile) }]
    }
    return []
  }

  function paginate(list, page, size) {
    const totalItems = list.length
    const totalPages = Math.max(Math.ceil(totalItems / size), 1)
    const currentPage = Math.min(Math.max(page || 1, 1), totalPages)
    const startIndex = totalItems ? (currentPage - 1) * size : 0
    const endIndex = Math.min(startIndex + size, totalItems)
    return {
      items: list.slice(startIndex, endIndex),
      info: {
        totalItems,
        totalPages,
        currentPage,
        startItem: totalItems ? startIndex + 1 : 0,
        endItem: endIndex,
        hasPrev: currentPage > 1,
        hasNext: currentPage < totalPages
      }
    }
  }

  // 输入时只刷新计数文本，不整页重渲染（重渲染会让输入框失焦）
  function updateCounter(id, text) {
    const el = document.getElementById(id)
    if (el) el.textContent = text
  }

  function showToast(text) {
    state.toast = text
    render()
    window.clearTimeout(showToast.timer)
    showToast.timer = window.setTimeout(() => {
      state.toast = ''
      render()
    }, 2200)
  }

  async function copyText(text) {
    if (!text) return showToast('暂无可复制内容')
    try {
      await navigator.clipboard.writeText(text)
      showToast('已复制')
    } catch (e) {
      showToast('复制失败，请手动选择文本')
    }
  }

  function storageSizeText() {
    let bytes = 0
    Object.values(STORE).forEach((key) => {
      const value = localStorage.getItem(key)
      if (value) bytes += value.length * 2
    })
    return bytes > 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`
  }

  function titleForRoute(route) {
    const map = {
      home: '首页',
      tools: '功能',
      journal: '信息查询',
      'journal-detail': '期刊详情',
      citation: '文献引用',
      favorites: '收藏',
      history: '查询历史',
      settings: '设置',
      feedback: '反馈建议',
      'data-source': '数据来源',
      guide: '使用说明',
      profile: '个人中心'
    }
    return map[route] || 'MiraResearch'
  }

  function isTabActive(tab) {
    return tab.group.includes(state.route)
  }

  function typeLabel(type) {
    return { auto: '自动识别', doi: 'DOI', bibtex: 'BibTeX', ris: 'RIS' }[type] || type
  }

  function valueOrDash(value) {
    if (value === null || value === undefined || value === '') return '-'
    return String(value)
  }

  function normIssn(input) {
    const raw = String(input || '').toUpperCase().replace(/[^0-9X]/g, '')
    if (!/^\d{7}[\dX]$/.test(raw)) return ''
    return `${raw.slice(0, 4)}-${raw.slice(4)}`
  }

  function compact(input) {
    return String(input || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
  }

  function formatDate(ms) {
    const date = new Date(ms || Date.now())
    const pad = (n) => String(n).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }

  function maskContact(value) {
    const s = String(value || '')
    if (isEmail(s)) {
      const parts = s.split('@')
      return `${parts[0].slice(0, 2)}***@${parts[1]}`
    }
    if (s.length >= 8) return `${s.slice(0, 3)}****${s.slice(-4)}`
    return s || '登录'
  }

  function isEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ''))
  }

  function isPhone(value) {
    return /^1[3-9]\d{9}$/.test(String(value || ''))
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function escapeAttr(value) {
    return escapeHtml(value)
  }
})()
