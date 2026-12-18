// "Nem válaszol?" menu (fork-local feature): src/web/agent-unstick.ts and
// routes/agent-unstick.ts. The tmux side is injected (UnstickDeps) or, for the
// default sendEscape, node:child_process.execFile is mocked: no test runs tmux.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SANDBOX = mkdtempSync(join(tmpdir(), 'agent-unstick-'))
const AGENTS = join(SANDBOX, 'agents')

const execCalls: Array<{ file: string; args: string[] }> = []
let execFails = false
vi.mock('node:child_process', async (orig) => {
  const actual = await orig<typeof import('node:child_process')>()
  return {
    ...actual,
    execFile: vi.fn((file: string, args: string[], _opts: unknown, cb: (err: Error | null) => void) => {
      execCalls.push({ file, args })
      cb(execFails ? new Error('tmux failed') : null)
    }),
  }
})
vi.mock('../config.js', async (orig) => {
  const actual = await orig<typeof import('../config.js')>()
  return { ...actual, MAIN_AGENT_ID: 'marveen', PROJECT_ROOT: SANDBOX, STORE_DIR: join(SANDBOX, 'store') }
})
const logged: Array<{ obj: Record<string, unknown>; msg: string }> = []
vi.mock('../logger.js', () => {
  const rec = (obj: Record<string, unknown>, msg: string) => { logged.push({ obj, msg }) }
  return { logger: { info: vi.fn(rec), warn: vi.fn(rec), debug: vi.fn(), error: vi.fn(rec) } }
})

const {
  classifyUnstickPane, sanitizePaneText, resolveUnstickTarget, runUnstick, readPaneSnapshot, defaultUnstickDeps,
  UNSTICK_MAX_ESCAPES, PANE_MAX_LINES, PANE_MAX_CHARS,
} = await import('../web/agent-unstick.js')
type Deps = import('../web/agent-unstick.js').UnstickDeps
type Target = import('../web/agent-unstick.js').UnstickTarget
const { tryHandleAgentUnstick, setAgentUnstickDepsForTest, unstickActor } = await import('../web/routes/agent-unstick.js')
const { MAIN_CHANNELS_SESSION } = await import('../web/main-agent.js')
const { initDatabase } = await import('../db.js')
initDatabase(':memory:')

afterAll(() => { rmSync(SANDBOX, { recursive: true, force: true }) })

const SEP = '─'.repeat(80)
const IDLE = ['', SEP, '❯ ', SEP, '  ⏵⏵ bypass permissions on (shift+tab to cycle)'].join('\n')
const TYPING = ['', SEP, '❯ half a sentence', SEP, '  ⏵⏵ bypass permissions on (shift+tab to cycle)'].join('\n')
const BUSY = [
  '✢ Combobulating… (52s · ↓ 2.6k tokens · thinking some more)',
  '', SEP, '❯ ', SEP,
  '  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt',
].join('\n')
// The real /mcp modal that wedged the main session for ~6h (pane-state.test.ts).
const MCP_MENU = [
  '   Manage MCP servers',
  '   5 servers',
  '',
  '     claude.ai',
  '   ❯ claude.ai Canva · ✔ connected · 39 tools',
  '     claude.ai Google Calendar · ✔ connected · 8 tools',
  '',
  '   https://code.claude.com/docs/en/mcp for help',
  '   ↑/↓ to navigate · Enter to confirm · Esc to cancel',
].join('\n')
const PERMISSION = readFileSync(join(__dirname, 'fixtures', 'pane', 'permission-prompt-bash-grep.txt'), 'utf-8')
const UNKNOWN = 'some text the classifier does not know\nno footer here'

const TARGET: Target = { name: 'april', session: 'agent-april', host: null, isMain: false }

/** Fake tmux: capture walks through `panes`, staying on the last one. */
function fakeDeps(panes: Array<string | null>, opts: { liveness?: 'running' | 'stopped' | 'unreachable'; escapeFails?: boolean } = {}) {
  let i = 0
  const calls = { escapes: 0, captures: 0, sleeps: [] as number[] }
  const deps: Deps = {
    liveness: () => opts.liveness ?? 'running',
    capture: () => { calls.captures++; const p = panes[Math.min(i, panes.length - 1)]; return p },
    sendEscape: async () => {
      if (opts.escapeFails) throw new Error('send-keys failed')
      calls.escapes++
      i++
    },
    sleep: async (ms) => { calls.sleeps.push(ms) },
  }
  return { deps, calls }
}

