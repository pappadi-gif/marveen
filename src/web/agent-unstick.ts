// "Nem válaszol?" (fork-local feature): lets the owner look at an agent's tmux
// pane and pop it out of a stuck interactive menu from the dashboard, without
// `tmux attach`. Server side of web/ai-os/agent-unstick.js; the routes live in
// routes/agent-unstick.ts. The third step of the menu (restart) reuses the
// existing POST /api/agents/:name/restart and needs nothing here.
//
// The only keystroke this module ever sends is Escape, and only when the pane
// is in a state where Escape is a neutral "back": a blocking menu (the same
// detectsBlockingMenu the channel monitor's auto-recovery uses) or an
// unrecognised, NOT busy surface. Every state the channel monitor deliberately
// refuses to Escape is refused here too, for the same measured reasons
// (channel-monitor.ts menu pass):
//   - busy: Escape interrupts the running turn (that would discard work);
//   - tool-permission prompt: Escape is "No", it denies the request;
//   - model usage-credit consent: Escape falls back to another model;
//   - first-run dialogs (trust / bypass / dev channels / login): Escape is
//     "No, exit" and quits the TUI;
//   - held cross-session message: Escape may decline it and tell the sender;
//   - feedback-draft card: the prompt sender has its own safe dismiss plan;
//   - thinking-block API error: Escape does not help, a restart does.
// At the normal prompt nothing is sent at all: a double Escape there opens the
// rewind picker, so the loop re-reads the pane after every press and stops as
// soon as the prompt is back.

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  detectPaneState,
  detectsBlockingMenu,
  detectsFeedbackDraftModal,
  detectsFirstRunGate,
  detectsHeldPeerMessage,
  detectsModelConsentDialog,
  detectsPermissionDialog,
  stripAllAnsi,
} from '../pane-state.js'
import { exactTmuxTarget } from '../tmux-target.js'
import { agentDir, readAgentRemoteHost } from './agent-config.js'
import { agentRunState, agentSessionName, capturePane, sessionExistsOnHost, tmuxInvocationFor } from './agent-process.js'
import { isMainChannelsAgent, MAIN_CHANNELS_SESSION } from './main-agent.js'

/** What the pane shows, as far as the unstick decision is concerned. */
export type UnstickPaneState =
  | 'prompt' // the normal input prompt (empty or with typed text)
  | 'busy' // a turn is running
  | 'menu' // a blocking interactive menu (/mcp, a picker, ...)
  | 'permission' // a tool-permission prompt
  | 'model-consent' // the model usage-credit consent dialog
  | 'first-run' // a Claude Code first-run dialog (trust, bypass, login, ...)
  | 'held-message' // a held cross-session message waiting for a decision
  | 'feedback-card' // the feedback-draft card
  | 'error' // wedged on the thinking-block API error
  | 'unknown' // not recognised, not busy
  | 'unreadable' // the pane could not be captured

/** States where one Escape is a neutral "back" and cannot discard work. */
export const ESCAPABLE_STATES: ReadonlySet<UnstickPaneState> = new Set<UnstickPaneState>(['menu', 'unknown'])

/** At most this many Escapes per unstick call. */
export const UNSTICK_MAX_ESCAPES = 2
/** Wait after each Escape before the pane is read again (the TUI re-renders). */
export const UNSTICK_SETTLE_MS = 800

/** Caps for the pane text sent to the browser (the visible pane is far below both). */
export const PANE_MAX_LINES = 200
export const PANE_MAX_CHARS = 16_000

/** Pure: classify a captured pane. The order matters: busy first (never Escape a turn), then the dialogs where Escape is not neutral, then the prompt. */
export function classifyUnstickPane(pane: string | null): UnstickPaneState {
  if (pane == null) return 'unreadable'
  if (!pane.trim()) return 'unknown'
  const base = detectPaneState(pane)
  if (base === 'busy') return 'busy'
  if (detectsFirstRunGate(pane) != null) return 'first-run'
  if (detectsPermissionDialog(pane)) return 'permission'
  if (detectsModelConsentDialog(pane)) return 'model-consent'
  if (detectsHeldPeerMessage(pane)) return 'held-message'
  if (detectsFeedbackDraftModal(pane)) return 'feedback-card'
  if (base === 'idle' || base === 'typing') return 'prompt'
  if (base === 'error') return 'error'
  if (detectsBlockingMenu(pane)) return 'menu'
  return 'unknown'
}

/**
 * Pure: the pane text as the browser gets it. Any ANSI left is stripped, other
 * control characters dropped (tab and newline kept), trailing spaces and blank
 * tail lines removed, and the TAIL kept within PANE_MAX_LINES / PANE_MAX_CHARS
 * (the bottom of the pane is where a stuck menu is).
 */
