// Agent areas (fork-local feature): the "what is this agent the agent of" list
// (April: stratégia, márka, SEO, ...). Stored as `areas` in agent-config.json,
// seeded from the description's after-colon list until the owner edits it,
// edited through PUT /api/agents/:name/areas, shown as chips by
// web/ai-os/agent-areas.js on the AI OS cards and the agent detail page.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import vm from 'node:vm'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO = join(__dirname, '..', '..')
const SANDBOX = mkdtempSync(join(tmpdir(), 'agent-areas-'))
const AGENTS = join(SANDBOX, 'agents')

vi.mock('../config.js', async (orig) => {
  const actual = await orig<typeof import('../config.js')>()
  return { ...actual, MAIN_AGENT_ID: 'marveen', PROJECT_ROOT: SANDBOX, STORE_DIR: join(SANDBOX, 'store') }
})
vi.mock('../logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
}))

const { readAgentAreas, writeAgentAreas, seedAreasFromDescription, cleanAreas, parseAreasBody, AGENT_AREAS_MAX, AGENT_AREA_MAX_LEN } =
  await import('../web/agent-areas.js')
const { tryHandleAgents } = await import('../web/routes/agents.js')
const { initDatabase } = await import('../db.js')
// refuseOwner counts the dashboard users (the setup hint): an in-memory db.
initDatabase(':memory:')
type Ctx = Parameters<typeof tryHandleAgents>[0]

async function call(path: string, method: string, body?: unknown, auth: Record<string, unknown> = { kind: 'session' }, raw?: string) {
  const out: { status: number; body: Record<string, unknown> | null } = { status: 0, body: null }
  const res = {
    writeHead(status: number) { out.status = status; return res },
    setHeader() { return res },
    end(chunk?: string | Buffer) { if (chunk) out.body = JSON.parse(chunk.toString()) as Record<string, unknown> },
  }
  const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body))
  const req = payload === undefined
    ? { headers: {} }
    : Object.assign(Readable.from([Buffer.from(payload)]), { headers: {} })
  const url = new URL(`http://localhost:3420${path}`)
  const ctx = { req, res, path: url.pathname, method, url, auth } as unknown as Ctx
  expect(await tryHandleAgents(ctx, join(SANDBOX, 'web'))).toBe(true)
  return out
}

const cfgPath = (name: string) => join(AGENTS, name, 'agent-config.json')
const readCfg = (name: string) => JSON.parse(readFileSync(cfgPath(name), 'utf-8')) as Record<string, unknown>
const APRIL_DESC = 'Marketing-részleg: stratégia, márka, SEO, közösségi média, hirdetés, email, PR, értékesítés, elemzés'

beforeEach(() => {
  rmSync(AGENTS, { recursive: true, force: true })
  mkdirSync(join(AGENTS, 'april'), { recursive: true })
  mkdirSync(join(AGENTS, 'juli'), { recursive: true })
  writeFileSync(cfgPath('april'), JSON.stringify({ displayName: 'April', model: 'x' }))
  writeFileSync(join(AGENTS, 'april', 'CLAUDE.md'), `# April\n\n${APRIL_DESC}\n`)
  writeFileSync(cfgPath('juli'), JSON.stringify({ displayName: 'Juli', areas: ['  JIRA ', 'jira', 'Support'] }))
})
afterAll(() => rmSync(SANDBOX, { recursive: true, force: true }))