describe('classifyUnstickPane', () => {
  it('reads the normal prompt (empty or typed) as prompt', () => {
    expect(classifyUnstickPane(IDLE)).toBe('prompt')
    expect(classifyUnstickPane(TYPING)).toBe('prompt')
  })
  it('reads a running turn as busy', () => {
    expect(classifyUnstickPane(BUSY)).toBe('busy')
  })
  it('reads the /mcp modal as menu', () => {
    expect(classifyUnstickPane(MCP_MENU)).toBe('menu')
  })
  it('reads a tool-permission prompt as permission, never as menu', () => {
    expect(classifyUnstickPane(PERMISSION)).toBe('permission')
  })
  it('null capture is unreadable, an unrecognised pane is unknown', () => {
    expect(classifyUnstickPane(null)).toBe('unreadable')
    expect(classifyUnstickPane(UNKNOWN)).toBe('unknown')
  })
})

describe('sanitizePaneText', () => {
  it('strips ANSI and control characters, keeps newlines, trims blank edges', () => {
    const raw = '\n\n\x1b[1;32mhello\x1b[0m   \r\nwor\x07ld\t!\n\n\n'
    expect(sanitizePaneText(raw)).toBe('hello\nworld\t!')
  })
  it('keeps the tail within the line cap', () => {
    const raw = Array.from({ length: PANE_MAX_LINES + 50 }, (_, i) => `line ${i}`).join('\n')
    const out = sanitizePaneText(raw).split('\n')
    expect(out).toHaveLength(PANE_MAX_LINES)
    expect(out.at(-1)).toBe(`line ${PANE_MAX_LINES + 49}`)
  })
  it('keeps the tail within the character cap', () => {
    const raw = 'x'.repeat(PANE_MAX_CHARS + 100) + 'END'
    const out = sanitizePaneText(raw)
    expect(out.length).toBe(PANE_MAX_CHARS)
    expect(out.endsWith('END')).toBe(true)
  })
  it('null is an empty string', () => {
    expect(sanitizePaneText(null)).toBe('')
  })
})

describe('resolveUnstickTarget', () => {
  const exists = (n: string) => n === 'april'
  it('maps the main agent to the channels session, local', () => {
    expect(resolveUnstickTarget('marveen', { exists })).toEqual({ name: 'marveen', session: MAIN_CHANNELS_SESSION, host: null, isMain: true })
  })
  it('maps a sub-agent to its session and remote host', () => {
    expect(resolveUnstickTarget('april', { exists, remoteHost: () => 'laptop', session: (n) => `agent-${n}` }))
      .toEqual({ name: 'april', session: 'agent-april', host: 'laptop', isMain: false })
  })
  it('refuses unknown agents and names that are not plain ids', () => {
    expect(resolveUnstickTarget('nobody', { exists })).toBeNull()
    for (const bad of ['../april', 'a/b', '', '.hidden', 'a..b', 'x'.repeat(65), 'april;rm']) {
      expect(resolveUnstickTarget(bad, { exists: () => true })).toBeNull()
    }
  })
})

