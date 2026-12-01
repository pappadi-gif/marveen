// Second brain, stage 1 (fork-local feature): the search panel on the AI OS
// page. Static web/ with the API stubbed, as aios-home.spec.ts does: a search
// renders grouped results with the "approximate" notice, Megnyit shows the full
// text, Kapcsolódó lists the related items, and nothing is rendered as HTML.
import { test, expect, type Page } from '@playwright/test'

const KEY = 'a'.repeat(64)
const now = Math.floor(Date.now() / 1000)

async function open(page: Page) {
  const errors: string[] = []
  const searches: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route('**/api/**', (r) => r.fulfill(json({})))
  await page.route('**/api/auth/status', (r) => r.fulfill(json({ authenticated: true, method: 'token', login_available: false })))
  await page.route('**/api/onboarding/status', (r) => r.fulfill(json({ needsOnboarding: false })))
  await page.route('**/api/marveen', (r) => r.fulfill(json({ name: 'Szecska', brandName: 'Marveen', agentId: 'dojo', ownerName: 'Adam' })))
  await page.route('**/api/overview', (r) => r.fulfill(json({ agents: { total: 1, running: 1 }, memories: { count: 1 }, quota: { status: 'missing', reason: 'no-source' } })))
  for (const p of ['**/api/kanban?*', '**/api/approvals?*', '**/api/kanban-projects/summary', '**/api/agents', '**/api/daily-log']) {
    await page.route(p, (r) => r.fulfill(json([])))
  }
  await page.route('**/api/sb/status', (r) => r.fulfill(json({ last_sync_at: now, embed_model: 'nomic-embed-text', by_type: { memory: { total: 2, embedded: 2 }, doc: { total: 3, embedded: 3 } } })))
  await page.route('**/api/sb/search?*', (r) => {
    searches.push(r.request().url())
    return r.fulfill(json({
      query: 'licenc', relaxed: true, vector_available: true,
      results: [
        { id: 3, source_type: 'doc', source_id: 'donatello/docs/k.md#1', agent_id: 'donatello', title: 'Kutatás · Licencek', snippet: 'CC0 csomag', ts: now - 3600, link: 'doc:donatello/docs/k.md', match_kind: 'vector', score: 0.01, similarity: 0.71 },
        { id: 1, source_type: 'memory', source_id: '42', agent_id: 'aika', title: '<img src=x onerror=alert(1)> licenc', snippet: 'A karakter licenc CC0.', ts: now - 86400, link: 'memories', match_kind: 'lexical+vector', score: 0.03, similarity: 0.8 },
      ],
    }))
  })
  await page.route('**/api/sb/item?*', (r) => r.fulfill(json({ id: 1, source_type: 'memory', source_id: '42', agent_id: 'aika', title: 't', body: 'Teljes szöveg: a karakter licenc CC0, kereskedelmi használat rendben.', ts: now, link: 'memories', embedded: true })))
  await page.route('**/api/sb/related?*', (r) => r.fulfill(json({ embedded: true, related: [
    { id: 7, source_type: 'daily_log', source_id: '9', agent_id: 'dojo', title: '2026-11-30 · Karakter v4 kész', snippet: 'kontaktlap', ts: now, link: 'naplo', similarity: 0.88 },
  ] })))
  await page.addInitScript((k) => {
    try { localStorage.setItem('marveen-dashboard-token', k); localStorage.setItem('marveen.lang', 'hu') } catch { /* ignore */ }
  }, KEY)
  await page.goto('/index.html')
  return { errors, searches }
}

test('searches everything, groups by type, opens the full text and the related items', async ({ page }) => {
  const { errors, searches } = await open(page)
  const panel = page.locator('#aiOsSearch')
  await expect(panel.locator('#sbTitle')).toHaveText('Keresés mindenben')
  await expect(panel.locator('#sbIndexMeta')).toContainText('5 tétel')

  await panel.locator('#sbQ').fill('licenc')
  await panel.locator('#sbType').selectOption('all')
  await panel.locator('#sbWhen').selectOption('week')
  await panel.locator('#sbQ').press('Enter')

  await expect(panel.locator('.sb-group')).toHaveCount(2)
  // fixed type order: memory before doc, whatever the rank order
  await expect(panel.locator('.sb-group-head').first()).toContainText('Emlék')
  await expect(panel.locator('#sbNotice')).toContainText('közelítő találatok')
  // the title is text, never markup
  await expect(panel.locator('.sb-item-title').first()).toHaveText('<img src=x onerror=alert(1)> licenc')
  await expect(panel.locator('img')).toHaveCount(0)
  expect(new URL(searches[0]).searchParams.get('date')).toBe('ezen a heten')

  const first = panel.locator('.sb-group').first().locator('.sb-item').first()
  await first.locator('[data-sb-open]').click()
  await expect(first.locator(':scope > .sb-detail .sb-body')).toContainText('kereskedelmi használat rendben')
  await expect(first.locator(':scope > .sb-detail [data-sb-goto]')).toBeVisible()

  await first.locator('[data-sb-related]').click()
  await expect(first.locator(':scope > .sb-related')).toContainText('Karakter v4 kész')

  if (process.env.SB_SCREENSHOT) await panel.screenshot({ path: process.env.SB_SCREENSHOT })
  await first.locator(':scope > .sb-detail [data-sb-goto]').click()
  await expect(page).toHaveURL(/#memories$/)
  expect(errors).toEqual([])
})
