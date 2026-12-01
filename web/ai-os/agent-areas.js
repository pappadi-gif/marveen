// === Agent areas chips (fork-local feature) ===
// The list of fields an agent is "the agent of" (April: stratégia, márka, SEO,
// ...), shown as chips with a remove (×) on each and an add (+) chip that opens
// an inline input (Enter adds, Esc cancels). Used on the AI OS home page cards
// (web/ai-os/ai-os.js renderTeam) and on the agent detail page (web/app.js, one
// mountAfter() call per detail open). Server side: src/web/agent-areas.ts,
// PUT /api/agents/:name/areas.
//
// Every change PUTs the full list and re-renders from the server's answer. One
// document-level delegated listener serves every chip list on the page, so the
// callers only render markup. Loaded after web/lang/*.js and before app.js,
// inside an IIFE; only window.AgentAreas is published.
;(() => {
  const I18N = {
    hu: {
      'agentAreas.label': 'Területek',
      'agentAreas.add': 'Terület hozzáadása',
      'agentAreas.remove': 'Eltávolítás: {area}',
      'agentAreas.placeholder': 'Új terület, Enter',
      'agentAreas.empty': 'Nincs megadott terület.',
      'agentAreas.save_failed': 'Nem sikerült menteni a területeket: {msg}',
    },
    en: {
      'agentAreas.label': 'Areas',
      'agentAreas.add': 'Add area',
      'agentAreas.remove': 'Remove: {area}',
      'agentAreas.placeholder': 'New area, Enter',
      'agentAreas.empty': 'No areas set.',
      'agentAreas.save_failed': 'Could not save the areas: {msg}',
    },
  }
  window._i18n = window._i18n || {}
  for (const lang of Object.keys(I18N)) {
    window._i18n[lang] = Object.assign(window._i18n[lang] || {}, I18N[lang])
  }

  const MAX_LEN = 60
  const tr = (key, params) => (typeof window.t === 'function' ? window.t(key, params) : key)
  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')


  /** The chip list markup for one agent. `opts.compact` drops the empty hint. */
  function render(name, areas, opts = {}) {
    const list = Array.isArray(areas) ? areas.filter((a) => typeof a === 'string') : []
    const chips = list.map((a, i) =>
      `<span class="aa-chip"><span class="aa-text">${esc(a)}</span><button type="button" class="aa-x" data-aa-remove="${i}" aria-label="${esc(tr('agentAreas.remove', { area: a }))}" title="${esc(tr('agentAreas.remove', { area: a }))}">×</button></span>`)
    const empty = !list.length && !opts.compact ? `<span class="aa-empty">${esc(tr('agentAreas.empty'))}</span>` : ''
    return `<div class="aa-areas" data-aa-agent="${esc(name)}" data-aa-list="${esc(JSON.stringify(list))}" role="list" aria-label="${esc(tr('agentAreas.label'))}">`
      + chips.join('') + empty
      + `<button type="button" class="aa-chip aa-add" data-aa-add="1" aria-label="${esc(tr('agentAreas.add'))}" title="${esc(tr('agentAreas.add'))}">+</button></div>`
  }

  function readList(box) {
    try {
      const v = JSON.parse(box.getAttribute('data-aa-list') || '[]')
      return Array.isArray(v) ? v : []
    } catch { return [] }
  }

  function rerender(box, list) {
    const name = box.getAttribute('data-aa-agent')
    const compact = box.classList.contains('aa-compact')
    const tmp = document.createElement('div')
    tmp.innerHTML = render(name, list, { compact })
    const fresh = tmp.firstElementChild
    if (compact) fresh.classList.add('aa-compact')
    box.replaceWith(fresh)
    return fresh
  }

  async function save(box, next) {
    const name = box.getAttribute('data-aa-agent')
    box.classList.add('aa-busy')
    try {
      const res = await fetch('/api/agents/' + encodeURIComponent(name) + '/areas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ areas: next }),
      })
      let body = null
      try { body = await res.json() } catch { /* non-JSON error page */ }
      if (!res.ok || !body || !Array.isArray(body.areas)) {
        throw new Error((body && body.error) || ('HTTP ' + res.status))
      }
      // Every list of this agent on the page follows (home card and detail).
      for (const other of document.querySelectorAll('.aa-areas[data-aa-agent]')) {
        if (other.getAttribute('data-aa-agent') === name) rerender(other, body.areas)
      }
    } catch (err) {
      box.classList.remove('aa-busy')
      const msg = tr('agentAreas.save_failed', { msg: (err && err.message) || String(err) })
      if (typeof window.showToast === 'function') window.showToast(msg, 5000)
      else console.warn(msg)
      rerender(box, readList(box))
    }
  }

  function openInput(box, addBtn) {
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'aa-input'
    input.maxLength = MAX_LEN
    input.placeholder = tr('agentAreas.placeholder')
    input.setAttribute('aria-label', tr('agentAreas.add'))
    input.setAttribute('data-aa-input', '1')
    addBtn.replaceWith(input)
    input.focus()
  }

  function commitInput(input) {
    const box = input.closest('.aa-areas')
    if (!box) return
    const value = input.value.replace(/\s+/g, ' ').trim()
    const list = readList(box)
    if (!value || list.some((a) => a.toLowerCase() === value.toLowerCase())) { rerender(box, list); return }
    save(box, [...list, value])
  }

  // The chips can sit inside a clickable card: stop the click here so it does
  // not reach a card-level handler or link.
  document.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null
    const box = target && target.closest('.aa-areas')
    if (!box) return
    e.preventDefault()
    e.stopPropagation()
    if (box.classList.contains('aa-busy')) return
    const rm = target.closest('[data-aa-remove]')
    if (rm) {
      const i = Number(rm.getAttribute('data-aa-remove'))
      const list = readList(box)
      if (Number.isInteger(i) && i >= 0 && i < list.length) save(box, list.filter((_, j) => j !== i))
      return
    }
    const add = target.closest('[data-aa-add]')
    if (add) openInput(box, add)
  }, true)

  document.addEventListener('keydown', (e) => {
    const input = e.target instanceof Element ? e.target.closest('[data-aa-input]') : null
    if (!input) return
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commitInput(input) }
    else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation()
      const box = input.closest('.aa-areas')
      if (box) rerender(box, readList(box))
    }
  }, true)

  // Leaving the input without Enter cancels it (an empty one leaves no trace).
  document.addEventListener('focusout', (e) => {
    const input = e.target instanceof Element ? e.target.closest('[data-aa-input]') : null
    if (!input) return
    setTimeout(() => {
      const box = input.isConnected ? input.closest('.aa-areas') : null
      if (box && !box.classList.contains('aa-busy') && document.activeElement !== input) rerender(box, readList(box))
    }, 0)
  })

  /** Puts (or replaces) the chip list right after `anchor`; with no agent name it removes it. */
  function mountAfter(anchor, name, areas) {
    if (!anchor || !anchor.parentNode) return
    const next = anchor.nextElementSibling
    if (next && next.classList.contains('aa-mount')) next.remove()
    if (!name) return
    const wrap = document.createElement('div')
    wrap.className = 'aa-mount'
    wrap.innerHTML = render(name, areas)
    anchor.after(wrap)
  }

  /** True while an add input is open inside `root` (the home page skips its auto-refresh of that block). */
  function isEditing(root) {
    const a = document.activeElement
    return !!(a && a.matches && a.matches('[data-aa-input]') && (!root || root.contains(a)))
  }

  window.AgentAreas = { render, mountAfter, isEditing, i18n: I18N }
})()