describe('runUnstick', () => {
  it('menu -> one Escape -> prompt: recovered, stops after the first press', async () => {
    const { deps, calls } = fakeDeps([MCP_MENU, IDLE])
    const r = await runUnstick(TARGET, deps)
    expect(r).toMatchObject({ recovered: true, escapesSent: 1, before: 'menu', after: 'prompt' })
    expect(r.refused).toBeUndefined()
    expect(calls.escapes).toBe(1)
    expect(calls.sleeps).toEqual([800])
  })
  it('still in the menu: at most UNSTICK_MAX_ESCAPES presses, then reports not recovered', async () => {
    const { deps, calls } = fakeDeps([MCP_MENU])
    const r = await runUnstick(TARGET, deps)
    expect(calls.escapes).toBe(UNSTICK_MAX_ESCAPES)
    expect(r).toMatchObject({ recovered: false, escapesSent: 2, before: 'menu', after: 'menu' })
  })
  it('unknown -> unknown -> prompt takes two presses', async () => {
    const { deps } = fakeDeps([UNKNOWN, UNKNOWN, IDLE])
    expect(await runUnstick(TARGET, deps)).toMatchObject({ recovered: true, escapesSent: 2, after: 'prompt' })
  })
  it('already at the prompt: sends nothing (a double Escape there opens the rewind picker)', async () => {
    const { deps, calls } = fakeDeps([TYPING])
    const r = await runUnstick(TARGET, deps)
    expect(calls.escapes).toBe(0)
    expect(r).toMatchObject({ recovered: true, escapesSent: 0, refused: 'already-at-prompt', before: 'prompt' })
  })
  it('never presses Escape on a busy turn or a permission prompt', async () => {
    for (const pane of [BUSY, PERMISSION, null]) {
      const { deps, calls } = fakeDeps([pane])
      const r = await runUnstick(TARGET, deps)
      expect(calls.escapes).toBe(0)
      expect(r.refused).toBe('not-safe')
      expect(r.recovered).toBe(false)
    }
  })
  it('stops when the first Escape lands on a dialog where Escape is not neutral', async () => {
    const { deps, calls } = fakeDeps([MCP_MENU, PERMISSION])
    const r = await runUnstick(TARGET, deps)
    expect(calls.escapes).toBe(1)
    expect(r).toMatchObject({ recovered: false, after: 'permission' })
  })
  it('a send failure propagates', async () => {
    const { deps } = fakeDeps([MCP_MENU], { escapeFails: true })
    await expect(runUnstick(TARGET, deps)).rejects.toThrow('send-keys failed')
  })
  it('readPaneSnapshot classifies and sanitizes one capture', () => {
    const { deps } = fakeDeps(['\x1b[31m' + MCP_MENU + '\x1b[0m\n\n'])
    const s = readPaneSnapshot(TARGET, deps)
    expect(s.state).toBe('menu')
    expect(s.text).toContain('Manage MCP servers')
    expect(s.text).not.toContain('\x1b')
  })
})

describe('defaultUnstickDeps.sendEscape (mocked execFile)', () => {
  beforeEach(() => { execCalls.length = 0; execFails = false })
  it('sends exactly one Escape to the exact session target', async () => {
    await defaultUnstickDeps.sendEscape(TARGET)
    expect(execCalls).toHaveLength(1)
    const { args } = execCalls[0]
    expect(args.slice(-3)).toEqual(['-t', '=agent-april:', 'Escape'])
    expect(args).toContain('send-keys')
  })
  it('rejects when tmux fails', async () => {
    execFails = true
    await expect(defaultUnstickDeps.sendEscape(TARGET)).rejects.toThrow('tmux failed')
  })
})

