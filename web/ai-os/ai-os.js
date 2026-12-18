// === AI OS home page (fork-local feature) ===
// The "AI OS" landing page: one screen that answers "what needs me, what is the
// fleet doing". Everything is read live from existing dashboard APIs; this file
// adds no endpoint. Kept in its own file (served by src/web/routes/ai-os.ts) so
// the upstream web/app.js only carries a one-line hook in switchPage().
//
// Load order: this script runs AFTER web/lang/*.js (head) and BEFORE web/app.js,
// so its i18n keys exist when app.js paints the static [data-i18n] labels, and
// the default-landing hash is in place before app.js routes from the hash.
// Everything is inside an IIFE: app.js declares many top-level names, and a
// clashing top-level declaration here would break app.js itself. Only
// window.loadAiOsPage is published.
;(() => {
  // --- i18n: merged into the dashboard's own dictionaries (window._i18n) ---
  const I18N = {
    hu: {
      'aiOs.greeting.morning': 'Jó reggelt, {name}',
      'aiOs.greeting.day': 'Szép napot, {name}',
      'aiOs.greeting.evening': 'Jó estét, {name}',
      'aiOs.greeting.anon_morning': 'Jó reggelt',
      'aiOs.greeting.anon_day': 'Szép napot',
      'aiOs.greeting.anon_evening': 'Jó estét',
      'aiOs.stat.agents': 'ügynök fut',
      'aiOs.stat.tasks': 'feladat futott ma',
      'aiOs.stat.memories': 'emlék',
      'aiOs.stat.waiting': 'kártya vár rád',
      'aiOs.stat.approvals': 'jóváhagyás vár',
      'aiOs.brief.title': 'Napi brief',
      'aiOs.brief.today': 'a mai napló',
      'aiOs.brief.from_date': 'utolsó napló: {date}',
      'aiOs.brief.empty': 'Még nincs bejegyzés a napi naplóban.',
      'aiOs.waiting.title': 'Rád vár',
      'aiOs.waiting.count': '{cards} kártya · {approvals} jóváhagyás',
      'aiOs.waiting.empty': 'Semmi nem vár rád. Ne ess pánikba.',
      'aiOs.waiting.more': '+{n} további a Kanban táblán',
      'aiOs.waiting.approval': 'jóváhagyás',
      'aiOs.waiting.open': 'Megnyit',
      'aiOs.waiting.unassigned': 'nincs felelős',
      'aiOs.prio.urgent': 'sürgős',
      'aiOs.prio.high': 'magas',
      'aiOs.prio.normal': 'normál',
      'aiOs.prio.low': 'alacsony',
      'aiOs.projects.title': 'Futó projektek',
      'aiOs.projects.empty': 'Nincs nyitott projekt a Kanban táblán.',
      'aiOs.projects.active': 'aktív',
      'aiOs.projects.running': 'folyamatban',
      'aiOs.projects.paused': 'szünetel',
      'aiOs.projects.progress': '{done}/{total} kártya kész',
      'aiOs.projects.more': 'Összes projekt',
      'aiOs.team.title': 'Részlegek',
      'aiOs.team.count': '{n} + {future} új',
      'aiOs.team.count_plain': '{n}',
      'aiOs.team.running': 'fut',
      'aiOs.team.stopped': 'nem fut',
      'aiOs.team.future': 'új, még nincs létrehozva',
      'aiOs.team.empty': 'Még nincs sub-ügynök.',
      'aiOs.team.legend': 'Kártyánként később: min dolgozik most, mikor szólt utoljára.',
      'aiOs.quota.title': 'Előfizetési keret',
      'aiOs.quota.windows': '5 órás · heti',
      'aiOs.quota.missing': 'Nincs adat.',
      'aiOs.quota.stale': 'Elavult mérés, a számok nem frissek.',
      'aiOs.later.title': 'Később, az új ügynökökkel',
      'aiOs.later.sales': 'Sales pipeline',
      'aiOs.later.sales_desc': 'érdeklődők, ajánlatok, follow-up',
      'aiOs.later.content': 'Content naptár',
      'aiOs.later.content_desc': 'mi megy ki, mikor, hova',
      'aiOs.later.research': 'Kutatások',
      'aiOs.later.research_desc': 'a kutatási részleg futó és kész anyagai',
      'aiOs.later.kpi': 'KPI-k',
      'aiOs.later.kpi_desc': 'részlegenként, az Analytics ügynöktől',
      'aiOs.error': 'Nem sikerült betölteni: {msg}',
      'aiOs.refresh': 'Frissítés',
      'aiOs.theme.dark': 'Sötét mód',
      'aiOs.theme.light': 'Világos mód',
      'aiOs.updated': 'frissítve {time}',
    },
    en: {
      'aiOs.greeting.morning': 'Good morning, {name}',
      'aiOs.greeting.day': 'Good afternoon, {name}',
      'aiOs.greeting.evening': 'Good evening, {name}',
      'aiOs.greeting.anon_morning': 'Good morning',
      'aiOs.greeting.anon_day': 'Good afternoon',
      'aiOs.greeting.anon_evening': 'Good evening',
      'aiOs.stat.agents': 'agents running',
      'aiOs.stat.tasks': 'tasks ran today',
      'aiOs.stat.memories': 'memories',
      'aiOs.stat.waiting': 'cards waiting on you',
      'aiOs.stat.approvals': 'approvals pending',
      'aiOs.brief.title': 'Daily brief',
      'aiOs.brief.today': "today's log",
      'aiOs.brief.from_date': 'latest log: {date}',
      'aiOs.brief.empty': 'No daily log entry yet.',
      'aiOs.waiting.title': 'Waiting on you',
      'aiOs.waiting.count': '{cards} cards · {approvals} approvals',
      'aiOs.waiting.empty': "Nothing is waiting on you. Don't panic.",
      'aiOs.waiting.more': '+{n} more on the Kanban board',
      'aiOs.waiting.approval': 'approval',
      'aiOs.waiting.open': 'Open',
      'aiOs.waiting.unassigned': 'unassigned',
      'aiOs.prio.urgent': 'urgent',
      'aiOs.prio.high': 'high',
      'aiOs.prio.normal': 'normal',
      'aiOs.prio.low': 'low',
      'aiOs.projects.title': 'Running projects',
      'aiOs.projects.empty': 'No open project on the Kanban board.',
      'aiOs.projects.active': 'active',
      'aiOs.projects.running': 'in progress',
      'aiOs.projects.paused': 'paused',
      'aiOs.projects.progress': '{done}/{total} cards done',
      'aiOs.projects.more': 'All projects',
      'aiOs.team.title': 'Departments',
      'aiOs.team.count': '{n} + {future} new',
      'aiOs.team.count_plain': '{n}',
      'aiOs.team.running': 'running',
      'aiOs.team.stopped': 'stopped',
      'aiOs.team.future': 'new, not created yet',
      'aiOs.team.empty': 'No sub-agent yet.',
      'aiOs.team.legend': 'Later, per card: what it is working on, when it last reported.',
      'aiOs.quota.title': 'Subscription quota',
      'aiOs.quota.windows': '5-hour · weekly',
      'aiOs.quota.missing': 'No data.',
      'aiOs.quota.stale': 'Stale reading, the numbers are not current.',
      'aiOs.later.title': 'Later, with the new agents',
      'aiOs.later.sales': 'Sales pipeline',
      'aiOs.later.sales_desc': 'leads, offers, follow-up',
      'aiOs.later.content': 'Content calendar',
      'aiOs.later.content_desc': 'what goes out, when, where',
      'aiOs.later.research': 'Research',
      'aiOs.later.research_desc': "the research department's running and finished work",
      'aiOs.later.kpi': 'KPIs',
      'aiOs.later.kpi_desc': 'per department, from the Analytics agent',
      'aiOs.error': 'Could not load: {msg}',
      'aiOs.refresh': 'Refresh',
      'aiOs.theme.dark': 'Dark mode',
      'aiOs.theme.light': 'Light mode',
      'aiOs.updated': 'updated {time}',
    },
  }
  window._i18n = window._i18n || {}
  for (const lang of Object.keys(I18N)) {
    window._i18n[lang] = Object.assign(window._i18n[lang] || {}, I18N[lang])
  }

  // --- Default landing page ---
  // With no explicit target (no #hash, no ?page=) the dashboard opens on the AI
  // OS page. app.js routes from the hash right after it boots, so setting it
  // here (before app.js runs) is enough; replaceState adds no history entry.
  try {
    if (!location.hash && !new URLSearchParams(location.search).get('page')) {
      history.replaceState(history.state, '', location.pathname + location.search + '#aiOs')
    }
  } catch { /* a sandboxed history API: stay on the upstream default */ }

  // Times follow the viewer's local zone, as everywhere else on the dashboard
  // (app.js formats with the browser's zone; the install zone stays server-side).
  const TZ = undefined
  const PRIO_ORDER = { urgent: 0, high: 1, normal: 2, low: 3 }
  const WAITING_LIMIT = 8
  const PROJECT_LIMIT = 6
  const BRIEF_LIMIT = 6
  // Planned departments, shown as dashed placeholders until an agent with that
  // id exists (then the real agent card replaces the placeholder).
  const FUTURE_DEPARTMENTS = [
    { id: 'sales', label: 'Sales' },
    { id: 'operations', label: 'Operations' },
    { id: 'analytics', label: 'Analytics' },
  ]
  const REFRESH_MS = 60_000

  const tr = (key, params) => (typeof window.t === 'function' ? window.t(key, params) : key)
  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  const locale = () => ((window._lang || 'hu') === 'en' ? 'en-GB' : 'hu-HU')

  async function getJson(url) {
    const res = await fetch(url)
    if (!res.ok) throw new Error('HTTP ' + res.status)
    return res.json()
  }

  function relAge(sec) {
    if (!sec) return ''
    if (typeof window.formatRelative === 'function') return window.formatRelative(sec * 1000)
    const min = Math.max(0, Math.floor((Date.now() / 1000 - sec) / 60))
    if (min < 60) return min + 'm'
    if (min < 1440) return Math.floor(min / 60) + 'h'
    return Math.floor(min / 1440) + 'd'
  }

  function localHour() {
    const h = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: TZ }).format(new Date())
    return parseInt(h, 10) % 24
  }

  // --- Pure helpers (also unit-tested through window.__aiOs) ---

  // Department label for an agent card: the tagline when set, else the
  // description's lead phrase ("Marketing-részleg: stratégia, ..." -> its part
  // before the colon), else nothing (the card then shows only the name).
  function departmentLabel(agent) {
    const tagline = String(agent && agent.tagline || '').trim()
    if (tagline) return tagline
    const desc = String(agent && agent.description || '').trim()
    if (!desc) return ''
    const head = desc.split(/[:.\n]/)[0].trim()
    return head.length > 48 ? head.slice(0, 47) + '…' : head
  }

  // "## 09:15 -- Topic\nbody..." -> { time, topic, body }. A heading-less
  // entry keeps its first line as the topic.
  function parseLogEntry(content) {
    const lines = String(content || '').split('\n').map((l) => l.trim()).filter(Boolean)
    if (!lines.length) return { time: '', topic: '', body: '' }
    const m = /^#{1,6}\s*(\d{1,2}:\d{2})?\s*(?:[-–—]{1,2}\s*)?(.*)$/.exec(lines[0])
    let time = ''
    let topic = lines[0]
    const rest = lines.slice(1)
    if (m) { time = m[1] || ''; topic = (m[2] || '').trim() || lines[0] }
    const body = rest.join(' ').replace(/\s+/g, ' ').trim()
    return { time, topic, body: body.length > 180 ? body.slice(0, 179) + '…' : body }
  }

  function sortWaiting(cards) {
    return [...cards].sort((a, b) =>
      (PRIO_ORDER[a.priority] ?? 9) - (PRIO_ORDER[b.priority] ?? 9) ||
      (b.last_status_at || b.updated_at || 0) - (a.last_status_at || a.updated_at || 0))
  }

  // A project is "running" while it has unfinished cards. Pill by recency of
  // the last card change: < 24h active, < 7d in progress, else paused.
  function classifyProjects(rows, nowSec) {
    return (Array.isArray(rows) ? rows : [])
      .filter((p) => p && p.cardTotal > p.cardDone)
      .map((p) => {
        const age = p.lastActivityAt ? nowSec - p.lastActivityAt : Infinity
        const state = age < 86400 ? 'active' : age < 7 * 86400 ? 'running' : 'paused'
        return { ...p, state }
      })
      .sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0))
  }

  // --- Rendering ---

  function skeleton(root) {
    root.innerHTML = `
      <div class="aios">
        <div class="aios-header">
          <h1 class="aios-title" id="aiOsGreeting"></h1>
          <span class="aios-date" id="aiOsDate"></span>
          <span class="aios-updated" id="aiOsUpdated"></span>
          <button type="button" class="aios-btn" id="aiOsTheme"></button>
          <button type="button" class="aios-btn" id="aiOsRefresh">${esc(tr('aiOs.refresh'))}</button>
        </div>
        <div class="aios-stats" id="aiOsStats"></div>
        <section class="aios-panel sb-panel" id="aiOsSearch"></section>
        <div class="aios-grid">
          <div class="aios-col">
            <section class="aios-panel" aria-labelledby="aiOsBriefH">
              <div class="aios-head"><h2 id="aiOsBriefH">${esc(tr('aiOs.brief.title'))}</h2><span class="aios-count" id="aiOsBriefMeta"></span></div>
              <div id="aiOsBrief"></div>
            </section>
            <section class="aios-panel" aria-labelledby="aiOsWaitH">
              <div class="aios-head"><h2 id="aiOsWaitH">${esc(tr('aiOs.waiting.title'))}</h2><span class="aios-count" id="aiOsWaitMeta"></span></div>
              <div id="aiOsWaiting"></div>
            </section>
            <section class="aios-panel" aria-labelledby="aiOsProjH">
              <div class="aios-head"><h2 id="aiOsProjH">${esc(tr('aiOs.projects.title'))}</h2><span class="aios-count" id="aiOsProjMeta"></span></div>
              <div class="aios-projects" id="aiOsProjects"></div>
            </section>
          </div>
          <div class="aios-col">
            <section class="aios-panel" aria-labelledby="aiOsTeamH">
              <div class="aios-head"><h2 id="aiOsTeamH">${esc(tr('aiOs.team.title'))}</h2><span class="aios-count" id="aiOsTeamMeta"></span></div>
              <div class="aios-team" id="aiOsTeam"></div>
              <p class="aios-legend">${esc(tr('aiOs.team.legend'))}</p>
            </section>
            <section class="aios-panel" aria-labelledby="aiOsQuotaH">
              <div class="aios-head"><h2 id="aiOsQuotaH">${esc(tr('aiOs.quota.title'))}</h2><span class="aios-count">${esc(tr('aiOs.quota.windows'))}</span></div>
              <div class="aios-quota" id="aiOsQuota"></div>
            </section>
            <section class="aios-panel" aria-labelledby="aiOsLaterH">
              <div class="aios-head"><h2 id="aiOsLaterH">${esc(tr('aiOs.later.title'))}</h2></div>
              <div class="aios-later">
                ${['sales', 'content', 'research', 'kpi'].map((k) =>
                  `<div><b>${esc(tr('aiOs.later.' + k))}</b>${esc(tr('aiOs.later.' + k + '_desc'))}</div>`).join('')}
              </div>
            </section>
          </div>
        </div>
      </div>`
    root.querySelector('#aiOsRefresh').addEventListener('click', () => loadAiOsPage())
    // Visible light/dark switch on the home page. It drives the dashboard's own
    // sidebar toggle (#themeToggle), so the choice is stored the same way.
    const themeBtn = root.querySelector('#aiOsTheme')
    const syncTheme = () => {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark'
      themeBtn.textContent = tr(dark ? 'aiOs.theme.light' : 'aiOs.theme.dark')
    }
    themeBtn.addEventListener('click', () => {
      const t = document.getElementById('themeToggle')
      if (t) t.click()
      syncTheme()
    })
    syncTheme()
  }

  const $ = (id) => document.getElementById(id)
  const errorLine = (err) => `<p class="aios-muted">${esc(tr('aiOs.error', { msg: (err && err.message) || String(err) }))}</p>`

  function renderHeader(ownerName) {
    const h = localHour()
    const part = h < 10 ? 'morning' : h < 18 ? 'day' : 'evening'
    $('aiOsGreeting').textContent = ownerName
      ? tr('aiOs.greeting.' + part, { name: ownerName })
      : tr('aiOs.greeting.anon_' + part)
    $('aiOsDate').textContent = new Intl.DateTimeFormat(locale(), {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: TZ,
    }).format(new Date())
    $('aiOsUpdated').textContent = tr('aiOs.updated', {
      time: new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date()),
    })
  }

  function renderStats(ov, waitingCount, approvalCount) {
    const fmt = (n) => (typeof n === 'number' ? n.toLocaleString(locale()) : '–')
    const items = [
      [ov ? ov.agents && ov.agents.running : null, 'aiOs.stat.agents'],
      [ov ? ov.tasksToday : null, 'aiOs.stat.tasks'],
      [ov ? ov.memories && ov.memories.count : null, 'aiOs.stat.memories'],
      [waitingCount, 'aiOs.stat.waiting'],
      [approvalCount, 'aiOs.stat.approvals'],
    ]
    $('aiOsStats').innerHTML = items.map(([n, key]) => `<span><b>${esc(fmt(n))}</b>${esc(tr(key))}</span>`).join('')
  }

  function renderBrief(entries, date, isToday) {
    const box = $('aiOsBrief')
    $('aiOsBriefMeta').textContent = !entries.length ? '' : isToday ? tr('aiOs.brief.today') : tr('aiOs.brief.from_date', { date })
    if (!entries.length) { box.innerHTML = `<p class="aios-muted">${esc(tr('aiOs.brief.empty'))}</p>`; return }
    const latest = entries.slice(-BRIEF_LIMIT).reverse()
    box.innerHTML = '<ul class="aios-brief">' + latest.map((e) => {
      const p = parseLogEntry(e.content)
      return `<li>${p.time ? `<span class="aios-time">${esc(p.time)}</span> ` : ''}<span class="aios-topic">${esc(p.topic)}</span>${p.body ? `<span class="aios-why">${esc(p.body)}</span>` : ''}</li>`
    }).join('') + '</ul>'
  }

  function renderWaiting(cards, approvals) {
    const box = $('aiOsWaiting')
    $('aiOsWaitMeta').textContent = tr('aiOs.waiting.count', { cards: cards.length, approvals: approvals.length })
    if (!cards.length && !approvals.length) { box.innerHTML = `<p class="aios-muted">${esc(tr('aiOs.waiting.empty'))}</p>`; return }
    const rows = []
    for (const a of approvals) {
      rows.push(`<div class="aios-decision">
        <span class="aios-pill aios-p-new">${esc(tr('aiOs.waiting.approval'))}</span>
        <div><p>${esc(String(a.action_description || '').slice(0, 200))}</p><p class="aios-why">${esc([a.agent_id, a.category, relAge(a.requested_at)].filter(Boolean).join(' · '))}</p></div>
        <button class="aios-btn" type="button" data-aios-approvals="1">${esc(tr('aiOs.waiting.open'))}</button>
      </div>`)
    }
    const sorted = sortWaiting(cards)
    for (const c of sorted.slice(0, WAITING_LIMIT)) {
      const prio = PRIO_ORDER[c.priority] != null ? c.priority : 'normal'
      const why = [c.assignee || tr('aiOs.waiting.unassigned'), c.project, relAge(c.last_status_at || c.updated_at)].filter(Boolean).join(' · ')
      rows.push(`<div class="aios-decision">
        <span class="aios-pill aios-p-${esc(prio)}">${esc(tr('aiOs.prio.' + prio))}</span>
        <div><p>${c.seq != null ? `<span class="aios-seq">#${esc(c.seq)}</span> ` : ''}${esc(c.title)}</p><p class="aios-why">${esc(why)}</p></div>
        <button class="aios-btn" type="button" data-aios-card="${esc(c.id)}">${esc(tr('aiOs.waiting.open'))}</button>
      </div>`)
    }
    if (sorted.length > WAITING_LIMIT) {
      rows.push(`<p class="aios-more"><a href="#kanban">${esc(tr('aiOs.waiting.more', { n: sorted.length - WAITING_LIMIT }))}</a></p>`)
    }
    box.innerHTML = rows.join('')
  }

  async function openCard(id) {
    try {
      const card = await getJson('/api/kanban/' + encodeURIComponent(id))
      // showCardDetail is app.js's global card modal (it lives outside the kanban page).
      if (typeof showCardDetail === 'function') showCardDetail(card) // eslint-disable-line no-undef
      else location.hash = 'kanban'
    } catch {
      location.hash = 'kanban'
    }
  }

  function renderProjects(rows) {
    const list = classifyProjects(rows, Math.floor(Date.now() / 1000))
    const box = $('aiOsProjects')
    $('aiOsProjMeta').textContent = list.length ? String(list.length) : ''
    if (!list.length) { box.innerHTML = `<p class="aios-muted">${esc(tr('aiOs.projects.empty'))}</p>`; return }
    const pill = { active: 'aios-p-ok', running: 'aios-p-high', paused: 'aios-p-normal' }
    box.innerHTML = list.slice(0, PROJECT_LIMIT).map((p) => {
      const note = [p.description, tr('aiOs.projects.progress', { done: p.cardDone, total: p.cardTotal }),
        (p.activeAssignees || []).join(', ')].filter(Boolean).join(' · ')
      return `<div class="aios-proj"><span class="aios-name">${esc(p.project)}</span><span class="aios-pill ${pill[p.state]}">${esc(tr('aiOs.projects.' + p.state))}</span><span class="aios-note">${esc(note)}</span></div>`
    }).join('') + `<p class="aios-more"><a href="#projects">${esc(tr('aiOs.projects.more'))}</a></p>`
  }

  function renderTeam(agents) {
    const list = (Array.isArray(agents) ? agents : []).filter((a) => a && a.name)
    const ids = new Set(list.map((a) => String(a.name).toLowerCase()))
    const future = FUTURE_DEPARTMENTS.filter((d) => !ids.has(d.id))
    $('aiOsTeamMeta').textContent = future.length
      ? tr('aiOs.team.count', { n: list.length, future: future.length })
      : tr('aiOs.team.count_plain', { n: list.length })
    const cards = list.map((a) => {
      const role = departmentLabel(a) || a.displayName || a.name
      const running = !!a.running
      // The card is a <div>, not a link: the area chips inside it are buttons
      // (a button inside <a> is invalid and would navigate on click). The
      // name part links to the Agents page.
      const areas = window.AgentAreas ? window.AgentAreas.render(a.name, a.areas, { compact: true }) : ''
      const unstick = window.AgentUnstick ? window.AgentUnstick.buttonHtml(a.name, a.displayName || a.name) : ''
      return `<div class="aios-agent">
        <a class="aios-agent-link" href="#agents" title="${esc(tr(running ? 'aiOs.team.running' : 'aiOs.team.stopped'))}">
        <span class="aios-role"><span class="aios-dot ${running ? 'aios-d-ok' : 'aios-d-idle'}"></span>${esc(role)}</span>
        <span class="aios-who">${esc(a.displayName || a.name)}</span></a>${areas}${unstick}</div>`
    })
    for (const d of future) {
      cards.push(`<div class="aios-agent aios-new"><span class="aios-role"><span class="aios-dot aios-d-new"></span>${esc(d.label)}</span><span class="aios-who">${esc(tr('aiOs.team.future'))}</span></div>`)
    }
    $('aiOsTeam').innerHTML = cards.length ? cards.join('') : `<p class="aios-muted">${esc(tr('aiOs.team.empty'))}</p>`
  }

  function renderQuota(q) {
    const box = $('aiOsQuota')
    const windows = q && q.status !== 'missing'
      ? [['overview.quota.five_hour', q.fiveHour], ['overview.quota.seven_day', q.sevenDay]]
      : []
    const bars = windows.filter(([, w]) => w).map(([key, w]) => {
      const pct = Math.max(0, Math.min(100, Math.round(Number(w.usedPercentage) || 0)))
      const level = pct >= 90 ? 'crit' : pct >= 70 ? 'warn' : 'ok'
      return `<div class="aios-qrow"><span>${esc(tr(key))}</span><span class="aios-qpct">${pct}%</span></div>
        <div class="aios-bar"><span class="aios-bar-${w.expired ? 'idle' : level}" style="width:${pct}%"></span></div>`
    })
    if (!bars.length) {
      // No reading: two empty bars plus the reason, as the approved mockup shows.
      // The reason text is the overview strip's own (overview.quota.none.*).
      const reason = q && q.reason ? String(q.reason).replace(/-/g, '_') : 'no_file'
      const why = tr('overview.quota.none.' + reason)
      box.innerHTML = `<div class="aios-bar"><span></span></div><div class="aios-bar"><span></span></div>
        <p class="aios-missing">${esc(tr('aiOs.quota.missing'))}${why && !why.startsWith('overview.') ? ' <span class="aios-muted">' + esc(why) + '</span>' : ''}</p>`
      return
    }
    box.innerHTML = bars.join('') + (q.status === 'stale' ? `<p class="aios-missing">${esc(tr('aiOs.quota.stale'))}</p>` : '')
  }

  async function loadBrief() {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
    let entries = await getJson('/api/daily-log')
    let date = today
    if (!Array.isArray(entries) || !entries.length) {
      const dates = await getJson('/api/daily-log/dates').catch(() => [])
      const prev = Array.isArray(dates) ? dates.find((d) => d !== today) : null
      entries = prev ? await getJson('/api/daily-log?date=' + encodeURIComponent(prev)) : []
      date = prev || today
    }
    return { entries: Array.isArray(entries) ? entries : [], date, isToday: date === today }
  }

  // Second brain search (web/ai-os/second-brain.js): loaded on first use, then
  // mounted on the #aiOsSearch section every time the frame is rebuilt. If the
  // file is not there yet, it mounts itself once it arrives.
  let sbScriptAdded = false
  function mountSecondBrain() {
    if (window.aiOsSecondBrain) { window.aiOsSecondBrain.mount(document.getElementById('aiOsSearch')); return }
    if (sbScriptAdded) return
    sbScriptAdded = true
    const s = document.createElement('script')
    s.src = '/ai-os/second-brain.js'
    document.head.appendChild(s)
  }

  let refreshTimer = null
  let wired = false
  let builtLang = null
  let ownerName = ''

  async function loadAiOsPage() {
    const root = document.getElementById('aiOsPage')
    if (!root) return
    // Built once per language: a language switch re-enters the active page
    // through switchPage(), and the static labels must follow it. A plain
    // refresh keeps the frame and only refills the sections (no flicker).
    if (builtLang !== window._lang || !document.getElementById('aiOsStats')) {
      skeleton(root)
      builtLang = window._lang
      mountSecondBrain()
    }
    if (!wired) {
      wired = true
      root.addEventListener('click', (e) => {
        const cardBtn = e.target.closest('[data-aios-card]')
        if (cardBtn) { openCard(cardBtn.getAttribute('data-aios-card')); return }
        if (e.target.closest('[data-aios-approvals]')) location.hash = 'approvals'
      })
    }
    renderHeader(ownerName)

    const [ov, waiting, approvals, projects, agents, brief, me] = await Promise.allSettled([
      getJson('/api/overview'),
      getJson('/api/kanban?status=waiting&fields=seq,title,priority,assignee,project,updated_at,last_status_at'),
      getJson('/api/approvals?status=pending&limit=50'),
      getJson('/api/kanban-projects/summary'),
      getJson('/api/agents'),
      loadBrief(),
      getJson('/api/marveen'),
    ])
    // The page may have been left (or rebuilt) while the requests ran.
    if (root.hidden || !document.getElementById('aiOsStats')) return

    if (me.status === 'fulfilled') ownerName = String(me.value.ownerName || '')
    renderHeader(ownerName)
    const cards = waiting.status === 'fulfilled' && Array.isArray(waiting.value) ? waiting.value : []
    const pending = approvals.status === 'fulfilled' && Array.isArray(approvals.value)
      ? approvals.value.filter((a) => a && a.status === 'pending') : []
    renderStats(ov.status === 'fulfilled' ? ov.value : null,
      waiting.status === 'fulfilled' ? cards.length : null,
      approvals.status === 'fulfilled' ? pending.length : null)

    if (brief.status === 'fulfilled') renderBrief(brief.value.entries, brief.value.date, brief.value.isToday)
    else $('aiOsBrief').innerHTML = errorLine(brief.reason)

    if (waiting.status === 'fulfilled' || approvals.status === 'fulfilled') renderWaiting(cards, pending)
    else $('aiOsWaiting').innerHTML = errorLine(waiting.reason)

    if (projects.status === 'fulfilled') renderProjects(projects.value)
    else $('aiOsProjects').innerHTML = errorLine(projects.reason)

    // An open area input survives the auto-refresh (the owner is typing in it).
    const editingTeam = window.AgentAreas && window.AgentAreas.isEditing($('aiOsTeam'))
    if (agents.status === 'fulfilled') { if (!editingTeam) renderTeam(agents.value) }
    // The main agent is not a department card: its "Nem válaszol?" button sits in the team panel head.
    if (window.AgentUnstick && typeof mainAgentId === 'function') window.AgentUnstick.mount($('aiOsTeamH').parentNode, (me.status === 'fulfilled' && me.value.agentId) || mainAgentId(), (me.status === 'fulfilled' && me.value.name) || mainAgentId(), { named: true }) // eslint-disable-line no-undef
    else $('aiOsTeam').innerHTML = errorLine(agents.reason)

    if (ov.status === 'fulfilled') renderQuota(ov.value.quota)
    else $('aiOsQuota').innerHTML = errorLine(ov.reason)

    // Light auto-refresh while the page is on screen; it stops itself once the
    // page is hidden (switchPage hides it), and the next entry restarts it.
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = null
      if (!root.hidden && !document.hidden) loadAiOsPage()
    }, REFRESH_MS)
  }

  window.loadAiOsPage = loadAiOsPage
  // Test seam: the pure helpers, for the unit tests (src/__tests__/ai-os-*.test.ts).
  window.__aiOs = { departmentLabel, parseLogEntry, sortWaiting, classifyProjects, aiOsI18n: I18N }
})()
