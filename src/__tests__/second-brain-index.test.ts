// Second brain, stage 1 (fork-local feature): the unified index (sync from every
// source, docs walk, chat turns), the hybrid search, the related-items lookup,
// and the owner-only API in front of them.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initDatabase, getDb } from '../db.js'
import {
  ensureSbSchema,
  syncSbIndex,
  embedPendingSb,
  searchSb,
  relatedSb,
  getSbItem,
  sbStatus,
  sbEmbedIdentity,
  renderConversationTurns,
  renderDocs,
  setSbEmbedderForTests,
  resetSbStateForTests,
  vectorToBlob,
  blobToVector,
} from '../second-brain/index-store.js'
import { tryHandleSecondBrain, sbPrincipalAllowed } from '../web/routes/second-brain.js'

// A deterministic toy embedding: one axis per topic word, so "related" and
// "vector-only" hits are predictable. Unknown text lands on the last axis.
const AXES = ['fitnesz', 'licenc', 'youtube', 'karakter', 'kanban', 'bevétel']
function toyVec(text: string): number[] {
  const t = text.toLowerCase()
  const v: number[] = AXES.map((w) => (t.includes(w) ? 1 : 0))
  // Synonyms that never match the keyword branch: they prove the vector branch.
  if (t.includes('edzés')) v[0] = 1
  if (t.includes('jogdíj')) v[1] = 1
  v.push(v.some((x) => x) ? 0.05 : 1)
  return v
}

let agentsRoot: string
let calls = 0

function seed() {
  const db = getDb()
  const now = 1_796_000_000
  const mem = db.prepare(`INSERT INTO memories (chat_id, content, sector, salience, created_at, accessed_at, agent_id, category, keywords, embedding, embedding_model)
                          VALUES ('c', ?, 'semantic', 1, ?, ?, ?, 'warm', ?, ?, ?)`)
  mem.run('Fitnesz csatorna: a karakter licenc CC0, kereskedelmi használat rendben.', now - 86400 * 3, now, 'aika', 'fitnesz, licenc',
    JSON.stringify(toyVec('fitnesz licenc karakter')), sbEmbedIdentity())
  mem.run('YouTube feltöltés kvótája napi 10000 egység.', now - 86400 * 40, now, 'aika', 'youtube', null, null)
  db.prepare("INSERT INTO daily_logs (agent_id, date, content, created_at) VALUES ('dojo', '2026-11-30', ?, ?)")
    .run('## 19:55 -- Karakter v4 kész\nA fitnesz karakter kontaktlap elkészült.', now - 86400)
  db.prepare(`INSERT INTO kanban_cards (id, title, description, status, priority, sort_order, created_at, updated_at)
              VALUES ('card1', 'Bevétel-terv a csatornához', 'youtube bevétel modell', 'planned', 'normal', 0, ?, ?)`).run(now - 3600, now - 3600)
  db.prepare("INSERT INTO kanban_comments (card_id, author, content, created_at) VALUES ('card1', 'leonardo', 'A bevétel becslés kész.', ?)").run(now - 1800)
  db.prepare(`INSERT INTO idea_box (id, title, description, category, scope, status, source, created_at, updated_at)
              VALUES ('idea1', 'Edzés-sorozat ötlet', 'heti edzés videók', 'Egyéb', 'munka', 'new', 'april', ?, ?)`).run(now - 7200, now - 7200)
  db.prepare("INSERT INTO team_notes (id, assignee, content, created_at, created_by) VALUES ('n1', 'aika', 'Holnap nézd meg a kanban archívumot', ?, 'dojo')").run(now - 600)
  db.prepare("INSERT INTO team_notes (id, assignee, content, created_at, created_by, deleted_at) VALUES ('n2', 'aika', 'Törölt jegyzet', ?, 'dojo', ?)").run(now - 600, now)
  const conv = db.prepare("INSERT INTO conversation_log (agent_id, chat_id, direction, message_id, text, created_at) VALUES ('dojo', 'ch', ?, ?, ?, ?)")
  conv.run('in', 'm1', 'Mit döntöttünk a jogdíj ügyben?', now - 500)
  conv.run('out', 'm2', 'A CC0 csomag mellett döntöttünk.', now - 490)
  conv.run('in', 'm3', 'Köszönöm', now - 400)
}