describe('seedAreasFromDescription', () => {
  it('takes the comma list after the first colon', () => {
    expect(seedAreasFromDescription(APRIL_DESC)).toEqual(
      ['stratégia', 'márka', 'SEO', 'közösségi média', 'hirdetés', 'email', 'PR', 'értékesítés', 'elemzés'])
    expect(seedAreasFromDescription('Technológiai részleg: szoftver, AI, integrációk.')).toEqual(['szoftver', 'AI', 'integrációk'])
  })

  it('seeds nothing without a colon, or from a sentence rather than a list', () => {
    expect(seedAreasFromDescription('Just a sentence, no list')).toEqual([])
    expect(seedAreasFromDescription('')).toEqual([])
    expect(seedAreasFromDescription('Rocksteady, asszisztens: figyeli az árakat (részvény, ETF), és csomagot ad. A döntést más hozza.')).toEqual([])
    expect(seedAreasFromDescription('X: ' + 'a'.repeat(50) + ', b')).toEqual([])
  })

  it('drops the half word of a description cut at 200 characters', () => {
    const full = Array.from({ length: 80 }, (_, i) => `item${i}`)
    const desc = ('Részleg: ' + full.join(', ')).slice(0, 200) // the 200-char cap ends inside an item
    expect(desc.endsWith(',') || desc.endsWith(' ')).toBe(false)
    const out = seedAreasFromDescription(desc)
    expect(out.length).toBeGreaterThan(5)
    expect(out.every((a) => full.includes(a))).toBe(true)
    const shown = desc.slice(desc.indexOf(':') + 1).split(',').length
    expect(out).toHaveLength(shown - 1)
  })
})

describe('cleanAreas', () => {
  it('trims, collapses whitespace, dedupes case-insensitively, drops non-strings and empties', () => {
    expect(cleanAreas(['  a  b ', 'A B', '', '   ', 3, null, 'SEO', 'seo'])).toEqual(['a b', 'SEO'])
  })
  it('caps each item and the count', () => {
    expect(cleanAreas(['x'.repeat(200)])[0]).toHaveLength(AGENT_AREA_MAX_LEN)
    expect(cleanAreas(Array.from({ length: 100 }, (_, i) => `a${i}`))).toHaveLength(AGENT_AREAS_MAX)
  })
})

describe('readAgentAreas / writeAgentAreas', () => {
  it('seeds from the description while the key is absent, without writing', () => {
    expect(readAgentAreas('april', APRIL_DESC)).toContain('SEO')
    expect('areas' in readCfg('april')).toBe(false)
  })

  it('a stored array wins over the seed and is read cleaned', () => {
    expect(readAgentAreas('juli', APRIL_DESC)).toEqual(['JIRA', 'Support'])
  })

  it('writes the cleaned list, keeps the other keys, and an empty list is an explicit "none"', () => {
    expect(writeAgentAreas('april', ['SEO', ' PR ', 'seo'])).toEqual(['SEO', 'PR'])
    expect(readCfg('april')).toMatchObject({ displayName: 'April', model: 'x', areas: ['SEO', 'PR'] })
    expect(writeAgentAreas('april', [])).toEqual([])
    expect(readCfg('april').areas).toEqual([])
    expect(readAgentAreas('april', APRIL_DESC)).toEqual([])
  })

  it('refuses to overwrite a config that is not valid JSON', () => {
    writeFileSync(cfgPath('april'), '{ broken')
    expect(() => writeAgentAreas('april', ['x'])).toThrow(/not valid JSON/)
    expect(readFileSync(cfgPath('april'), 'utf-8')).toBe('{ broken')
  })
})

describe('parseAreasBody', () => {
  it('accepts {areas: string[]} and rejects everything else', () => {
    expect(parseAreasBody({ areas: ['a'] })).toEqual({ areas: ['a'] })
    expect(parseAreasBody({ areas: [] })).toEqual({ areas: [] })
    for (const bad of [null, [], 'x', {}, { areas: 'a' }, { areas: [1] }, { areas: ['a', null] },
      { areas: ['x'.repeat(AGENT_AREA_MAX_LEN + 1)] }, { areas: Array.from({ length: AGENT_AREAS_MAX + 1 }, (_, i) => `a${i}`) }]) {
      expect('error' in parseAreasBody(bad)).toBe(true)
    }
  })
})

