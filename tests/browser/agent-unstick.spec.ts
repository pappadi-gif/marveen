// "Nem válaszol?" menu (web/ai-os/agent-unstick.js): the button on the AI OS
// cards, the main agent, the Agents page cards and the detail page; the dialog
// runs the three steps against stubbed /pane, /unstick and /restart routes.
// Static web/ with the API stubbed, as the other specs in this folder do.
import { test, expect, type Page } from '@playwright/test'

const KEY = 'a'.repeat(64)
const now = Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function open(page: Page, path = '/index.html') {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  // the catch-all FIRST: Playwright gives the last matching handler priority
  await page.route('**/api/**', (r) => r.fulfill(json({})))
  await page.route('**/api/auth/status', (r) => r.fulfill(json({ authenticated: true, method: 'token', login_available: false })))
  await page.route('**/api/onboarding/status', (r) => r.fulfill(json({ needsOnboarding: false })))
  await page.route('**/api/marveen', (r) => r.fulfill(json({ name: 'Szecska', brandName: 'Marveen', agentId: 'dojo', ownerName: 'Adam' })))
  await page.route('**/api/overview', (r) => r.fulfill(json({
    agents: { total: 2, running: 1 }, tasksToday: 0, tasksYesterday: 0,
    memories: { count: 1, categories: 1 }, skills: { count: 0, today: 0 }, team: [], activity: [],
    quota: { status: 'missing', reason: 'no-source' }, quotaFable: null,
  })))
  await page.route('**/api/kanban?*', (r) => r.fulfill(json([])))
  await page.route('**/api/approvals?*', (r) => r.fulfill(json([])))
  await page.route('**/api/kanban-projects/summary', (r) => r.fulfill(json([])))
  await page.route('**/api/agents', (r) => r.fulfill(json([
    { name: 'aika', displayName: 'Aika', tagline: '', description: 'Technológiai részleg: szoftver', areas: ['szoftver'], running: true },
    { name: 'april', displayName: 'April', tagline: '', description: 'Marketing-részleg: stratégia', areas: [], running: false },
  ])))
  await page.route('**/api/daily-log', (r) => r.fulfill(json([{ id: 1, content: '## 09:15 -- x\ny', created_at: now - 3600 }])))
  await page.addInitScript((k) => {
    try { localStorage.setItem('marveen-dashboard-token', k); localStorage.setItem('marveen.lang', 'hu') } catch { /* ignore */ }
  }, KEY)
  await page.goto(path)
  return errors
}

const MENU_TEXT = '   Manage MCP servers\n   ↑/↓ to navigate · Enter to confirm · Esc to cancel'