beforeAll(() => {
  agentsRoot = mkdtempSync(join(tmpdir(), 'sb-agents-'))
  mkdirSync(join(agentsRoot, 'donatello', 'docs'), { recursive: true })
  writeFileSync(join(agentsRoot, 'donatello', 'docs', 'kutatas.md'),
    '# Second brain kutatás\nBevezető.\n\n## PARA\nProjektek és területek.\n\n## Zettelkasten\nLinkelt jegyzetek a youtube csatornához.\n')
  const outside = mkdtempSync(join(tmpdir(), 'sb-outside-'))
  writeFileSync(join(outside, 'titok.md'), '# Titok\nnem indexelendő')
  symlinkSync(outside, join(agentsRoot, 'donatello', 'docs', 'link'))
  writeFileSync(join(agentsRoot, 'donatello', 'docs', 'jegyzet.txt'), 'nem markdown')
})
afterAll(() => {
  rmSync(agentsRoot, { recursive: true, force: true })
  setSbEmbedderForTests(null)
})

beforeEach(() => {
  initDatabase(':memory:')
  resetSbStateForTests()
  calls = 0
  setSbEmbedderForTests(async (text) => { calls++; return toyVec(text) })
  seed()
})

describe('renderConversationTurns', () => {
  it('groups an inbound message with its replies, one turn per inbound, per chat', () => {
    const turns = renderConversationTurns([
      { id: 1, agent_id: 'dojo', chat_id: 'a', direction: 'in', text: 'kérdés', created_at: 1 },
      { id: 2, agent_id: 'dojo', chat_id: 'a', direction: 'out', text: 'válasz', created_at: 2 },
      { id: 3, agent_id: 'dojo', chat_id: 'b', direction: 'out', text: 'másik chat', created_at: 3 },
      { id: 4, agent_id: 'dojo', chat_id: 'a', direction: 'in', text: 'új kérdés', created_at: 4 },
      { id: 5, agent_id: 'dojo', chat_id: 'a', direction: 'in', text: '   ', created_at: 5 },
    ])
    const byId = Object.fromEntries(turns.map((t) => [t.source_id, t]))
    expect(Object.keys(byId).sort()).toEqual(['1', '3', '4'])
    expect(byId['1'].body).toBe('> kérdés\n< válasz')
    expect(byId['3'].body).toBe('< másik chat')
    expect(byId['4'].title).toBe('új kérdés')
  })

  it('cuts a long turn into several rows', () => {
    const long = 'x'.repeat(1500)
    const turns = renderConversationTurns([
      { id: 1, agent_id: 'd', chat_id: 'a', direction: 'in', text: long, created_at: 1 },
      { id: 2, agent_id: 'd', chat_id: 'a', direction: 'out', text: long, created_at: 2 },
    ])
    expect(turns.map((t) => t.source_id)).toEqual(['1', '2'])
  })
})

describe('renderDocs', () => {
  it('splits markdown at level-1/2 headings, skips symlinks and non-markdown files', () => {
    const docs = renderDocs(agentsRoot)
    expect(docs.map((d) => d.source_id)).toEqual([
      'donatello/docs/kutatas.md#0', 'donatello/docs/kutatas.md#1', 'donatello/docs/kutatas.md#2',
    ])
    expect(docs[1].title).toBe('Second brain kutatás · PARA')
    expect(docs[0].agent_id).toBe('donatello')
    expect(docs.some((d) => d.body.includes('nem indexelendő'))).toBe(false)
  })

  it('returns nothing for a missing root', () => {
    expect(renderDocs(join(agentsRoot, 'nincs'))).toEqual([])
  })
})

