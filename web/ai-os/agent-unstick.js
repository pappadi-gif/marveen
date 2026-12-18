// === "Nem válaszol?" menu (fork-local feature) ===
// A button on every agent card (Agents page and AI OS home), on the main agent
// card, and on the agent detail page. It opens a small dialog with three
// escalating steps for an agent whose Claude Code session got stuck:
//   1. "Mi látszik most?"  GET  /api/agents/:name/pane     (read-only)
//   2. "Kiszabadítás"      POST /api/agents/:name/unstick  (Escape only, server decides if it is safe)
//   3. "Újraindítás"       POST /api/agents/:name/restart  (existing route; confirm, and on a 409
//                           restart-blocked a second confirmed {"force": true})
// Server side: src/web/agent-unstick.ts, src/web/routes/agent-unstick.ts.
// One document-level delegated listener serves every button, so callers only
// render markup (buttonHtml) or call mount(). Loaded before app.js, inside an
// IIFE; only window.AgentUnstick is published.
;(() => {
  const I18N = {
    hu: {
      'agentUnstick.button': 'Nem válaszol?',
      'agentUnstick.button_named': '{name} nem válaszol?',
      'agentUnstick.button_tip': 'Ha az ügynök nem reagál: megnézheted, mi látszik nála, kiszabadíthatod vagy újraindíthatod.',
      'agentUnstick.title': 'Nem válaszol? {name}',
      'agentUnstick.intro': 'Ha az ügynök nem reagál, haladj sorban: először nézd meg, mi látszik nála, aztán próbáld a kiszabadítást, és csak ha ez sem segít, indítsd újra.',
      'agentUnstick.step.pane': '1. Mi látszik most?',
      'agentUnstick.step.unstick': '2. Kiszabadítás',
      'agentUnstick.step.restart': '3. Újraindítás',
      'agentUnstick.help.pane': 'Megmutatja az ügynök képernyőjét. Semmit nem változtat rajta.',
      'agentUnstick.help.unstick': 'Ha egy menüben ragadt, bezárja (Escape gombnyomással). Folyamatban lévő munkát nem szakít meg, és nem töröl semmit.',
      'agentUnstick.help.restart': 'Végső megoldás. Ha az ügynök éppen dolgozik valamin, az a munka félbeszakad.',
      'agentUnstick.loading': 'Egy pillanat...',
      'agentUnstick.state_label': 'Állapot: {text}',
      'agentUnstick.state.prompt': 'Rendben van: a szokásos beviteli mezőnél áll, fogadja az üzeneteket.',
      'agentUnstick.state.busy': 'Éppen dolgozik. Ilyenkor nem nyúlunk hozzá, mert a kiszabadítás megszakítaná a munkáját. Várj egy kicsit, és nézd meg újra.',
      'agentUnstick.state.menu': 'Egy menüben ragadt (például /mcp). A Kiszabadítás gomb bezárja.',
      'agentUnstick.state.permission': 'Engedélyre vár egy művelethez. Ezt a Terminal ablakban kell eldönteni: a kiszabadítás itt elutasítaná a kérést, ezért nem nyúlunk hozzá.',
      'agentUnstick.state.model-consent': 'A modellhasználati kérdésnél áll. Ezt a rendszer pár percen belül magától megválaszolja. Ha nem, indítsd újra.',
      'agentUnstick.state.first-run': 'Egy indulási képernyőn áll (például bejelentkezés vagy mappa-jóváhagyás). Az Escape itt kiléptetné, ezért nem nyúlunk hozzá. Nézd meg a Terminal ablakban, vagy kérj segítséget.',
      'agentUnstick.state.held-message': 'Egy másik ügynöktől jött üzenet vár döntésre. Az Escape elutasítaná, ezért nem nyúlunk hozzá. A Terminal ablakban döntheted el.',
      'agentUnstick.state.feedback-card': 'Egy visszajelzés-kártya van nyitva. A rendszer a következő üzenet előtt magától bezárja.',
      'agentUnstick.state.error': 'Egy hibában akadt el, amiből a kiszabadítás nem hozza ki. Ilyenkor az Újraindítás segít.',
      'agentUnstick.state.unknown': 'Nem ismerem fel pontosan, mi látszik. A Kiszabadítás megpróbálhatja: csak Escape-et küld, munkát nem szakít meg.',
      'agentUnstick.state.unreadable': 'Nem sikerült kiolvasni a képernyőjét.',
      'agentUnstick.not_running': 'Az ügynök most nem fut, ezért nincs mit megnézni vagy kiszabadítani.',
      'agentUnstick.result.recovered': 'Sikerült: {n} Escape után az ügynök újra a beviteli mezőnél áll.',
      'agentUnstick.result.recovered_busy': 'Sikerült: {n} Escape után az ügynök kilépett a menüből, és már dolgozik.',
      'agentUnstick.result.already': 'Nem kellett semmit tenni: az ügynök már a beviteli mezőnél áll. Ha mégsem válaszol, próbáld az Újraindítást.',
      'agentUnstick.result.not_safe': 'Nem küldtem semmit. {text}',
      'agentUnstick.result.not_recovered': 'Elküldtem {n} Escape-et, de az ügynök még nem állt vissza a beviteli mezőhöz. {text} Ha így marad, jöhet az Újraindítás.',
      'agentUnstick.restart.confirm_title': 'Újraindítás',
      'agentUnstick.restart.confirm': 'Biztosan újraindítod? Ha az ügynök éppen dolgozik valamin, az a munka félbeszakad. Csak akkor válaszd, ha a kiszabadítás nem segített.',
      'agentUnstick.restart.confirm_ok': 'Újraindítás',
      'agentUnstick.restart.blocked.busy': 'A rendszer visszatartotta az újraindítást, mert az ügynök dolgozónak látszik.',
      'agentUnstick.restart.blocked.no-pane': 'A rendszer visszatartotta az újraindítást, mert nem tudta kiolvasni az ügynök képernyőjét.',
      'agentUnstick.restart.blocked.other': 'A rendszer visszatartotta az újraindítást.',
      'agentUnstick.restart.force_confirm': '{reason} Ha biztos vagy benne, hogy beragadt, kényszerítheted az újraindítást. Ez megszakítja a folyamatban lévő munkát.',
      'agentUnstick.restart.force_ok': 'Mégis újraindítom',
      'agentUnstick.restart.cancelled': 'Az újraindítás elmaradt.',
      'agentUnstick.restart.started': 'Az újraindítás elindult. Kb. fél perc múlva kattints a "Mi látszik most?" gombra, és nézd meg, rendben van-e.',
      'agentUnstick.error.login': 'Ehhez be kell jelentkezned a dashboardra.',
      'agentUnstick.error.not_found': 'Ezt az ügynököt nem találom.',
      'agentUnstick.error.unreachable': 'Az ügynök egy másik gépen fut, ami most nem érhető el.',
      'agentUnstick.error.send_failed': 'Nem sikerült elküldeni az Escape-et az ügynöknek.',
      'agentUnstick.error.in_progress': 'Már folyamatban van egy kiszabadítás ennél az ügynöknél. Várj pár másodpercet.',
      'agentUnstick.error.stopped': 'Az ügynököt szándékosan leállították, ezért az újraindítás nem indítja el. Elindítani az ügynök adatlapján, az Indítás gombbal tudod.',
      'agentUnstick.error.generic': 'Nem sikerült: {msg}',
      'agentUnstick.close': 'Bezárás',
      'agentUnstick.cancel': 'Mégse',
    },
    en: {
      'agentUnstick.button': 'Not responding?',
      'agentUnstick.button_named': '{name} not responding?',
      'agentUnstick.button_tip': 'If the agent does not react: see what it shows, free it, or restart it.',
      'agentUnstick.title': 'Not responding? {name}',
      'agentUnstick.intro': 'If the agent does not react, go in order: first look at what it shows, then try to free it, and restart it only if that does not help.',
      'agentUnstick.step.pane': '1. What is on screen?',
      'agentUnstick.step.unstick': '2. Free it',
      'agentUnstick.step.restart': '3. Restart',
      'agentUnstick.help.pane': 'Shows the agent\'s screen. Changes nothing.',
      'agentUnstick.help.unstick': 'If it is stuck in a menu, closes it (with Escape). Never interrupts running work and deletes nothing.',
      'agentUnstick.help.restart': 'Last resort. If the agent is working on something, that work is interrupted.',
      'agentUnstick.loading': 'One moment...',
      'agentUnstick.state_label': 'State: {text}',
      'agentUnstick.state.prompt': 'Fine: it is at its normal input prompt and takes messages.',
      'agentUnstick.state.busy': 'It is working. It is left alone, because freeing it would interrupt its work. Wait a bit and look again.',
      'agentUnstick.state.menu': 'It is stuck in a menu (for example /mcp). "Free it" closes it.',
      'agentUnstick.state.permission': 'It is waiting for a permission decision. Decide it in the Terminal window: Escape would deny the request, so it is left alone.',
      'agentUnstick.state.model-consent': 'It is on the model usage question. The system answers it within a few minutes. If not, restart it.',
      'agentUnstick.state.first-run': 'It is on a startup screen (for example login or folder trust). Escape would quit it, so it is left alone. Check the Terminal window or ask for help.',
      'agentUnstick.state.held-message': 'A message from another agent waits for a decision. Escape would decline it, so it is left alone. Decide it in the Terminal window.',
      'agentUnstick.state.feedback-card': 'A feedback card is open. The system closes it before the next message.',
      'agentUnstick.state.error': 'It is stuck on an error that freeing cannot fix. A restart helps.',
      'agentUnstick.state.unknown': 'I cannot tell exactly what is on screen. "Free it" may try: it only sends Escape and never interrupts work.',
      'agentUnstick.state.unreadable': 'Could not read its screen.',
      'agentUnstick.not_running': 'The agent is not running, so there is nothing to look at or free.',
      'agentUnstick.result.recovered': 'Done: after {n} Escape the agent is back at its input prompt.',
      'agentUnstick.result.recovered_busy': 'Done: after {n} Escape the agent left the menu and is working.',
      'agentUnstick.result.already': 'Nothing to do: the agent is already at its input prompt. If it still does not respond, try Restart.',
      'agentUnstick.result.not_safe': 'Nothing was sent. {text}',
      'agentUnstick.result.not_recovered': 'Sent {n} Escape, but the agent is not back at its input prompt yet. {text} If it stays like this, restart it.',
      'agentUnstick.restart.confirm_title': 'Restart',
      'agentUnstick.restart.confirm': 'Restart the agent? If it is working on something, that work is interrupted. Only do this if freeing it did not help.',
      'agentUnstick.restart.confirm_ok': 'Restart',
      'agentUnstick.restart.blocked.busy': 'The system held the restart back because the agent looks busy.',
      'agentUnstick.restart.blocked.no-pane': 'The system held the restart back because it could not read the agent\'s screen.',
      'agentUnstick.restart.blocked.other': 'The system held the restart back.',
      'agentUnstick.restart.force_confirm': '{reason} If you are sure it is stuck, you can force the restart. This interrupts the running work.',
      'agentUnstick.restart.force_ok': 'Restart anyway',
      'agentUnstick.restart.cancelled': 'The restart was not done.',
      'agentUnstick.restart.started': 'The restart has started. In about half a minute click "What is on screen?" to check it.',
      'agentUnstick.error.login': 'This needs the dashboard login.',
      'agentUnstick.error.not_found': 'This agent was not found.',
      'agentUnstick.error.unreachable': 'The agent runs on another machine that is not reachable right now.',
      'agentUnstick.error.send_failed': 'Could not send Escape to the agent.',
      'agentUnstick.error.in_progress': 'Freeing this agent is already in progress. Wait a few seconds.',
      'agentUnstick.error.stopped': 'The agent was stopped on purpose, so a restart does not start it. Start it on the agent\'s detail page.',
      'agentUnstick.error.generic': 'Failed: {msg}',
      'agentUnstick.close': 'Close',
      'agentUnstick.cancel': 'Cancel',
    },
  }
  window._i18n = window._i18n || {}
  for (const lang of Object.keys(I18N)) {
    window._i18n[lang] = Object.assign(window._i18n[lang] || {}, I18N[lang])
  }

  const tr = (key, params) => (typeof window.t === 'function' ? window.t(key, params) : key)
  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  const stateText = (state) => tr('agentUnstick.state.' + (I18N.hu['agentUnstick.state.' + state] ? state : 'unknown'))

  /** The button markup for one agent. `opts.named` puts the agent's name in the text (where no card says whose it is). */
  function buttonHtml(name, label, opts = {}) {
    const text = opts.named ? tr('agentUnstick.button_named', { name: label || name }) : tr('agentUnstick.button')
    return `<button type="button" class="btn-secondary btn-compact au-btn" data-au-agent="${esc(name)}" data-au-label="${esc(label || name)}" title="${esc(tr('agentUnstick.button_tip'))}">${esc(text)}</button>`
  }

  /** Appends the button to `container` (once; a repeated call replaces it). */
  function mount(container, name, label, opts = {}) {
    if (!container || !name) return
    const old = container.querySelector(':scope > .au-btn')
    if (old) old.remove()
    container.insertAdjacentHTML('beforeend', buttonHtml(name, label, opts))
  }

  /** Agent detail page: puts (or replaces) the button at the end of the info column next to the description. */
  function mountDetail(name, label) {
    const desc = document.getElementById('agentDetailDesc')
    const host = desc && desc.parentNode
    if (!host) return
    const old = host.querySelector(':scope > .au-mount')
    if (old) old.remove()
    if (!name) return
    const wrap = document.createElement('div')
    wrap.className = 'au-mount'
    wrap.innerHTML = buttonHtml(name, label)
    host.appendChild(wrap)
  }

  async function call(method, url, body) {
    const init = { method }
    if (body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' }
      init.body = JSON.stringify(body)
    }
    const res = await fetch(url, init)
    let data = null
    try { data = await res.json() } catch { /* non-JSON error page */ }
    return { res, data: data || {} }
  }

  function errorText(res, data) {
    if (res.status === 403) return tr('agentUnstick.error.login')
    if (res.status === 404) return tr('agentUnstick.error.not_found')
    if (data.code === 'host-unreachable') return tr('agentUnstick.error.unreachable')
    if (data.code === 'not-running') return tr('agentUnstick.not_running')
    if (data.code === 'send-failed') return tr('agentUnstick.error.send_failed')
    if (data.code === 'in-progress') return tr('agentUnstick.error.in_progress')
    if (data.code === 'stopped-not-desired') return tr('agentUnstick.error.stopped')
    return tr('agentUnstick.error.generic', { msg: data.error || ('HTTP ' + res.status) })
  }

  async function confirmBox(title, message, okLabel) {
    if (typeof window.confirmDialog === 'function') {
      return window.confirmDialog({ title, message, okLabel, danger: true, cancelLabel: tr('agentUnstick.cancel') })
    }
    return window.confirm(message)
  }

  function openDialog(name, label) {
    const base = '/api/agents/' + encodeURIComponent(name)
    const previous = document.activeElement
    const overlay = document.createElement('div')
    overlay.className = 'modal-overlay active au-overlay'
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-modal', 'true')
    overlay.setAttribute('data-au-dialog', name)
    overlay.innerHTML = `<div class="modal modal-wide au-modal">
      <div class="modal-header"><h2>${esc(tr('agentUnstick.title', { name: label }))}</h2>
        <button type="button" class="modal-close" data-au-close="1" aria-label="${esc(tr('agentUnstick.close'))}">×</button></div>
      <div class="modal-body au-body">
        <p class="au-intro">${esc(tr('agentUnstick.intro'))}</p>
        <div class="au-steps">
          <div class="au-step"><button type="button" class="btn-secondary" data-au-act="pane">${esc(tr('agentUnstick.step.pane'))}</button><span>${esc(tr('agentUnstick.help.pane'))}</span></div>
          <div class="au-step"><button type="button" class="btn-primary" data-au-act="unstick">${esc(tr('agentUnstick.step.unstick'))}</button><span>${esc(tr('agentUnstick.help.unstick'))}</span></div>
          <div class="au-step"><button type="button" class="btn-danger" data-au-act="restart">${esc(tr('agentUnstick.step.restart'))}</button><span>${esc(tr('agentUnstick.help.restart'))}</span></div>
        </div>
        <p class="au-status" role="status" aria-live="polite"></p>
        <pre class="au-pane" hidden></pre>
      </div></div>`
    document.body.appendChild(overlay)
    const statusEl = overlay.querySelector('.au-status')
    const paneEl = overlay.querySelector('.au-pane')
    const buttons = [...overlay.querySelectorAll('[data-au-act]')]
    let busy = false

    const setStatus = (text, kind) => {
      statusEl.textContent = text
      statusEl.className = 'au-status' + (kind ? ' au-' + kind : '')
    }
    const showPane = (text) => {
      paneEl.hidden = !text
      paneEl.textContent = text || ''
      if (text) paneEl.scrollTop = paneEl.scrollHeight
    }
    const withBusy = async (fn) => {
      if (busy) return
      busy = true
      for (const b of buttons) b.disabled = true
      setStatus(tr('agentUnstick.loading'))
      try { await fn() } catch (err) {
        setStatus(tr('agentUnstick.error.generic', { msg: (err && err.message) || String(err) }), 'err')
      } finally {
        busy = false
        for (const b of buttons) b.disabled = false
      }
    }

    const actions = {
      async pane() {
        const { res, data } = await call('GET', base + '/pane')
        if (!res.ok) { setStatus(errorText(res, data), 'err'); return }
        if (data.running === false) { showPane(''); setStatus(tr('agentUnstick.not_running'), 'warn'); return }
        showPane(data.text)
        setStatus(tr('agentUnstick.state_label', { text: stateText(data.state) }), data.state === 'prompt' ? 'ok' : 'warn')
      },
      async unstick() {
        const { res, data } = await call('POST', base + '/unstick')
        if (!res.ok) { setStatus(errorText(res, data), 'err'); return }
        showPane(data.text)
        if (data.refused === 'already-at-prompt') setStatus(tr('agentUnstick.result.already'), 'ok')
        else if (data.refused === 'not-safe') setStatus(tr('agentUnstick.result.not_safe', { text: stateText(data.before) }), 'warn')
        else if (data.recovered) setStatus(tr(data.after === 'busy' ? 'agentUnstick.result.recovered_busy' : 'agentUnstick.result.recovered', { n: data.escapesSent }), 'ok')
        else setStatus(tr('agentUnstick.result.not_recovered', { n: data.escapesSent, text: stateText(data.after) }), 'warn')
      },
      async restart() {
        const ok = await confirmBox(tr('agentUnstick.restart.confirm_title'), tr('agentUnstick.restart.confirm'), tr('agentUnstick.restart.confirm_ok'))
        if (!ok) { setStatus(tr('agentUnstick.restart.cancelled')); return }
        let { res, data } = await call('POST', base + '/restart', {})
        if (res.status === 409 && data.error === 'restart-blocked') {
          const reasonKey = data.reason === 'busy' || data.reason === 'no-pane' ? data.reason : 'other'
          const forced = await confirmBox(
            tr('agentUnstick.restart.confirm_title'),
            tr('agentUnstick.restart.force_confirm', { reason: tr('agentUnstick.restart.blocked.' + reasonKey) }),
            tr('agentUnstick.restart.force_ok'),
          )
          if (!forced) { setStatus(tr('agentUnstick.restart.cancelled')); return }
          ;({ res, data } = await call('POST', base + '/restart', { force: true }))
        }
        if (!res.ok) { setStatus(errorText(res, data), 'err'); return }
        showPane('')
        setStatus(tr('agentUnstick.restart.started'), 'ok')
      },
    }

    const close = () => {
      document.removeEventListener('keydown', onKey)
      overlay.remove()
      if (previous && previous.isConnected && typeof previous.focus === 'function') previous.focus()
    }
    // Escape closes this dialog, except while a confirm dialog opened from it is
    // up (that one answers its own Escape as "no"; app.js's global Escape handler
    // skips the same case).
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('.confirm-dialog')) return
      close()
    }
    document.addEventListener('keydown', onKey)
    overlay.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null
      if (!target) return
      if (target === overlay || target.closest('[data-au-close]')) { if (!busy) close(); return }
      const act = target.closest('[data-au-act]')
      if (act) withBusy(actions[act.getAttribute('data-au-act')])
    })
    buttons[0].focus()
    // Step 1 is read-only, so it runs at once: the owner sees where the agent is.
    withBusy(actions.pane)
  }

  // The buttons sit inside clickable cards: stop the click here so it does
  // not open the agent detail or follow a link.
  document.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null
    const btn = target && target.closest('.au-btn[data-au-agent]')
    if (!btn) return
    e.preventDefault()
    e.stopPropagation()
    openDialog(btn.getAttribute('data-au-agent'), btn.getAttribute('data-au-label'))
  }, true)

  window.AgentUnstick = { buttonHtml, mount, mountDetail, open: openDialog, i18n: I18N }
})()