describe('PUT /api/agents/:name/areas', () => {
  it('writes and returns the cleaned list', async () => {
    const r = await call('/api/agents/april/areas', 'PUT', { areas: ['SEO', 'Brand', 'seo'] })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, areas: ['SEO', 'Brand'] })
    expect(readCfg('april').areas).toEqual(['SEO', 'Brand'])
  })

  it('400 on a bad body, nothing written', async () => {
    expect((await call('/api/agents/april/areas', 'PUT', { areas: 'SEO' })).status).toBe(400)
    expect((await call('/api/agents/april/areas', 'PUT', { areas: [1, 2] })).status).toBe(400)
    expect((await call('/api/agents/april/areas', 'PUT', undefined, { kind: 'session' }, '{ not json')).status).toBe(400)
    expect('areas' in readCfg('april')).toBe(false)
  })

  it('404 on an unknown agent, the main agent, or a traversal name', async () => {
    expect((await call('/api/agents/nobody/areas', 'PUT', { areas: [] })).status).toBe(404)
    expect((await call('/api/agents/marveen/areas', 'PUT', { areas: [] })).status).toBe(404)
    expect((await call('/api/agents/..%2F..%2Fetc/areas', 'PUT', { areas: [] })).status).toBe(404)
  })

  it('needs the owner: a sub-agent token is refused and nothing is written', async () => {
    const r = await call('/api/agents/april/areas', 'PUT', { areas: ['x'] }, { kind: 'token', tokenAgent: 'juli' })
    expect(r.status).toBe(403)
    expect('areas' in readCfg('april')).toBe(false)
  })
})

describe('agents.ts carries areas in the summary', () => {
  it('the summary builder sets areas from the same description it reports', () => {
    const src = readFileSync(join(REPO, 'src', 'web', 'routes', 'agents.ts'), 'utf-8')
    expect(src).toContain('areas: readAgentAreas(name, description),')
    expect(src).toMatch(/areas: string\[\]/)
  })
})

describe('web wiring', () => {
  it('index.html loads the widget after ai-os.js and before app.js; the route serves it', async () => {
    const html = readFileSync(join(REPO, 'web', 'index.html'), 'utf-8')
    const w = html.indexOf('<script src="/ai-os/agent-areas.js"></script>')
    expect(w).toBeGreaterThan(html.indexOf('<script src="/ai-os/ai-os.js"></script>'))
    expect(html.indexOf('<script src="/app.js"></script>')).toBeGreaterThan(w)
    const { aiOsAssetFile } = await import('../web/routes/ai-os.js')
    expect(aiOsAssetFile('/ai-os/agent-areas.js')).toBe('agent-areas.js')
  })

  it('the detail page mounts the chips for a sub-agent and clears them for the main agent', () => {
    const app = readFileSync(join(REPO, 'web', 'app.js'), 'utf-8')
    expect(app).toContain("window.AgentAreas.mountAfter(document.getElementById('agentDetailDesc'), currentAgent.name, currentAgent.areas)")
    expect(app).toContain("window.AgentAreas.mountAfter(document.getElementById('agentDetailDesc'), null)")
  })

  function loadWidget() {
    const listeners: string[] = []
    const window: Record<string, unknown> = { _i18n: { hu: { x: 'y' }, en: {} } }
    const ctx = { window, document: { addEventListener: (t: string) => listeners.push(t) }, console, setTimeout, JSON, Number }
    vm.createContext(ctx)
    vm.runInContext(readFileSync(join(REPO, 'web', 'ai-os', 'agent-areas.js'), 'utf-8'), ctx)
    return { window: window as any, listeners }
  }

  it('the widget merges its i18n (same keys in hu and en) and renders escaped chips with × and +', () => {
    const { window, listeners } = loadWidget()
    expect(window._i18n.hu.x).toBe('y')
    expect(Object.keys(window.AgentAreas.i18n.hu).sort()).toEqual(Object.keys(window.AgentAreas.i18n.en).sort())
    expect(listeners).toEqual(expect.arrayContaining(['click', 'keydown']))
    const html: string = window.AgentAreas.render('april', ['SEO', '<b>x</b>'])
    expect(html).toContain('data-aa-agent="april"')
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html).not.toContain('<b>x</b>')
    expect((html.match(/data-aa-remove=/g) || []).length).toBe(2)
    expect(html).toContain('data-aa-add="1"')
    expect(window.AgentAreas.render('april', [], { compact: true })).not.toContain('aa-empty')
    expect(window.AgentAreas.render('april', [])).toContain('aa-empty')
  })
})