describe('routes: GET /api/agents/:name/pane, POST /api/agents/:name/unstick', () => {
  type Ctx = Parameters<typeof tryHandleAgentUnstick>[0]
  async function call(path: string, method: string, auth: Record<string, unknown> | undefined = { kind: 'session', user: 'adam' }) {
    const out: { status: number; body: Record<string, unknown> | null; handled: boolean } = { status: 0, body: null, handled: false }
    const res = {
      writeHead(status: number) { out.status = status; return res },
      setHeader() { return res },
      end(chunk?: string | Buffer) { if (chunk) out.body = JSON.parse(chunk.toString()) as Record<string, unknown> },
    }
    const url = new URL(`http://localhost:3420${path}`)
    const ctx = { req: { headers: {} }, res, path: url.pathname, method, url, auth } as unknown as Ctx
    out.handled = await tryHandleAgentUnstick(ctx)
    return out
  }

  beforeEach(() => {
    logged.length = 0
    rmSync(AGENTS, { recursive: true, force: true })
    mkdirSync(join(AGENTS, 'april'), { recursive: true })
    writeFileSync(join(AGENTS, 'april', 'agent-config.json'), '{}')
    setAgentUnstickDepsForTest(null)
  })

  it('ignores other paths and methods', async () => {
    expect((await call('/api/agents/april/panes', 'GET')).handled).toBe(false)
    expect((await call('/api/agents/april/pane', 'POST')).handled).toBe(false)
    expect((await call('/api/agents/april/unstick', 'GET')).handled).toBe(false)
  })

  it('refuses a token caller without an owner session (403), before any tmux', async () => {
    const { deps, calls } = fakeDeps([MCP_MENU])
    setAgentUnstickDepsForTest(deps)
    for (const [p, m] of [['/api/agents/april/pane', 'GET'], ['/api/agents/april/unstick', 'POST']] as const) {
      const r = await call(p, m, { kind: 'token' })
      expect(r.status).toBe(403)
    }
    expect(calls.captures + calls.escapes).toBe(0)
  })

  it('404 for an unknown agent or a bad name', async () => {
    setAgentUnstickDepsForTest(fakeDeps([IDLE]).deps)
    expect((await call('/api/agents/nobody/pane', 'GET')).status).toBe(404)
    expect((await call('/api/agents/%2E%2E%2Fx/unstick', 'POST')).status).toBe(404)
    expect((await call('/api/agents/%E0%A4%A/pane', 'GET')).status).toBe(404)
  })

  it('pane: state + sanitized text, and the text is never logged', async () => {
    setAgentUnstickDepsForTest(fakeDeps([MCP_MENU]).deps)
    const r = await call('/api/agents/april/pane', 'GET')
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ running: true, state: 'menu' })
    expect(String(r.body!.text)).toContain('Manage MCP servers')
    expect(JSON.stringify(logged)).not.toContain('Manage MCP servers')
    expect(logged.at(-1)!.obj).toMatchObject({ agent: 'april', actor: 'adam', state: 'menu' })
  })

  it('pane of the main agent works without an agents/ dir', async () => {
    setAgentUnstickDepsForTest(fakeDeps([IDLE]).deps)
    const r = await call('/api/agents/marveen/pane', 'GET')
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ running: true, state: 'prompt' })
  })

  it('stopped agent: pane answers running:false, unstick 409; unreachable host 503', async () => {
    setAgentUnstickDepsForTest(fakeDeps([IDLE], { liveness: 'stopped' }).deps)
    expect((await call('/api/agents/april/pane', 'GET')).body).toMatchObject({ running: false })
    const u = await call('/api/agents/april/unstick', 'POST')
    expect(u.status).toBe(409)
    expect(u.body).toMatchObject({ code: 'not-running' })
    setAgentUnstickDepsForTest(fakeDeps([IDLE], { liveness: 'unreachable' }).deps)
    const h = await call('/api/agents/april/unstick', 'POST')
    expect(h.status).toBe(503)
    expect(h.body).toMatchObject({ code: 'host-unreachable' })
  })

  it('unstick: Escape until the prompt is back, audit-logged with the actor', async () => {
    const { deps, calls } = fakeDeps([MCP_MENU, IDLE])
    setAgentUnstickDepsForTest(deps)
    const r = await call('/api/agents/april/unstick', 'POST')
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, recovered: true, escapesSent: 1, before: 'menu', after: 'prompt' })
    expect(calls.escapes).toBe(1)
    expect(logged.at(-1)).toMatchObject({ msg: 'agent-unstick: unstick requested', obj: { agent: 'april', actor: 'adam', escapesSent: 1 } })
  })

  it('unstick: a second request while one runs is a 409 in-progress, and sends nothing', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const { deps, calls } = fakeDeps([MCP_MENU, IDLE])
    setAgentUnstickDepsForTest({ ...deps, sleep: () => gate })
    const first = call('/api/agents/april/unstick', 'POST')
    await vi.waitFor(() => expect(calls.escapes).toBe(1))
    const second = await call('/api/agents/april/unstick', 'POST')
    expect(second.status).toBe(409)
    expect(second.body).toMatchObject({ code: 'in-progress' })
    release()
    expect((await first).body).toMatchObject({ recovered: true, escapesSent: 1 })
    expect(calls.escapes).toBe(1)
    // released: the next one runs
    setAgentUnstickDepsForTest(fakeDeps([IDLE]).deps)
    expect((await call('/api/agents/april/unstick', 'POST')).status).toBe(200)
  })

  it('unstick: a send failure is a 500 with a code', async () => {
    setAgentUnstickDepsForTest(fakeDeps([MCP_MENU], { escapeFails: true }).deps)
    const r = await call('/api/agents/april/unstick', 'POST')
    expect(r.status).toBe(500)
    expect(r.body).toMatchObject({ code: 'send-failed' })
  })

  it('unstickActor names the login, the device, or the principal kind', () => {
    expect(unstickActor({ kind: 'session', user: 'adam' })).toBe('adam')
    expect(unstickActor({ kind: 'device', device: 'Bridge' })).toBe('device:Bridge')
    expect(unstickActor({ kind: 'token' })).toBe('token')
    expect(unstickActor(undefined)).toBe('none')
  })
})