describe('syncSbIndex', () => {
  it('indexes every source type, skipping retracted memories and deleted notes', () => {
    const r = syncSbIndex({ agentsRoot })
    expect(r.inserted).toBeGreaterThan(0)
    const s = sbStatus()
    expect(Object.keys(s.by_type).sort()).toEqual(
      ['conversation', 'daily_log', 'doc', 'idea', 'kanban_card', 'kanban_comment', 'memory', 'note'])
    expect(s.by_type.note.total).toBe(1)
    expect(s.by_type.conversation.total).toBe(2)
    expect(s.last_sync_at).not.toBeNull()
  })

  it('leaves out the memory mirror of a daily-log entry (the log row itself is indexed)', () => {
    getDb().prepare('INSERT INTO daily_log_memory (daily_log_id, memory_id, created_at) VALUES (1, 2, 0)').run()
    syncSbIndex({ agentsRoot })
    expect(getSbItem('memory', '2')).toBeNull()
    expect(getSbItem('memory', '1')).not.toBeNull()
    expect(sbStatus().by_type.daily_log.total).toBe(1)
  })

  it('is incremental: an unchanged source is left alone, a changed one is updated and loses its vector, a gone one is deleted', async () => {
    syncSbIndex({ agentsRoot })
    await embedPendingSb()
    const again = syncSbIndex({ agentsRoot })
    expect(again.inserted + again.updated + again.deleted).toBe(0)

    const db = getDb()
    db.prepare("UPDATE kanban_cards SET title = 'Bevétel-terv v2' WHERE id = 'card1'").run()
    db.prepare("UPDATE memories SET retracted_at = 1 WHERE content LIKE 'YouTube%'").run()
    const r = syncSbIndex({ agentsRoot })
    expect(r.updated).toBe(2) // the card, and its comment's title carries the card title
    expect(r.deleted).toBe(1)
    expect(getSbItem('kanban_card', 'card1')?.embedded).toBe(false)
  })
})

describe('embedPendingSb', () => {
  it('reuses the memory vector of the same model and embeds the rest', async () => {
    syncSbIndex({ agentsRoot })
    const r = await embedPendingSb()
    expect(r.reused).toBe(1) // the memory that already had a vector
    // the memory without a vector waits for its own embedding: not embedded here, not failed
    expect(getSbItem('memory', '2')?.embedded).toBe(false)
    expect(r.failed).toBe(0)
    expect(r.embedded).toBe(calls)
    const s = sbStatus()
    expect(s.by_type.doc.embedded).toBe(3)
  })

  it('counts a backend failure and leaves the row for the next pass', async () => {
    setSbEmbedderForTests(async () => null)
    syncSbIndex({ agentsRoot })
    const r = await embedPendingSb()
    expect(r.embedded).toBe(0)
    // a backend that is down stops the pass after three failures in a row
    expect(r.failed).toBe(3)
    expect(getSbItem('idea', 'idea1')?.embedded).toBe(false)
  })

  it('treats a throwing backend like a failed one', async () => {
    setSbEmbedderForTests(async () => { throw new Error('ECONNREFUSED') })
    syncSbIndex({ agentsRoot })
    const r = await embedPendingSb()
    expect(r.failed).toBe(3)
  })
})

