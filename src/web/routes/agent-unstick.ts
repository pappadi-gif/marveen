import { logger } from '../../logger.js'
import { json } from '../http-helpers.js'
import {
  defaultUnstickDeps,
  readPaneSnapshot,
  resolveUnstickTarget,
  runUnstick,
  type UnstickDeps,
  type UnstickTarget,
} from '../agent-unstick.js'
import type { RouteContext } from './types.js'
import { mayActAsOwner, refuseOwner } from './auth.js'

// "Nem válaszol?" menu (fork-local feature, see ../agent-unstick.ts):
//   GET  /api/agents/:name/pane    -> { state, text, running }   read-only look at the pane
//   POST /api/agents/:name/unstick -> { recovered, escapesSent, before, after, refused?, text }
// The restart step of the menu calls the existing POST /api/agents/:name/restart.
//
// Both are owner-gated like the dashboard terminal (agent-terminal.ts): the pane
// can show anything the agent is working on, and the unstick types into it. The
// shared fleet token every sub-agent can read is not enough.

/** Who did it, for the audit line: the dashboard login, else the principal kind. Never a credential. */
export function unstickActor(auth: RouteContext['auth']): string {
  if (!auth) return 'none'
  if (auth.user) return auth.user
  if (auth.kind === 'device' && auth.device) return `device:${auth.device}`
  return auth.kind
}

const PANE_RX = /^\/api\/agents\/([^/]+)\/pane$/
const UNSTICK_RX = /^\/api\/agents\/([^/]+)\/unstick$/

let deps: UnstickDeps = defaultUnstickDeps
// One unstick per session at a time: two quick clicks (or two open tabs) must
// not add up to four Escapes.
const inFlight = new Set<string>()
/** Test hook: swap the tmux side. */
export function setAgentUnstickDepsForTest(next: UnstickDeps | null): void {
  deps = next ?? defaultUnstickDeps
}

export async function tryHandleAgentUnstick(ctx: RouteContext): Promise<boolean> {
  const { res, path, method } = ctx
  const paneMatch = method === 'GET' ? path.match(PANE_RX) : null
  const unstickMatch = method === 'POST' ? path.match(UNSTICK_RX) : null
  const m = paneMatch ?? unstickMatch
  if (!m) return false
  const action = paneMatch ? 'pane' : 'unstick'

  if (!mayActAsOwner(ctx.auth, ctx.req)) {
    logger.warn({ action, auth: ctx.auth?.kind ?? 'none' }, 'agent-unstick: refused (no owner session)')
    refuseOwner(res, action === 'pane'
      ? 'Viewing an agent\'s screen needs the dashboard login (an owner session).'
      : 'Freeing a stuck agent needs the dashboard login (an owner session).')
    return true
  }

  let name: string
  try { name = decodeURIComponent(m[1]) } catch { json(res, { error: 'Agent not found' }, 404); return true }
  const target: UnstickTarget | null = resolveUnstickTarget(name)
  if (!target) { json(res, { error: 'Agent not found' }, 404); return true }

  const actor = unstickActor(ctx.auth)
  const live = deps.liveness(target)
  if (live === 'unreachable') {
    logger.warn({ agent: name, actor, action, host: target.host }, 'agent-unstick: remote host unreachable')
    json(res, { error: 'The agent runs on a remote host that is not reachable right now', code: 'host-unreachable' }, 503)
    return true
  }
  if (live === 'stopped') {
    if (action === 'pane') { json(res, { running: false, state: 'unreadable', text: '' }); return true }
    json(res, { error: 'Agent is not running', code: 'not-running' }, 409)
    return true
  }

  if (action === 'pane') {
    const snap = readPaneSnapshot(target, deps)
    // The pane text itself is never logged: it can hold anything the agent printed.
    logger.info({ agent: name, actor, state: snap.state, chars: snap.text.length }, 'agent-unstick: pane viewed')
    json(res, { running: true, state: snap.state, text: snap.text })
    return true
  }

  const key = `${target.host ?? 'local'}:${target.session}`
  if (inFlight.has(key)) {
    json(res, { error: 'An unstick for this agent is already running', code: 'in-progress' }, 409)
    return true
  }
  inFlight.add(key)
  try {
    const r = await runUnstick(target, deps)
    logger.warn({ agent: name, actor, before: r.before, after: r.after, escapesSent: r.escapesSent, recovered: r.recovered, refused: r.refused ?? null },
      'agent-unstick: unstick requested')
    json(res, { ok: true, ...r })
  } catch (err) {
    logger.warn({ err, agent: name, actor }, 'agent-unstick: Escape keystroke failed')
    json(res, { error: 'Could not send Escape to the agent session', code: 'send-failed' }, 500)
  } finally {
    inFlight.delete(key)
  }
  return true
}
