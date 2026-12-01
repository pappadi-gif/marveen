// AI OS home page (fork-local feature): the asset route, the wiring into the
// upstream files, and the pure helpers of web/ai-os/ai-os.js.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { tryHandleAiOs, aiOsAssetFile } from '../web/routes/ai-os.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO = join(__dirname, '..', '..')
const WEB = join(REPO, 'web')

function mockCtx(path: string, method = 'GET') {
  let status = 0
  const res: any = {
    writeHead(code: number) { status = code; return res },
    setHeader() { return res },
    end() { return res },
  }
  const req: any = { headers: {}, method }
  return { ctx: { req, res, path, method, url: new URL(`http://x${path}`) } as any, status: () => status }
}

describe('ai-os asset route', () => {
  let webDir: string
  beforeAll(() => {
    webDir = mkdtempSync(join(tmpdir(), 'ai-os-route-'))
    mkdirSync(join(webDir, 'ai-os'))
    writeFileSync(join(webDir, 'ai-os', 'ai-os.js'), '/* js */')
    writeFileSync(join(webDir, 'ai-os', 'ai-os.css'), '/* css */')
    writeFileSync(join(webDir, 'ai-os', 'other.txt'), 'not on the allowlist')
    writeFileSync(join(webDir, 'secret.txt'), 'outside the asset dir')
  })
  afterAll(() => rmSync(webDir, { recursive: true, force: true }))

  async function get(path: string, method = 'GET'): Promise<{ handled: boolean; status: number }> {
    const { ctx, status } = mockCtx(path, method)
    const handled = await tryHandleAiOs(ctx, webDir)
    return { handled, status: status() }
  }

  it('serves the two allowlisted assets', async () => {
    expect(await get('/ai-os/ai-os.js')).toEqual({ handled: true, status: 200 })
    expect(await get('/ai-os/ai-os.css')).toEqual({ handled: true, status: 200 })
  })

  it('404s anything else under /ai-os/, including a real file not on the allowlist and traversal', async () => {
    expect(await get('/ai-os/other.txt')).toEqual({ handled: true, status: 404 })
    expect(await get('/ai-os/../secret.txt')).toEqual({ handled: true, status: 404 })
    expect(await get('/ai-os/')).toEqual({ handled: true, status: 404 })
    expect(aiOsAssetFile('/ai-os/constructor')).toBeNull()
    expect(aiOsAssetFile('/ai-os/__proto__')).toBeNull()
  })

  it('refuses a write method', async () => {
    expect(await get('/ai-os/ai-os.js', 'POST')).toEqual({ handled: true, status: 404 })
  })

  it('leaves every other path to the next handler', async () => {
    expect((await get('/app.js')).handled).toBe(false)
    expect((await get('/api/overview')).handled).toBe(false)
  })

  it('the shipped asset files exist where the route looks', () => {
    expect(readFileSync(join(WEB, 'ai-os', 'ai-os.js'), 'utf8')).toContain('loadAiOsPage')
    expect(readFileSync(join(WEB, 'ai-os', 'ai-os.css'), 'utf8')).toContain('.aios')
  })
})

describe('ai-os wiring into the upstream dashboard files', () => {
  const html = readFileSync(join(WEB, 'index.html'), 'utf8')
  const app = readFileSync(join(WEB, 'app.js'), 'utf8')
  const server = readFileSync(join(REPO, 'src', 'web.ts'), 'utf8')

  it('index.html has the sidebar link, the page container and both asset tags (script before app.js)', () => {
    expect(html).toContain('data-page="aiOs"')
    expect(html).toMatch(/<div class="page" id="aiOsPage" hidden>/)
    expect(html).toContain('<link rel="stylesheet" href="/ai-os/ai-os.css">')
    const js = html.indexOf('<script src="/ai-os/ai-os.js"></script>')
    const appJs = html.indexOf('<script src="/app.js"></script>')
    expect(js).toBeGreaterThan(-1)
    expect(appJs).toBeGreaterThan(js)
  })

  it('switchPage() loads the page', () => {
    expect(app).toContain("if (pageId === 'aiOs' && typeof loadAiOsPage === 'function') loadAiOsPage()")
  })

  it('the route is registered before the static fallback', () => {
    const ai = server.indexOf('tryHandleAiOs(routeCtx, WEB_DIR)')
    const st = server.indexOf('tryHandleStatic(routeCtx, WEB_DIR)')
    expect(ai).toBeGreaterThan(-1)
    expect(st).toBeGreaterThan(ai)
  })
})

