// AI OS home page (fork-local feature): the page renders every section from the
// existing APIs, is the landing page when no #hash is given, renders the
// "no quota reading" state, and opens a waiting card's detail modal.
// Static web/ with the API stubbed, as the other specs in this folder do.
import { test, expect, type Page } from '@playwright/test'

const KEY = 'a'.repeat(64)
const now = Math.floor(Date.now() / 1000)

async function open(page: Page, path = '/index.html') {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  // the catch-all FIRST: Playwright gives the last matching handler priority
  await page.route('**/api/**', (r) => r.fulfill(json({})))
  await page.route('**/api/auth/status', (r) => r.fulfill(json({ authenticated: true, method: 'token', login_available: false })))
  await page.route('**/api/onboarding/status', (r) => r.fulfill(json({ needsOnboarding: false })))
  await page.route('**/api/marveen', (r) => r.fulfill(json({ name: 'Szecska', brandName: 'Marveen', agentId: 'dojo', ownerName: 'Adam' })))
  await page.route('**/api/overview', (r) => r.fulfill(json({
    agents: { total: 7, running: 7 }, tasksToday: 8, tasksYesterday: 3,
    memories: { count: 168, categories: 4 }, skills: { count: 1, today: 0 }, team: [], activity: [],
    quota: { status: 'missing', reason: 'no-source' }, quotaFable: null,
  })))
  await page.route('**/api/kanban?*', (r) => r.fulfill(json([
    { id: 'c1', seq: 11, title: 'Pick the master character pair', priority: 'high', assignee: 'raffaello', project: 'Fitness', updated_at: now - 3600, last_status_at: now - 3600 },
    { id: 'c2', seq: 12, title: 'Character consistency', priority: 'urgent', assignee: 'aika', project: null, updated_at: now - 7200, last_status_at: now - 7200 },
  ])))
  await page.route('**/api/kanban/c2', (r) => r.fulfill(json({
    id: 'c2', seq: 12, title: 'Character consistency', description: 'desc', status: 'waiting', priority: 'urgent', assignee: 'aika',
    project: null, parent_id: null, due_date: null, sort_order: 0, created_at: now - 9000, updated_at: now - 7200, labels: [], blockers: [],
  })))
  // the card modal's own sub-reads (labels, comments, blockers, ...) answer with lists
  await page.route('**/api/kanban/c2/*', (r) => r.fulfill(json([])))
  await page.route('**/api/approvals?*', (r) => r.fulfill(json([])))
  await page.route('**/api/kanban-projects/summary', (r) => r.fulfill(json([
    { project: 'AI OS dashboard', description: 'Step 1: the home page', descriptionUpdatedAt: now, cardTotal: 3, cardDone: 1, lastActivityAt: now - 600, activeAssignees: ['aika'] },
    { project: 'Finished', description: null, descriptionUpdatedAt: null, cardTotal: 2, cardDone: 2, lastActivityAt: now, activeAssignees: [] },
  ])))
  await page.route('**/api/agents', (r) => r.fulfill(json([
    { name: 'aika', displayName: 'Aika', tagline: '', description: 'Technológiai részleg: szoftver, AI', running: true },
    { name: 'april', displayName: 'April', tagline: '', description: 'Marketing-részleg: stratégia', running: false },
  ])))
  await page.route('**/api/daily-log', (r) => r.fulfill(json([
    { id: 1, content: '## 09:15 -- Context guard\nSet to 200k tokens.', created_at: now - 3600 },
  ])))
  await page.addInitScript((k) => {
    try { localStorage.setItem('marveen-dashboard-token', k); localStorage.setItem('marveen.lang', 'hu') } catch { /* ignore */ }
  }, KEY)
  await page.goto(path)
  return errors
}

test('lands on the AI OS page and renders every section from the APIs', async ({ page }) => {
  const errors = await open(page)
  await expect(page).toHaveURL(/#aiOs$/)
  const root = page.locator('#aiOsPage')
  await expect(root).toBeVisible()
  await expect(page.locator('#overviewPage')).toBeHidden()
  await expect(page.locator('.sb-link[data-page="aiOs"]')).toHaveClass(/active/)
  await expect(page.locator('#aiOsGreeting')).toContainText('Adam')
  await expect(page.locator('#aiOsStats')).toContainText('168')
  await expect(page.locator('#aiOsBrief')).toContainText('Context guard')
  // urgent sorts before high
  await expect(page.locator('#aiOsWaiting .aios-decision').first()).toContainText('Character consistency')
  await expect(page.locator('#aiOsWaitMeta')).toHaveText('2 kártya · 0 jóváhagyás')
  await expect(page.locator('#aiOsProjects')).toContainText('AI OS dashboard')
  await expect(page.locator('#aiOsProjects')).not.toContainText('Finished')
  await expect(page.locator('#aiOsTeam')).toContainText('Technológiai részleg')
  await expect(page.locator('#aiOsTeam .aios-new')).toHaveCount(3)
  await expect(page.locator('#aiOsQuota .aios-missing')).toContainText('Nincs adat')
  if (process.env.AIOS_SCREENSHOT) await page.screenshot({ path: process.env.AIOS_SCREENSHOT, fullPage: true })
  expect(errors).toEqual([])
})

test('an explicit #hash still wins over the AI OS default', async ({ page }) => {
  const errors = await open(page, '/index.html#kanban')
  await expect(page.locator('#kanbanPage')).toBeVisible()
  await expect(page.locator('#aiOsPage')).toBeHidden()
  expect(errors).toEqual([])
})

test('Megnyit on a waiting card opens the card detail modal', async ({ page }) => {
  const errors = await open(page)
  await page.locator('#aiOsWaiting [data-aios-card="c2"]').click()
  await expect(page.locator('#cardDetailTitle')).toContainText('Character consistency')
  expect(errors).toEqual([])
})
