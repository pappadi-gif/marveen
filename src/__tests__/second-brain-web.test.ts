// Second brain, stage 1 (fork-local feature): the search panel's asset, its
// wiring (route registration, ai-os.js loader) and the pure helpers of
// web/ai-os/second-brain.js.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { aiOsAssetFile } from '../web/routes/ai-os.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO = join(__dirname, '..', '..')
const WEB = join(REPO, 'web')

describe('second-brain wiring', () => {
  const server = readFileSync(join(REPO, 'src', 'web.ts'), 'utf8')
  const aiOs = readFileSync(join(WEB, 'ai-os', 'ai-os.js'), 'utf8')

  it('the API route is registered, before the static fallback', () => {
    const sb = server.indexOf('tryHandleSecondBrain(routeCtx)')
    const st = server.indexOf('tryHandleStatic(routeCtx, WEB_DIR)')
    expect(sb).toBeGreaterThan(-1)
    expect(st).toBeGreaterThan(sb)
  })

  it('the panel script is on the AI OS asset allowlist, and ai-os.js builds its section and loads it', () => {
    expect(aiOsAssetFile('/ai-os/second-brain.js')).toBe('second-brain.js')
    expect(aiOs).toContain('id="aiOsSearch"')
    expect(aiOs).toContain("'/ai-os/second-brain.js'")
  })
})

function loadPanel() {
  const window: any = { _i18n: { hu: { 'nav.overview': 'Áttekintés' }, en: {} } }
  const ctx: any = {
    window,
    document: { getElementById: () => null },
    location: { hash: '' },
    URLSearchParams,
    Intl,
    Date,
    console,
  }
  vm.createContext(ctx)
  vm.runInContext(readFileSync(join(WEB, 'ai-os', 'second-brain.js'), 'utf8'), ctx)
  return window
}

describe('second-brain.js', () => {
  const window = loadPanel()
  const api = window.aiOsSecondBrain

  it('merges its keys without dropping existing ones, same key set in hu and en, one label per type', () => {
    expect(window._i18n.hu['nav.overview']).toBe('Áttekintés')
    expect(window._i18n.hu['sb.title']).toBe('Keresés mindenben')
    const { hu, en } = api.sbI18n
    expect(Object.keys(hu).sort()).toEqual(Object.keys(en).sort())
    for (const t of ['memory', 'daily_log', 'idea', 'note', 'kanban_card', 'kanban_comment', 'conversation', 'doc']) {
      expect(hu['sb.type.' + t]).toBeTruthy()
    }
  })

  it('groupByType: fixed type order, rank order kept inside a group, empty groups dropped', () => {
    const g = api.groupByType([
      { source_type: 'doc', source_id: 'a' },
      { source_type: 'memory', source_id: '1' },
      { source_type: 'doc', source_id: 'b' },
      { source_type: 'conversation', source_id: '9' },
    ])
    expect(g.map((x: any) => [x.type, x.items.map((i: any) => i.source_id)])).toEqual([
      ['memory', ['1']], ['conversation', ['9']], ['doc', ['a', 'b']],
    ])
    expect(api.groupByType(null)).toEqual([])
  })

  it('linkTarget: page hash, kanban card, or nothing (never a URL)', () => {
    expect(api.linkTarget('memories')).toEqual({ kind: 'hash', hash: 'memories' })
    expect(api.linkTarget('kanban:abc-1')).toEqual({ kind: 'card', id: 'abc-1' })
    expect(api.linkTarget('doc:donatello/docs/x.md')).toEqual({ kind: 'none' })
    expect(api.linkTarget('javascript:alert(1)')).toEqual({ kind: 'none' })
    expect(api.linkTarget(null)).toEqual({ kind: 'none' })
  })

  it('buildQuery: query, optional type and the server-grammar date', () => {
    const u = (s: string) => new URL('http://x' + s).searchParams
    let p = u(api.buildQuery('  fitnesz  ', 'all', 'any'))
    expect(p.get('q')).toBe('fitnesz')
    expect(p.has('types')).toBe(false)
    expect(p.has('date')).toBe(false)
    p = u(api.buildQuery('x', 'doc', 'week'))
    expect(p.get('types')).toBe('doc')
    expect(p.get('date')).toBe('ezen a heten')
  })

  it('mount() is a no-op without its container', () => {
    expect(() => api.mount(null)).not.toThrow()
  })
})