// Evaluate the browser file in a bare context and read its test seam.
function loadAiOs(hash = '', search = '') {
  const replaced: string[] = []
  const window: any = { _i18n: { hu: { 'nav.overview': 'Áttekintés' }, en: {} } }
  const ctx: any = {
    window,
    location: { hash, search, pathname: '/' },
    history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => { replaced.push(url) } },
    URLSearchParams,
    Intl,
    Date,
    Math,
    console,
  }
  vm.createContext(ctx)
  vm.runInContext(readFileSync(join(WEB, 'ai-os', 'ai-os.js'), 'utf8'), ctx)
  return { api: window.__aiOs, window, replaced }
}

describe('ai-os.js', () => {
  it('merges its keys into the dashboard dictionaries without dropping existing ones, same key set in hu and en', () => {
    const { window } = loadAiOs()
    expect(window._i18n.hu['nav.overview']).toBe('Áttekintés')
    expect(window._i18n.hu['aiOs.waiting.title']).toBe('Rád vár')
    const { hu, en } = window.__aiOs.aiOsI18n
    expect(Object.keys(hu).sort()).toEqual(Object.keys(en).sort())
    expect(typeof window.loadAiOsPage).toBe('function')
  })

  it('makes AI OS the landing page only when no target is given', () => {
    expect(loadAiOs('', '').replaced).toEqual(['/#aiOs'])
    expect(loadAiOs('', '?token=abc').replaced).toEqual(['/?token=abc#aiOs'])
    expect(loadAiOs('#kanban', '').replaced).toEqual([])
    expect(loadAiOs('', '?page=notes').replaced).toEqual([])
  })

  const { api } = loadAiOs('#x')

  it('departmentLabel: tagline, else the description lead phrase', () => {
    expect(api.departmentLabel({ tagline: 'Tech', description: 'x: y' })).toBe('Tech')
    expect(api.departmentLabel({ tagline: '', description: 'Marketing-részleg: stratégia, márka' })).toBe('Marketing-részleg')
    expect(api.departmentLabel({ description: '' })).toBe('')
    expect(api.departmentLabel({ description: 'a'.repeat(80) }).length).toBe(48)
  })

  it('parseLogEntry: splits the "## HH:MM -- Topic" heading from the body', () => {
    expect(api.parseLogEntry('## 09:15 -- Context guard\nSet to 200k.\nDone.')).toEqual({
      time: '09:15', topic: 'Context guard', body: 'Set to 200k. Done.',
    })
    expect(api.parseLogEntry('Plain line only')).toEqual({ time: '', topic: 'Plain line only', body: '' })
    expect(api.parseLogEntry('')).toEqual({ time: '', topic: '', body: '' })
  })

  it('sortWaiting: priority first, then the most recent status change', () => {
    const out = api.sortWaiting([
      { id: 'a', priority: 'normal', last_status_at: 300 },
      { id: 'b', priority: 'urgent', last_status_at: 100 },
      { id: 'c', priority: 'normal', last_status_at: 400 },
      { id: 'd', priority: 'high', updated_at: 50 },
    ])
    expect(out.map((c: { id: string }) => c.id)).toEqual(['b', 'd', 'c', 'a'])
  })

  it('classifyProjects: open projects only, state by recency, newest first', () => {
    const now = 2_000_000_000
    const out = api.classifyProjects([
      { project: 'done', cardTotal: 3, cardDone: 3, lastActivityAt: now },
      { project: 'old', cardTotal: 3, cardDone: 1, lastActivityAt: now - 30 * 86400 },
      { project: 'week', cardTotal: 3, cardDone: 1, lastActivityAt: now - 3 * 86400 },
      { project: 'today', cardTotal: 3, cardDone: 1, lastActivityAt: now - 600 },
      { project: 'never', cardTotal: 1, cardDone: 0, lastActivityAt: null },
    ], now)
    expect(out.map((p: { project: string; state: string }) => [p.project, p.state])).toEqual([
      ['today', 'active'], ['week', 'running'], ['old', 'paused'], ['never', 'paused'],
    ])
    expect(api.classifyProjects(null, now)).toEqual([])
  })
})