test('AI OS card: the dialog shows the pane at once, frees the agent, and the card does not navigate', async ({ page }) => {
  const errors = await open(page)
  const calls: string[] = []
  await page.route('**/api/agents/aika/pane', (r) => { calls.push('pane'); return r.fulfill(json({ running: true, state: 'menu', text: MENU_TEXT })) })
  await page.route('**/api/agents/aika/unstick', (r) => {
    calls.push('unstick:' + r.request().method())
    return r.fulfill(json({ ok: true, recovered: true, escapesSent: 1, before: 'menu', after: 'prompt', text: '❯ ' }))
  })
  const btn = page.locator('#aiOsTeam .aios-agent .au-btn[data-au-agent="aika"]')
  await expect(btn).toHaveText('Nem válaszol?')
  await btn.click()
  await expect(page).toHaveURL(/#aiOs$/)
  const dlg = page.locator('.au-overlay[data-au-dialog="aika"]')
  await expect(dlg).toBeVisible()
  await expect(dlg.locator('h2')).toContainText('Nem válaszol? Aika')
  await expect(dlg.locator('.au-pane')).toContainText('Manage MCP servers')
  await expect(dlg.locator('.au-status')).toContainText('Egy menüben ragadt')
  await dlg.locator('[data-au-act="unstick"]').click()
  await expect(dlg.locator('.au-status')).toHaveText('Sikerült: 1 Escape után az ügynök újra a beviteli mezőnél áll.')
  expect(calls).toEqual(['pane', 'unstick:POST'])
  if (process.env.AIOS_SCREENSHOT) await page.screenshot({ path: process.env.AIOS_SCREENSHOT.replace(/\.png$/, '-unstick.png') })
  // Escape closes the dialog (it is the top one)
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the main agent button sits in the team head with its name; a refused unstick explains why', async ({ page }) => {
  const errors = await open(page)
  await page.route('**/api/agents/dojo/pane', (r) => r.fulfill(json({ running: true, state: 'permission', text: 'Do you want to proceed?' })))
  await page.route('**/api/agents/dojo/unstick', (r) => r.fulfill(json({ ok: true, recovered: false, escapesSent: 0, before: 'permission', after: 'permission', refused: 'not-safe', text: 'x' })))
  const btn = page.locator('.aios-head .au-btn[data-au-agent="dojo"]')
  await expect(btn).toHaveText('Szecska nem válaszol?')
  await btn.click()
  const dlg = page.locator('.au-overlay[data-au-dialog="dojo"]')
  await expect(dlg.locator('.au-status')).toContainText('Engedélyre vár')
  await dlg.locator('[data-au-act="unstick"]').click()
  await expect(dlg.locator('.au-status')).toContainText('Nem küldtem semmit. Engedélyre vár')
  expect(errors).toEqual([])
})

test('restart: confirm, then a 409 restart-blocked asks again and retries with force', async ({ page }) => {
  const errors = await open(page)
  await page.route('**/api/agents/dojo/pane', (r) => r.fulfill(json({ running: true, state: 'busy', text: '✢ working' })))
  const bodies: string[] = []
  await page.route('**/api/agents/dojo/restart', (r) => {
    const body = r.request().postData() || ''
    bodies.push(body)
    return body.includes('force')
      ? r.fulfill(json({ ok: true }))
      : r.fulfill(json({ error: 'restart-blocked', reason: 'busy', hint: 'x' }, 409))
  })
  await page.locator('.aios-head .au-btn[data-au-agent="dojo"]').click()
  const dlg = page.locator('.au-overlay[data-au-dialog="dojo"]')
  await expect(dlg.locator('.au-status')).toContainText('Éppen dolgozik')

  // Cancel at the first confirm: nothing is posted
  await dlg.locator('[data-au-act="restart"]').click()
  const confirm = page.locator('.modal-overlay.active .confirm-dialog')
  await expect(confirm).toContainText('a munka félbeszakad')
  await confirm.locator('.btn-secondary').click()
  await expect(dlg.locator('.au-status')).toHaveText('Az újraindítás elmaradt.')
  expect(bodies).toEqual([])

  await dlg.locator('[data-au-act="restart"]').click()
  await page.locator('.modal-overlay.active .confirm-dialog .btn-danger').click()
  await expect(page.locator('.modal-overlay.active .confirm-dialog')).toContainText('dolgozónak látszik')
  await page.locator('.modal-overlay.active .confirm-dialog .btn-danger').click()
  await expect(dlg.locator('.au-status')).toContainText('Az újraindítás elindult')
  expect(bodies.map((b) => JSON.parse(b))).toEqual([{}, { force: true }])
  expect(errors).toEqual([])
})

test('Agents page: a button on the main and the sub-agent cards that does not open the detail; detail page has one too', async ({ page }) => {
  const errors = await open(page, '/index.html#agents')
  await page.route('**/api/agents/april/pane', (r) => r.fulfill(json({ running: false, state: 'unreadable', text: '' })))
  await expect(page.locator('.agent-card.marveen-card .agent-card-actions .au-btn[data-au-agent="dojo"]')).toBeVisible()
  const april = page.locator('.agent-card[data-name="april"] .agent-card-actions .au-btn')
  await april.click()
  const dlg = page.locator('.au-overlay[data-au-dialog="april"]')
  await expect(dlg.locator('.au-status')).toHaveText('Az ügynök most nem fut, ezért nincs mit megnézni vagy kiszabadítani.')
  await expect(page.locator('#agentDetailOverlay')).not.toHaveClass(/active/)
  await dlg.locator('[data-au-close]').click()
  await expect(dlg).toHaveCount(0)

  await page.route('**/api/agents/april', (r) => r.fulfill(json({
    name: 'april', displayName: 'April', tagline: '', description: 'Marketing', areas: [],
    model: 'claude-opus-5', running: false, claudeMd: '', soulMd: '', mcpJson: '{}', skills: [], team: { role: 'member', reportsTo: null },
  })))
  await page.evaluate(() => (window as unknown as { openAgentDetail: (n: string) => Promise<void> }).openAgentDetail('april'))
  await expect(page.locator('.detail-info > .au-mount .au-btn[data-au-agent="april"]')).toBeVisible()
  // The detail modal's other tabs read endpoints the catch-all stub answers with {}: their shape errors are the stub's.
  expect(errors.filter((m) => !/^(profiles is not iterable|plans\.some is not a function)$/.test(m))).toEqual([])
})