describe('searchSb', () => {
  beforeEach(async () => {
    syncSbIndex({ agentsRoot })
    await embedPendingSb()
  })

  it('finds a keyword across several source types', async () => {
    const r = await searchSb('bevétel')
    const types = new Set(r.results.map((h) => h.source_type))
    expect(types.has('kanban_card')).toBe(true)
    expect(types.has('kanban_comment')).toBe(true)
    expect(r.relaxed).toBe(false)
    expect(r.vector_available).toBe(true)
  })

  it('answers a phrased question with the relaxed pass, and says so', async () => {
    const r = await searchSb('mennyi a youtube kvótája egyáltalán')
    expect(r.relaxed).toBe(true)
    expect(r.results.some((h) => h.source_type === 'memory' && h.source_id === '2')).toBe(true)
  })

  it('finds a synonym through the vector branch alone', async () => {
    const r = await searchSb('edzés')
    const memoryHit = r.results.find((h) => h.source_type === 'memory' && h.source_id === '1')
    expect(memoryHit?.match_kind).toBe('vector')
  })

  it('filters by type and by date', async () => {
    const onlyDocs = await searchSb('youtube', { types: ['doc'] })
    expect(onlyDocs.results.length).toBeGreaterThan(0)
    expect(onlyDocs.results.every((h) => h.source_type === 'doc')).toBe(true)
    const recent = await searchSb('youtube', { from: 1_796_000_000 - 86400 * 7 })
    expect(recent.results.some((h) => h.source_type === 'memory' && h.source_id === '2')).toBe(false)
  })

  it('stays keyword-only when the embedding backend is down', async () => {
    setSbEmbedderForTests(async () => null)
    const r = await searchSb('bevétel')
    expect(r.vector_available).toBe(false)
    expect(r.results.every((h) => h.match_kind === 'lexical')).toBe(true)
  })

  it('returns nothing for an empty query and survives FTS syntax in the query', async () => {
    expect((await searchSb('   ')).results).toEqual([])
    await expect(searchSb('"AND OR NOT ( * :')).resolves.toBeTruthy()
  })
})

describe('relatedSb', () => {
  it('lists the nearest items, never the item itself', async () => {
    syncSbIndex({ agentsRoot })
    await embedPendingSb()
    const r = relatedSb('memory', '1', 5)!
    expect(r.embedded).toBe(true)
    expect(r.related.some((x) => x.source_type === 'memory' && x.source_id === '1')).toBe(false)
    expect(r.related.some((x) => x.source_type === 'daily_log')).toBe(true) // fitnesz + karakter
  })

  it('says so when the item has no vector yet, and null when it is not indexed', () => {
    syncSbIndex({ agentsRoot })
    expect(relatedSb('idea', 'idea1')).toEqual({ embedded: false, related: [] })
    expect(relatedSb('idea', 'nincs')).toBeNull()
  })
})

