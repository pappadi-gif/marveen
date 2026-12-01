// === Second brain, stage 1: "search everything" on the AI OS page (fork-local) ===
// One search box over memories, daily logs, ideas, notes, kanban cards and
// comments, chat turns and the agents' docs (GET /api/sb/search), results
// grouped by type, each with its full text and its related items
// (GET /api/sb/item, GET /api/sb/related). Served by src/web/routes/ai-os.ts;
// ai-os.js loads it and calls mount() on the #aiOsSearch section it builds.
// Everything is inside an IIFE; only window.aiOsSecondBrain is published.
;(() => {
  const I18N = {
    hu: {
      'sb.title': 'Keresés mindenben',
      'sb.placeholder': 'Mit keresel? Emlék, döntés, kártya, beszélgetés, dokumentum…',
      'sb.go': 'Keresés',
      'sb.when.any': 'Bármikor',
      'sb.when.today': 'Ma',
      'sb.when.week': 'Ezen a héten',
      'sb.when.month': 'Ebben a hónapban',
      'sb.type.all': 'Mind',
      'sb.type.memory': 'Emlék',
      'sb.type.daily_log': 'Napló',
      'sb.type.idea': 'Ötlet',
      'sb.type.note': 'Jegyzet',
      'sb.type.kanban_card': 'Kártya',
      'sb.type.kanban_comment': 'Kártya-komment',
      'sb.type.conversation': 'Beszélgetés',
      'sb.type.doc': 'Dokumentum',
      'sb.searching': 'Keresés…',
      'sb.none': 'Nincs találat.',
      'sb.relaxed': 'Pontos egyezés nem volt: ezek közelítő találatok, nem bizonyítékok.',
      'sb.novector': 'A jelentés szerinti keresés most nem elérhető, csak a szóegyezés fut.',
      'sb.open': 'Megnyit',
      'sb.close': 'Bezár',
      'sb.related': 'Kapcsolódó',
      'sb.related.none': 'Nincs elég közeli tétel.',
      'sb.related.pending': 'Ennek a tételnek még nincs vektora, pár perc múlva lesz.',
      'sb.goto': 'Ugrás az oldalára',
      'sb.match.lexical': 'szóegyezés',
      'sb.match.vector': 'jelentés',
      'sb.match.both': 'szó + jelentés',
      'sb.index': 'Index: {n} tétel, frissítve {time}',
      'sb.error': 'Nem sikerült: {msg}',
    },
    en: {
      'sb.title': 'Search everything',
      'sb.placeholder': 'What are you looking for? Memory, decision, card, chat, document…',
      'sb.go': 'Search',
      'sb.when.any': 'Any time',
      'sb.when.today': 'Today',
      'sb.when.week': 'This week',
      'sb.when.month': 'This month',
      'sb.type.all': 'All',
      'sb.type.memory': 'Memory',
      'sb.type.daily_log': 'Daily log',
      'sb.type.idea': 'Idea',
      'sb.type.note': 'Note',
      'sb.type.kanban_card': 'Card',
      'sb.type.kanban_comment': 'Card comment',
      'sb.type.conversation': 'Chat',
      'sb.type.doc': 'Document',
      'sb.searching': 'Searching…',
      'sb.none': 'No results.',
      'sb.relaxed': 'No exact match: these are approximate hits, not evidence.',
      'sb.novector': 'Meaning-based search is unavailable right now; keyword matching only.',
      'sb.open': 'Open',
      'sb.close': 'Close',
      'sb.related': 'Related',
      'sb.related.none': 'Nothing close enough.',
      'sb.related.pending': 'This item has no vector yet; it will in a few minutes.',
      'sb.goto': 'Go to its page',
      'sb.match.lexical': 'keyword',
      'sb.match.vector': 'meaning',
      'sb.match.both': 'keyword + meaning',
      'sb.index': 'Index: {n} items, updated {time}',
      'sb.error': 'Failed: {msg}',
    },
  }
  window._i18n = window._i18n || {}
  for (const lang of Object.keys(I18N)) {
    window._i18n[lang] = Object.assign(window._i18n[lang] || {}, I18N[lang])
  }

  const TYPES = ['memory', 'daily_log', 'idea', 'note', 'kanban_card', 'kanban_comment', 'conversation', 'doc']
  // Date expressions of the server's own grammar (src/date-range.ts).
  const WHEN = { any: '', today: 'ma', week: 'ezen a heten', month: 'ebben a honapban' }

  const tr = (key, params) => (typeof window.t === 'function' ? window.t(key, params) : key)
  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  const locale = () => ((window._lang || 'hu') === 'en' ? 'en-GB' : 'hu-HU')

  async function getJson(url) {
    const res = await fetch(url)
    let body = null
    try { body = await res.json() } catch { /* not JSON */ }
    if (!res.ok) throw new Error((body && body.error) || 'HTTP ' + res.status)
    return body
  }

  // --- Pure helpers (unit-tested through window.aiOsSecondBrain) ---

  /** Results -> [{ type, items }] in the fixed type order, empty groups dropped, rank order kept inside a group. */
  function groupByType(results) {
    const groups = new Map(TYPES.map((t) => [t, []]))
    for (const r of Array.isArray(results) ? results : []) {
      if (!groups.has(r.source_type)) groups.set(r.source_type, [])
      groups.get(r.source_type).push(r)
    }
    return [...groups.entries()].filter(([, items]) => items.length).map(([type, items]) => ({ type, items }))
  }

  /** The index row's link hint -> where "go to its page" leads. */
  function linkTarget(link) {
    const s = String(link || '')
    if (s.startsWith('kanban:')) return { kind: 'card', id: s.slice(7) }
    if (/^[a-zA-Z]+$/.test(s)) return { kind: 'hash', hash: s }
    return { kind: 'none' }
  }

  function buildQuery(q, type, when) {
    const p = new URLSearchParams({ q: String(q || '').trim(), limit: '40' })
    if (type && type !== 'all') p.set('types', type)
    if (WHEN[when]) p.set('date', WHEN[when])
    return '/api/sb/search?' + p.toString()
  }

  function fmtDate(sec) {
    if (!sec) return ''
    return new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(sec * 1000))
  }

  const matchKey = (m) => (m === 'lexical+vector' ? 'sb.match.both' : m === 'vector' ? 'sb.match.vector' : 'sb.match.lexical')

  // --- Rendering ---

  function itemHtml(r, opts = {}) {
    const meta = [r.agent_id, fmtDate(r.ts), r.match_kind ? tr(matchKey(r.match_kind)) : '',
      r.similarity != null ? '≈' + Number(r.similarity).toFixed(2) : ''].filter(Boolean).join(' · ')
    const key = esc(r.source_type) + '|' + esc(r.source_id)
    return `<div class="sb-item" data-sb-key="${key}">
      <div class="sb-item-head">
        ${opts.pill ? `<span class="aios-pill aios-p-new">${esc(tr('sb.type.' + r.source_type))}</span>` : ''}
        <span class="sb-item-title">${esc(r.title)}</span>
      </div>
      <p class="sb-snippet">${esc(r.snippet)}</p>
      <div class="sb-item-foot">
        <span class="aios-why">${esc(meta)}</span>
        <span class="sb-actions">
          <button type="button" class="aios-btn" data-sb-open="${key}">${esc(tr('sb.open'))}</button>
          <button type="button" class="aios-btn" data-sb-related="${key}">${esc(tr('sb.related'))}</button>
        </span>
      </div>
      <div class="sb-detail" hidden></div>
      <div class="sb-related" hidden></div>
    </div>`
  }

  function skeleton(el) {
    el.innerHTML = `
      <div class="aios-head"><h2 id="sbTitle">${esc(tr('sb.title'))}</h2><span class="aios-count" id="sbIndexMeta"></span></div>
      <form class="sb-form" id="sbForm" role="search" aria-labelledby="sbTitle">
        <input type="search" id="sbQ" class="sb-input" autocomplete="off" maxlength="500" placeholder="${esc(tr('sb.placeholder'))}" aria-label="${esc(tr('sb.title'))}">
        <select id="sbType" class="sb-select" aria-label="type">
          ${['all', ...TYPES].map((t) => `<option value="${t}">${esc(tr('sb.type.' + t))}</option>`).join('')}
        </select>
        <select id="sbWhen" class="sb-select" aria-label="when">
          ${Object.keys(WHEN).map((w) => `<option value="${w}">${esc(tr('sb.when.' + w))}</option>`).join('')}
        </select>
        <button type="submit" class="aios-btn">${esc(tr('sb.go'))}</button>
      </form>
      <div id="sbNotice" class="sb-notice" hidden></div>
      <div id="sbResults" class="sb-results" aria-live="polite"></div>`
  }

  function renderResults(el, data) {
    const box = el.querySelector('#sbResults')
    const notice = el.querySelector('#sbNotice')
    const notes = []
    if (data.relaxed) notes.push(tr('sb.relaxed'))
    if (!data.vector_available) notes.push(tr('sb.novector'))
    notice.hidden = !notes.length
    notice.textContent = notes.join(' ')
    const groups = groupByType(data.results)
    if (!groups.length) { box.innerHTML = `<p class="aios-muted">${esc(tr('sb.none'))}</p>`; return }
    box.innerHTML = groups.map((g) => `<section class="sb-group">
        <h3 class="sb-group-head">${esc(tr('sb.type.' + g.type))} <span class="aios-count">${g.items.length}</span></h3>
        ${g.items.map((r) => itemHtml(r)).join('')}
      </section>`).join('')
  }

  async function renderIndexMeta(el) {
    try {
      const s = await getJson('/api/sb/status')
      const n = Object.values(s.by_type || {}).reduce((a, b) => a + (b.total || 0), 0)
      const time = s.last_sync_at
        ? new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(s.last_sync_at * 1000))
        : '–'
      const meta = el.querySelector('#sbIndexMeta')
      if (meta) meta.textContent = tr('sb.index', { n: n.toLocaleString(locale()), time })
    } catch { /* the meta line is optional */ }
  }

  async function openDetail(el, itemEl, type, id) {
    const box = itemEl.querySelector('.sb-detail')
    const btn = itemEl.querySelector('[data-sb-open]')
    if (!box.hidden) { box.hidden = true; btn.textContent = tr('sb.open'); return }
    box.hidden = false
    btn.textContent = tr('sb.close')
    box.innerHTML = `<p class="aios-muted">${esc(tr('sb.searching'))}</p>`
    try {
      const it = await getJson('/api/sb/item?' + new URLSearchParams({ type, id }))
      const target = linkTarget(it.link)
      box.innerHTML = `<pre class="sb-body">${esc(it.body)}</pre>` +
        (target.kind !== 'none' ? `<button type="button" class="aios-btn" data-sb-goto="${esc(it.link)}">${esc(tr('sb.goto'))}</button>` : '')
    } catch (err) {
      box.innerHTML = `<p class="aios-muted">${esc(tr('sb.error', { msg: err.message }))}</p>`
    }
  }

  async function openRelated(el, itemEl, type, id) {
    const box = itemEl.querySelector('.sb-related')
    if (!box.hidden) { box.hidden = true; return }
    box.hidden = false
    box.innerHTML = `<p class="aios-muted">${esc(tr('sb.searching'))}</p>`
    try {
      const r = await getJson('/api/sb/related?' + new URLSearchParams({ type, id, k: '5' }))
      if (!r.embedded) { box.innerHTML = `<p class="aios-muted">${esc(tr('sb.related.pending'))}</p>`; return }
      if (!r.related.length) { box.innerHTML = `<p class="aios-muted">${esc(tr('sb.related.none'))}</p>`; return }
      box.innerHTML = r.related.map((x) => itemHtml(x, { pill: true })).join('')
    } catch (err) {
      box.innerHTML = `<p class="aios-muted">${esc(tr('sb.error', { msg: err.message }))}</p>`
    }
  }

  async function goTo(link) {
    const target = linkTarget(link)
    if (target.kind === 'hash') { location.hash = target.hash; return }
    if (target.kind === 'card') {
      try {
        const card = await getJson('/api/kanban/' + encodeURIComponent(target.id))
        if (typeof showCardDetail === 'function') { showCardDetail(card); return } // eslint-disable-line no-undef
      } catch { /* fall through to the board */ }
      location.hash = 'kanban'
    }
  }

  let seq = 0

  async function runSearch(el) {
    const q = el.querySelector('#sbQ').value.trim()
    if (!q) return
    const mySeq = ++seq
    const box = el.querySelector('#sbResults')
    box.innerHTML = `<p class="aios-muted">${esc(tr('sb.searching'))}</p>`
    try {
      const data = await getJson(buildQuery(q, el.querySelector('#sbType').value, el.querySelector('#sbWhen').value))
      if (mySeq !== seq) return // a newer search replaced this one
      renderResults(el, data)
      renderIndexMeta(el)
    } catch (err) {
      if (mySeq !== seq) return
      box.innerHTML = `<p class="aios-muted">${esc(tr('sb.error', { msg: err.message }))}</p>`
    }
  }

  function mount(el) {
    if (!el || el.dataset.sbMounted === '1') return
    el.dataset.sbMounted = '1'
    skeleton(el)
    renderIndexMeta(el)
    el.querySelector('#sbForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch(el) })
    el.addEventListener('click', (e) => {
      const open = e.target.closest('[data-sb-open]')
      const rel = e.target.closest('[data-sb-related]')
      const go = e.target.closest('[data-sb-goto]')
      if (go) { goTo(go.getAttribute('data-sb-goto')); return }
      const btn = open || rel
      if (!btn) return
      // "<type>|<source id>": the type never holds a "|", the id (a doc path) may.
      const raw = btn.getAttribute(open ? 'data-sb-open' : 'data-sb-related') || ''
      const cut = raw.indexOf('|')
      const type = cut > 0 ? raw.slice(0, cut) : ''
      const id = cut > 0 ? raw.slice(cut + 1) : ''
      const itemEl = btn.closest('.sb-item')
      if (!itemEl || !type || !id) return
      if (open) openDetail(el, itemEl, type, id)
      else openRelated(el, itemEl, type, id)
    })
  }

  window.aiOsSecondBrain = { mount, groupByType, linkTarget, buildQuery, sbI18n: I18N }
  // ai-os.js may have built the page before this file arrived.
  mount(document.getElementById('aiOsSearch'))
})()