export function sanitizePaneText(raw: string | null): string {
  if (raw == null) return ''
  // eslint-disable-next-line no-control-regex
  const clean = stripAllAnsi(raw).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
  const lines = clean.split('\n').map((l) => l.replace(/\s+$/, ''))
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  while (lines.length && lines[0] === '') lines.shift()
  let text = lines.slice(-PANE_MAX_LINES).join('\n')
  if (text.length > PANE_MAX_CHARS) text = text.slice(text.length - PANE_MAX_CHARS)
  return text
}

/** Where an agent's session lives. host is null for a local session. */
export interface UnstickTarget {
  name: string
  session: string
  host: string | null
  isMain: boolean
}

/** Agent ids are sanitized filesystem names; anything else is refused before it reaches a path or tmux. */
const AGENT_NAME_RX = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

/** Resolve a URL agent name to its session, or null when there is no such agent. */
export function resolveUnstickTarget(
  name: string,
  deps: { isMain?: (n: string) => boolean; exists?: (n: string) => boolean; remoteHost?: (n: string) => string | null; session?: (n: string) => string } = {},
): UnstickTarget | null {
  if (!AGENT_NAME_RX.test(name) || name.includes('..')) return null
  const isMain = (deps.isMain ?? isMainChannelsAgent)(name)
  if (isMain) return { name, session: MAIN_CHANNELS_SESSION, host: null, isMain: true }
  if (!(deps.exists ?? ((n: string) => existsSync(agentDir(n))))(name)) return null
  return { name, session: (deps.session ?? agentSessionName)(name), host: (deps.remoteHost ?? readAgentRemoteHost)(name), isMain: false }
}

export type UnstickLiveness = 'running' | 'stopped' | 'unreachable'

/** The tmux side, injectable so the logic is tested without tmux. */
export interface UnstickDeps {
  liveness(target: UnstickTarget): UnstickLiveness
  capture(target: UnstickTarget): string | null
  sendEscape(target: UnstickTarget): Promise<void>
  sleep(ms: number): Promise<void>
}

export const defaultUnstickDeps: UnstickDeps = {
  liveness(t) {
    // The main agent is always local; a sub-agent's run state tells an
    // unreachable remote host apart from a stopped session.
    if (t.isMain) return sessionExistsOnHost(null, t.session) ? 'running' : 'stopped'
    return agentRunState(t.name)
  },
  capture(t) {
    return capturePane(t.session, t.host)
  },
  sendEscape(t) {
    // Same resolution as every other tmux write (remote host, the agent's own
    // OS user): tmuxInvocationFor, never the bare binary.
    const inv = tmuxInvocationFor(['send-keys', '-t', exactTmuxTarget(t.session), 'Escape'], t.host)
    return new Promise((resolve, reject) => {
      execFile(inv.file, inv.args, { timeout: t.host ? 8000 : 5000 }, (err) => (err ? reject(err) : resolve()))
    })
  },
  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
  },
}

export interface PaneSnapshot {
  state: UnstickPaneState
  text: string
}

export function readPaneSnapshot(target: UnstickTarget, deps: UnstickDeps = defaultUnstickDeps): PaneSnapshot {
  const raw = deps.capture(target)
  return { state: classifyUnstickPane(raw), text: sanitizePaneText(raw) }
}

export interface UnstickResult {
  /** True when the normal prompt is back (or a turn started) after the Escapes. */
  recovered: boolean
  escapesSent: number
  before: UnstickPaneState
  after: UnstickPaneState
  /** Set when nothing was sent because the state is not safe or not needed. */
  refused?: 'already-at-prompt' | 'not-safe'
  text: string
}

/**
 * Send Escape up to UNSTICK_MAX_ESCAPES times, re-reading the pane after each
 * press, and stop as soon as the pane leaves an escapable state. Never sends a
 * key in any other state. A sendEscape failure propagates to the caller.
 */
export async function runUnstick(target: UnstickTarget, deps: UnstickDeps = defaultUnstickDeps): Promise<UnstickResult> {
  let raw = deps.capture(target)
  const before = classifyUnstickPane(raw)
  if (!ESCAPABLE_STATES.has(before)) {
    return {
      recovered: before === 'prompt',
      escapesSent: 0,
      before,
      after: before,
      refused: before === 'prompt' ? 'already-at-prompt' : 'not-safe',
      text: sanitizePaneText(raw),
    }
  }
  let state = before
  let sent = 0
  while (sent < UNSTICK_MAX_ESCAPES && ESCAPABLE_STATES.has(state)) {
    await deps.sendEscape(target)
    sent++
    await deps.sleep(UNSTICK_SETTLE_MS)
    raw = deps.capture(target)
    state = classifyUnstickPane(raw)
  }
  return {
    recovered: state === 'prompt' || state === 'busy',
    escapesSent: sent,
    before,
    after: state,
    text: sanitizePaneText(raw),
  }
}
