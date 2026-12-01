// Second brain, stage 1 (fork-local feature): the search-everything and
// related-items API over the index in src/second-brain/index-store.ts.
//
//   GET  /api/sb/search?q=&types=memory,doc&date=|since=&until=&limit=
//   GET  /api/sb/related?type=&id=&k=
//   GET  /api/sb/item?type=&id=
//   GET  /api/sb/status
//   POST /api/sb/reindex
//
// The index holds the owner's chat turns, decisions and notes, so these routes
// answer the owner's own principals only: a dashboard session, the fleet's
// shared token, or a full-scope device key. The gate in web.ts already keeps
// colleague, operator and sub-agent-token callers off /api/sb (they reach their
// own allowlisted paths only); the check here is the second wall, so a future
// widening of one of those allowlists does not silently open this data.

import { json, methodNotAllowed } from '../http-helpers.js'
import { resolveDateFilter } from '../../date-range.js'
import {
  SB_SOURCE_TYPES,
  isSbSourceType,
  syncSbIndexIfStale,
  embedPendingSb,
  searchSb,
  relatedSb,
  getSbItem,
  sbStatus,
  type SbSourceType,
} from '../../second-brain/index-store.js'
import { logger } from '../../logger.js'
import type { RouteContext } from './types.js'

/** Whether this principal may read the second-brain index (the owner's own principals only). */
export function sbPrincipalAllowed(auth: RouteContext['auth']): boolean {
  if (!auth) return false
  if (auth.kind === 'session') return true
  if (auth.kind === 'token') return !auth.tokenAgent
  if (auth.kind === 'device') return auth.scope === undefined || auth.scope === 'full'
  return false
}

function parseTypes(raw: string | null): { ok: true; types: SbSourceType[] | undefined } | { ok: false; error: string } {
  if (!raw) return { ok: true, types: undefined }
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean)
  const bad = parts.filter((p) => !isSbSourceType(p))
  if (bad.length) return { ok: false, error: `Unknown type(s): ${bad.join(', ')}. Known: ${SB_SOURCE_TYPES.join(', ')}` }
  return { ok: true, types: parts as SbSourceType[] }
}

function intParam(raw: string | null, fallback: number, min: number, max: number): number {
  const n = raw === null || raw === '' ? NaN : Number(raw)
  return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : fallback
}

// Fire-and-forget: the vectors follow the sync in the background, so a search
// never waits on the embedding backend for the rows it did not need.
function kickEmbedding(): void {
  embedPendingSb().catch((err) => {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'second brain: embedding pass failed')
  })
}

export async function tryHandleSecondBrain(ctx: RouteContext): Promise<boolean> {
  const { res, path, method, url } = ctx
  if (path !== '/api/sb' && !path.startsWith('/api/sb/')) return false

  if (!sbPrincipalAllowed(ctx.auth)) {
    json(res, { error: 'Forbidden for this credential', rule: 'second-brain-owner-only' }, 403)
    return true
  }

  if (path === '/api/sb/search') {
    if (method !== 'GET') { methodNotAllowed(res, method, ['GET']); return true }
    const q = (url.searchParams.get('q') || '').trim()
    if (!q) { json(res, { error: 'q is required' }, 400); return true }
    if (q.length > 500) { json(res, { error: 'q is too long (max 500 characters)' }, 400); return true }
    const types = parseTypes(url.searchParams.get('types'))
    if (!types.ok) { json(res, { error: types.error }, 400); return true }
    const dates = resolveDateFilter({
      date: url.searchParams.get('date'),
      since: url.searchParams.get('since'),
      until: url.searchParams.get('until'),
    })
    if (!dates.ok) { json(res, { error: dates.error }, 400); return true }
    syncSbIndexIfStale()
    kickEmbedding()
    const result = await searchSb(q, {
      types: types.types,
      ...(dates.filter?.from ? { from: dates.filter.ts.fromTs } : {}),
      // The filter's upper bound is the last second of the day, inclusive.
      ...(dates.filter?.to ? { to: dates.filter.ts.toTs + 1 } : {}),
      limit: intParam(url.searchParams.get('limit'), 30, 1, 100),
    })
    json(res, {
      ...result,
      date: dates.filter ? { from: dates.filter.from, to: dates.filter.to } : null,
      index: { last_sync_at: sbStatus().last_sync_at },
    })
    return true
  }

  if (path === '/api/sb/related' || path === '/api/sb/item') {
    if (method !== 'GET') { methodNotAllowed(res, method, ['GET']); return true }
    const type = url.searchParams.get('type') || ''
    const id = url.searchParams.get('id') || ''
    if (!isSbSourceType(type) || !id) {
      json(res, { error: `type (one of ${SB_SOURCE_TYPES.join(', ')}) and id are required` }, 400)
      return true
    }
    syncSbIndexIfStale()
    if (path === '/api/sb/item') {
      const item = getSbItem(type, id)
      if (!item) { json(res, { error: 'Not in the index' }, 404); return true }
      json(res, item)
      return true
    }
    kickEmbedding()
    const rel = relatedSb(type, id, intParam(url.searchParams.get('k'), 5, 1, 20))
    if (!rel) { json(res, { error: 'Not in the index' }, 404); return true }
    json(res, rel)
    return true
  }

  if (path === '/api/sb/status') {
    if (method !== 'GET') { methodNotAllowed(res, method, ['GET']); return true }
    // The AI OS page reads this on open: it is also what fills a fresh index
    // before the first search.
    syncSbIndexIfStale()
    kickEmbedding()
    json(res, sbStatus())
    return true
  }

  if (path === '/api/sb/reindex') {
    if (method !== 'POST') { methodNotAllowed(res, method, ['POST']); return true }
    const sync = syncSbIndexIfStale({ force: true })
    kickEmbedding()
    json(res, { ok: sync !== null, sync })
    return true
  }

  json(res, { error: 'Not found' }, 404)
  return true
}