describe('second-brain API', () => {
  function ctxFor(path: string, auth: any, method = 'GET') {
    let status = 0
    let body = ''
    const res: any = {
      statusCode: 200,
      writeHead(code: number) { status = code; return res },
      setHeader() { return res },
      getHeader() { return undefined },
      end(b?: string) { body = b ?? ''; if (!status) status = res.statusCode; return res },
    }
    const ctx: any = { req: { headers: {}, method }, res, path: path.split('?')[0], method, url: new URL('http://x' + path), auth }
    return { ctx, out: () => ({ status, body: body ? JSON.parse(body) : null }) }
  }
  const owner = { kind: 'session', user: 'adam' }

  it('answers the owner principals only', () => {
    expect(sbPrincipalAllowed({ kind: 'session', user: 'a' })).toBe(true)
    expect(sbPrincipalAllowed({ kind: 'token' })).toBe(true)
    expect(sbPrincipalAllowed({ kind: 'device', device: 'd', scope: 'full' })).toBe(true)
    expect(sbPrincipalAllowed({ kind: 'token', agent: 'aika', tokenAgent: 'aika' })).toBe(false)
    expect(sbPrincipalAllowed({ kind: 'device', device: 'd', scope: 'operator' })).toBe(false)
    expect(sbPrincipalAllowed({ kind: 'device', device: 'd', scope: 'messenger' })).toBe(false)
    expect(sbPrincipalAllowed({ kind: 'colleague', colleague: 'x', person: 'y' })).toBe(false)
    expect(sbPrincipalAllowed({ kind: 'approver', user: 'x' })).toBe(false)
    expect(sbPrincipalAllowed({ kind: 'federation', peer: 'p' })).toBe(false)
    expect(sbPrincipalAllowed({ kind: 'setup' })).toBe(false)
    expect(sbPrincipalAllowed(undefined)).toBe(false)
  })

  it('refuses a colleague with 403 before touching the index', async () => {
    const { ctx, out } = ctxFor('/api/sb/search?q=bevétel', { kind: 'colleague', colleague: 'x', person: 'y' })
    expect(await tryHandleSecondBrain(ctx)).toBe(true)
    expect(out().status).toBe(403)
  })

  it('leaves other paths to the next handler', async () => {
    const { ctx } = ctxFor('/api/sbx', owner)
    expect(await tryHandleSecondBrain(ctx)).toBe(false)
  })

  it('searches with type and date filters, and validates them', async () => {
    let r = ctxFor('/api/sb/search?q=bevétel&types=kanban_card', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(200)
    expect(r.out().body.results.every((h: any) => h.source_type === 'kanban_card')).toBe(true)
    expect(r.out().body.index.last_sync_at).not.toBeNull()

    r = ctxFor('/api/sb/search?q=x&types=memory,bogus', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(400)

    r = ctxFor('/api/sb/search?q=x&date=nemdatum', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(400)

    r = ctxFor('/api/sb/search', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(400)

    r = ctxFor('/api/sb/search?q=bevétel&date=2026-11-01', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(200)
    expect(r.out().body.date).toEqual({ from: '2026-11-01', to: '2026-11-01' })
    expect(r.out().body.results).toEqual([])
  })

  it('serves item, related, status and reindex, and refuses the wrong method', async () => {
    let r = ctxFor('/api/sb/item?type=kanban_card&id=card1', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(200)
    expect(r.out().body.title).toContain('Bevétel')

    r = ctxFor('/api/sb/item?type=kanban_card&id=nincs', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(404)

    r = ctxFor('/api/sb/related?type=bogus&id=1', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(400)

    // The routes start the embedding pass in the background; wait for it here.
    await embedPendingSb()
    r = ctxFor('/api/sb/related?type=memory&id=1', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(200)
    expect(r.out().body.embedded).toBe(true)

    r = ctxFor('/api/sb/status', owner)
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().body.embed_model).toBe(sbEmbedIdentity())

    r = ctxFor('/api/sb/reindex', owner, 'POST')
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().body.ok).toBe(true)

    r = ctxFor('/api/sb/reindex', owner, 'GET')
    await tryHandleSecondBrain(r.ctx)
    expect(r.out().status).toBe(405)
  })
})

describe('vector storage', () => {
  it('round-trips a vector through a float32 BLOB and rejects junk', () => {
    const v = [0.5, -0.25, 1e-3, 3]
    expect(Array.from(blobToVector(vectorToBlob(v))!)).toEqual([0.5, -0.25, Math.fround(1e-3), 3])
    expect(vectorToBlob([])).toBeNull()
    expect(vectorToBlob([1, Number.NaN])).toBeNull()
    expect(vectorToBlob('x')).toBeNull()
    expect(blobToVector(Buffer.alloc(3))).toBeNull()
    expect(blobToVector('[1,2]')).toBeNull()
    // an unaligned view still reads
    const big = Buffer.concat([Buffer.alloc(1), vectorToBlob([1, 2])!])
    expect(Array.from(blobToVector(big.subarray(1))!)).toEqual([1, 2])
  })
})

describe('schema', () => {
  it('is idempotent and keeps the FTS shadow in step with deletes', () => {
    ensureSbSchema()
    ensureSbSchema()
    syncSbIndex({ agentsRoot })
    getDb().prepare('DELETE FROM kanban_comments').run()
    syncSbIndex({ agentsRoot })
    const n = (getDb().prepare("SELECT COUNT(*) AS c FROM sb_index_fts WHERE sb_index_fts MATCH 'becslés*'").get() as { c: number }).c
    expect(n).toBe(0)
  })
})
