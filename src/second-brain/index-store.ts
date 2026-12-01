// Second brain, stage 1 (fork-local feature): one search index over every
// knowledge source of the dashboard, and the related-items lookup on top of it.
//
// Why a table of its own and not a mirror into `memories` (as the daily log
// does through daily_log_memory): the agents' own memory search runs on
// `memories`, and kanban cards, chat turns and doc sections there would crowd
// out the rows they search for. The upstream schema is not touched either: the
// table, its FTS5 shadow and its triggers are created here, idempotently.
//
// Sources (read-only): memories (not retracted), daily_logs, idea_box,
// team_notes (not deleted), kanban_cards, kanban_comments, conversation_log
// (grouped into turns) and the agents' docs/ and research/ markdown files.
//
// The sync is a full desired-set diff: every source row is rendered to
// (title, body, ts), hashed, and upserted only when the hash changed; rows whose
// source is gone are deleted. On the measured store (2026-12-01: ~1,600 source
// rows) this is a few SQLite scans, so it runs lazily before a search, at most
// once per SYNC_MIN_INTERVAL_MS. Embeddings follow in a background pass:
// memories reuse the vector they already have; the rest are embedded through
// the same backend as the memory search (generateEmbedding).

import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type Database from 'better-sqlite3'
import {
  getDb,
  generateEmbedding,
  buildFtsMatchExpression,
  buildRelaxedFtsExpression,
  vectorSimilarityFloor,
} from '../db.js'
import { EMBED_DIMS, EMBED_MODEL, PROJECT_ROOT } from '../config.js'
import { logger } from '../logger.js'

export const SB_SOURCE_TYPES = [
  'memory', 'daily_log', 'idea', 'note', 'kanban_card', 'kanban_comment', 'conversation', 'doc',
] as const
export type SbSourceType = typeof SB_SOURCE_TYPES[number]

export function isSbSourceType(v: string): v is SbSourceType {
  return (SB_SOURCE_TYPES as readonly string[]).includes(v)
}

/** One rendered source row, before it reaches the index. */
export interface SbDoc {
  source_type: SbSourceType
  source_id: string
  agent_id: string | null
  title: string
  body: string
  ts: number
  link: string | null
}

export interface SbHit {
  id: number
  source_type: SbSourceType
  source_id: string
  agent_id: string | null
  title: string
  snippet: string
  ts: number
  link: string | null
  match_kind: 'lexical' | 'vector' | 'lexical+vector'
  score: number
  similarity?: number
}

export interface SbSearchResult {
  query: string
  /** True when the strict keyword pass found nothing and the OR pass answered: an approximation, not evidence. */
  relaxed: boolean
  /** False when the embedding backend gave no query vector: the answer is keyword-only. */
  vector_available: boolean
  results: SbHit[]
}

const SYNC_MIN_INTERVAL_MS = 30_000
const TITLE_MAX = 120
const BODY_MAX = 6_000
const CONV_CHUNK_MAX = 2_400
const DOC_MAX_FILES = 400
const DOC_MAX_BYTES = 1_000_000
const SNIPPET_MAX = 280
const RRF_K = 60
const EMBED_FAIL_STREAK_STOP = 3
/** Rows per embedding pass. Measured 2026-12-01 on the live store: 757 rows in 7.6 s on the local backend. */
export const SB_EMBED_PASS_MAX = 1000

// ---- Schema ----------------------------------------------------------------

let schemaReadyFor: Database.Database | null = null

export function ensureSbSchema(db: Database.Database = getDb()): void {
  if (schemaReadyFor === db) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS sb_index (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      agent_id TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      ts INTEGER NOT NULL,
      link TEXT,
      content_hash TEXT NOT NULL,
      embedding BLOB,
      embedding_model TEXT,
      indexed_at INTEGER NOT NULL,
      UNIQUE(source_type, source_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sb_index_type_ts ON sb_index(source_type, ts);
    CREATE VIRTUAL TABLE IF NOT EXISTS sb_index_fts USING fts5(
      title, body, content='sb_index', content_rowid='id'
    );
    CREATE TRIGGER IF NOT EXISTS sb_index_ai AFTER INSERT ON sb_index BEGIN
      INSERT INTO sb_index_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
    END;
    CREATE TRIGGER IF NOT EXISTS sb_index_ad AFTER DELETE ON sb_index BEGIN
      INSERT INTO sb_index_fts(sb_index_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
    END;
    CREATE TRIGGER IF NOT EXISTS sb_index_au AFTER UPDATE OF title, body ON sb_index BEGIN
      INSERT INTO sb_index_fts(sb_index_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
      INSERT INTO sb_index_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
    END;
    CREATE TABLE IF NOT EXISTS sb_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
  schemaReadyFor = db
}

// Same identity string as the memory table's embedding_model column (db.ts
// embedIdentity, not exported): the model, plus the truncation when EMBED_DIMS
// is set. A vector from another identity is never compared with this one.
export function sbEmbedIdentity(): string {
  return EMBED_DIMS > 0 ? `${EMBED_MODEL}@${EMBED_DIMS}` : EMBED_MODEL
}

// ---- Rendering the sources --------------------------------------------------

function clip(s: string, max: number): string {
  const t = s.trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

function firstLine(s: string): string {
  const line = String(s || '').split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return line.replace(/^#{1,6}\s*/, '')
}

function hashDoc(d: SbDoc): string {
  return createHash('sha256')
    .update([d.title, d.body, String(d.ts), d.agent_id ?? '', d.link ?? ''].join('\u0000'))
    .digest('hex')
}

function tableExists(db: Database.Database, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(name)
}

function columnExists(db: Database.Database, table: string, col: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col)
}

function renderMemories(db: Database.Database): SbDoc[] {
  if (!tableExists(db, 'memories')) return []
  // A daily-log entry also lives in `memories` as its searchable mirror
  // (daily_log_memory); the log row itself is indexed, so the mirror is left out
  // (measured 2026-12-01: every log hit came back twice without this).
  const notMirror = tableExists(db, 'daily_log_memory')
    ? 'AND id NOT IN (SELECT memory_id FROM daily_log_memory)'
    : ''
  const rows = db.prepare(
    `SELECT id, agent_id, content, keywords, category, created_at, updated_at FROM memories WHERE retracted_at IS NULL ${notMirror}`,
  ).all() as { id: number; agent_id: string; content: string; keywords: string | null; category: string; created_at: number; updated_at: number | null }[]
  return rows.map((r) => ({
    source_type: 'memory',
    source_id: String(r.id),
    agent_id: r.agent_id,
    title: clip(firstLine(r.content) || `#${r.id}`, TITLE_MAX),
    body: clip(r.content + (r.keywords ? `\n${r.keywords}` : ''), BODY_MAX),
    ts: r.created_at,
    link: 'memories',
  }))
}

function renderDailyLogs(db: Database.Database): SbDoc[] {
  if (!tableExists(db, 'daily_logs')) return []
  const rows = db.prepare('SELECT id, agent_id, date, content, created_at FROM daily_logs')
    .all() as { id: number; agent_id: string; date: string; content: string; created_at: number }[]
  return rows.map((r) => ({
    source_type: 'daily_log',
    source_id: String(r.id),
    agent_id: r.agent_id,
    title: clip(`${r.date} · ${firstLine(r.content)}`, TITLE_MAX),
    body: clip(r.content, BODY_MAX),
    ts: r.created_at,
    link: 'naplo',
  }))
}

function renderIdeas(db: Database.Database): SbDoc[] {
  if (!tableExists(db, 'idea_box')) return []
  const rows = db.prepare('SELECT id, title, description, category, scope, status, source, created_at FROM idea_box')
    .all() as { id: string; title: string; description: string | null; category: string; scope: string; status: string; source: string; created_at: number }[]
  return rows.map((r) => ({
    source_type: 'idea',
    source_id: r.id,
    agent_id: r.source || null,
    title: clip(r.title, TITLE_MAX),
    body: clip([r.title, r.description ?? '', `${r.category} · ${r.scope} · ${r.status}`].filter(Boolean).join('\n'), BODY_MAX),
    ts: r.created_at,
    link: 'ideas',
  }))
}

function renderNotes(db: Database.Database): SbDoc[] {
  if (!tableExists(db, 'team_notes')) return []
  const rows = db.prepare('SELECT id, assignee, content, due_date, created_at, created_by FROM team_notes WHERE deleted_at IS NULL')
    .all() as { id: string; assignee: string | null; content: string; due_date: string | null; created_at: number; created_by: string | null }[]
  return rows.map((r) => ({
    source_type: 'note',
    source_id: r.id,
    agent_id: r.created_by,
    title: clip(firstLine(r.content), TITLE_MAX),
    body: clip([r.content, [r.assignee, r.due_date].filter(Boolean).join(' · ')].filter(Boolean).join('\n'), BODY_MAX),
    ts: r.created_at,
    link: 'notes',
  }))
}

function renderKanbanCards(db: Database.Database): SbDoc[] {
  if (!tableExists(db, 'kanban_cards')) return []
  const rows = db.prepare('SELECT id, title, description, status, assignee, project, created_at FROM kanban_cards')
    .all() as { id: string; title: string; description: string | null; status: string; assignee: string | null; project: string | null; created_at: number }[]
  return rows.map((r) => ({
    source_type: 'kanban_card',
    source_id: r.id,
    agent_id: r.assignee,
    title: clip(r.title, TITLE_MAX),
    body: clip([r.title, r.description ?? '', [r.status, r.project].filter(Boolean).join(' · ')].filter(Boolean).join('\n'), BODY_MAX),
    ts: r.created_at,
    link: 'kanban',
  }))
}

function renderKanbanComments(db: Database.Database): SbDoc[] {
  if (!tableExists(db, 'kanban_comments') || !tableExists(db, 'kanban_cards')) return []
  const automated = columnExists(db, 'kanban_comments', 'automated') ? 'AND COALESCE(c.automated, 0) = 0' : ''
  const rows = db.prepare(
    `SELECT c.id, c.card_id, c.author, c.content, c.created_at, k.title AS card_title
       FROM kanban_comments c JOIN kanban_cards k ON k.id = c.card_id WHERE 1=1 ${automated}`,
  ).all() as { id: number; card_id: string; author: string | null; content: string; created_at: number; card_title: string }[]
  return rows.map((r) => ({
    source_type: 'kanban_comment',
    source_id: String(r.id),
    agent_id: r.author,
    title: clip(`${r.card_title} · ${firstLine(r.content)}`, TITLE_MAX),
    body: clip(r.content, BODY_MAX),
    ts: r.created_at,
    // The card id rides in the link so the page can open the card itself.
    link: `kanban:${r.card_id}`,
  }))
}

/**
 * Chat turns, not single messages: an inbound message opens a turn and the
 * replies until the next inbound one join it, so a hit shows the question and
 * the answer together. A turn is cut at CONV_CHUNK_MAX characters. The turn's
 * id is its first row's id, so a reply that arrives later only changes the
 * hash of the turn it belongs to.
 */
export function renderConversationTurns(rows: { id: number; agent_id: string; chat_id: string; direction: 'in' | 'out'; text: string | null; created_at: number; sender_name?: string | null }[]): SbDoc[] {
  const out: SbDoc[] = []
  const open = new Map<string, { doc: SbDoc; lines: string[] }>()
  const flush = (key: string) => {
    const cur = open.get(key)
    if (!cur) return
    cur.doc.body = clip(cur.lines.join('\n'), CONV_CHUNK_MAX)
    out.push(cur.doc)
    open.delete(key)
  }
  for (const r of rows) {
    const text = String(r.text ?? '').trim()
    if (!text) continue
    const key = `${r.agent_id}\u0000${r.chat_id}`
    const line = `${r.direction === 'in' ? '>' : '<'} ${text}`
    const cur = open.get(key)
    const tooLong = cur ? cur.lines.join('\n').length + line.length > CONV_CHUNK_MAX : false
    if (!cur || r.direction === 'in' || tooLong) {
      flush(key)
      open.set(key, {
        doc: {
          source_type: 'conversation',
          source_id: String(r.id),
          agent_id: r.agent_id,
          title: clip(firstLine(text), TITLE_MAX),
          body: '',
          ts: r.created_at,
          link: null,
        },
        lines: [line],
      })
    } else {
      cur.lines.push(line)
    }
  }
  for (const key of [...open.keys()]) flush(key)
  return out
}

function renderConversations(db: Database.Database): SbDoc[] {
  if (!tableExists(db, 'conversation_log')) return []
  const rows = db.prepare(
    'SELECT id, agent_id, chat_id, direction, text, created_at FROM conversation_log ORDER BY agent_id, chat_id, created_at, id',
  ).all() as { id: number; agent_id: string; chat_id: string; direction: 'in' | 'out'; text: string | null; created_at: number }[]
  return renderConversationTurns(rows)
}

/**
 * Markdown sections from agents/<name>/docs and agents/<name>/research. A file
 * is split at its level-1/level-2 headings; each section is one row. Symlinks
 * are not followed (a link could point anywhere on the disk), and the walk is
 * bounded in depth, file count and file size.
 */
export function renderDocs(agentsRoot: string): SbDoc[] {
  const out: SbDoc[] = []
  let files = 0
  let agents: string[] = []
  try { agents = readdirSync(agentsRoot) } catch { return out }
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || files >= DOC_MAX_FILES) return
    let names: string[] = []
    try { names = readdirSync(dir) } catch { return }
    for (const name of names.sort()) {
      if (files >= DOC_MAX_FILES) return
      if (name.startsWith('.')) continue
      const p = join(dir, name)
      let st
      try { st = lstatSync(p) } catch { continue }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { walk(p, depth + 1); continue }
      if (!st.isFile() || !name.toLowerCase().endsWith('.md') || st.size > DOC_MAX_BYTES) continue
      files++
      let text = ''
      try { text = readFileSync(p, 'utf8') } catch { continue }
      const rel = relative(agentsRoot, p).split(sep).join('/')
      const agent = rel.split('/')[0] ?? null
      const ts = Math.floor(st.mtimeMs / 1000)
      const docTitle = firstLine(text) || name
      const sections = text.split(/\n(?=#{1,2}\s)/)
      sections.forEach((sec, i) => {
        const body = sec.trim()
        if (!body) return
        const head = firstLine(body)
        out.push({
          source_type: 'doc',
          source_id: `${rel}#${i}`,
          agent_id: agent,
          title: clip(i === 0 || head === docTitle ? docTitle : `${docTitle} · ${head}`, TITLE_MAX),
          body: clip(body, BODY_MAX),
          ts,
          link: `doc:${rel}`,
        })
      })
    }
  }
  for (const a of agents.sort()) {
    for (const sub of ['docs', 'research']) {
      const dir = join(agentsRoot, a, sub)
      try {
        const st = lstatSync(dir)
        if (st.isDirectory() && !st.isSymbolicLink()) walk(dir, 0)
      } catch { /* no such folder */ }
    }
  }
  return out
}

export function renderAllSources(db: Database.Database, agentsRoot: string): SbDoc[] {
  return [
    ...renderMemories(db),
    ...renderDailyLogs(db),
    ...renderIdeas(db),
    ...renderNotes(db),
    ...renderKanbanCards(db),
    ...renderKanbanComments(db),
    ...renderConversations(db),
    ...renderDocs(agentsRoot),
  ]
}

// ---- Sync --------------------------------------------------------------------

export interface SbSyncResult {
  inserted: number
  updated: number
  deleted: number
  unchanged: number
  ms: number
}

let lastSyncAt = 0
let lastSyncResult: SbSyncResult | null = null

export function syncSbIndex(opts: { agentsRoot?: string; db?: Database.Database } = {}): SbSyncResult {
  const db = opts.db ?? getDb()
  ensureSbSchema(db)
  const t0 = Date.now()
  const docs = renderAllSources(db, opts.agentsRoot ?? join(PROJECT_ROOT, 'agents'))
  const existing = new Map<string, { id: number; hash: string }>()
  for (const r of db.prepare('SELECT id, source_type, source_id, content_hash FROM sb_index').all() as { id: number; source_type: string; source_id: string; content_hash: string }[]) {
    existing.set(`${r.source_type}\u0000${r.source_id}`, { id: r.id, hash: r.content_hash })
  }
  const now = Math.floor(Date.now() / 1000)
  const ins = db.prepare(`INSERT INTO sb_index (source_type, source_id, agent_id, title, body, ts, link, content_hash, indexed_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  // A changed text drops the vector: it was computed from the old text.
  const upd = db.prepare(`UPDATE sb_index SET agent_id = ?, title = ?, body = ?, ts = ?, link = ?, content_hash = ?,
                          embedding = NULL, embedding_model = NULL, indexed_at = ? WHERE id = ?`)
  const del = db.prepare('DELETE FROM sb_index WHERE id = ?')
  const res: SbSyncResult = { inserted: 0, updated: 0, deleted: 0, unchanged: 0, ms: 0 }
  db.transaction(() => {
    const seen = new Set<string>()
    for (const d of docs) {
      const key = `${d.source_type}\u0000${d.source_id}`
      if (seen.has(key)) continue
      seen.add(key)
      const h = hashDoc(d)
      const cur = existing.get(key)
      if (!cur) { ins.run(d.source_type, d.source_id, d.agent_id, d.title, d.body, d.ts, d.link, h, now); res.inserted++ }
      else if (cur.hash !== h) { upd.run(d.agent_id, d.title, d.body, d.ts, d.link, h, now, cur.id); res.updated++ }
      else res.unchanged++
    }
    for (const [key, cur] of existing) {
      if (!seen.has(key)) { del.run(cur.id); res.deleted++ }
    }
    db.prepare("INSERT INTO sb_meta (key, value) VALUES ('last_sync_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(now))
  })()
  res.ms = Date.now() - t0
  lastSyncAt = Date.now()
  lastSyncResult = res
  if (res.inserted || res.updated || res.deleted) vectorCache.clear()
  return res
}

/** The lazy sync the routes call: at most once per SYNC_MIN_INTERVAL_MS, never throws. */
export function syncSbIndexIfStale(opts: { agentsRoot?: string; force?: boolean } = {}): SbSyncResult | null {
  if (!opts.force && Date.now() - lastSyncAt < SYNC_MIN_INTERVAL_MS) return null
  try {
    return syncSbIndex({ agentsRoot: opts.agentsRoot })
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'second brain: index sync failed')
    lastSyncAt = Date.now()
    return null
  }
}

// ---- Embedding pass --------------------------------------------------------

export type SbEmbedder = (text: string, kind: 'query' | 'document') => Promise<number[] | null>
let embedder: SbEmbedder = generateEmbedding

/** Test seam: swap the embedding backend (null restores the real one). */
export function setSbEmbedderForTests(fn: SbEmbedder | null): void {
  embedder = fn ?? generateEmbedding
}

let embedRunning: Promise<SbEmbedResult> | null = null

export interface SbEmbedResult { attempted: number; embedded: number; reused: number; failed: number }

/**
 * Fill the missing vectors, at most `max` rows per run, one request at a time.
 * Memory rows take the vector the memory already has (same backend, same
 * identity) and wait for it when it is not there yet. Single-flight: a second
 * call while one runs gets the running one.
 */
export function embedPendingSb(max = SB_EMBED_PASS_MAX): Promise<SbEmbedResult> {
  if (embedRunning) return embedRunning
  embedRunning = (async () => {
    const db = getDb()
    ensureSbSchema(db)
    const ident = sbEmbedIdentity()
    const rows = db.prepare(
      `SELECT id, source_type, source_id, title, body, content_hash FROM sb_index
        WHERE embedding IS NULL OR embedding_model IS NOT ? ORDER BY ts DESC LIMIT ?`,
    ).all(ident, max) as { id: number; source_type: string; source_id: string; title: string; body: string; content_hash: string }[]
    const res: SbEmbedResult = { attempted: rows.length, embedded: 0, reused: 0, failed: 0 }
    const memVec = tableExists(db, 'memories')
      ? db.prepare('SELECT embedding FROM memories WHERE id = ? AND embedding IS NOT NULL AND embedding_model = ?')
      : null
    // The write lands only if the row still holds the text that was embedded.
    const store = db.prepare('UPDATE sb_index SET embedding = ?, embedding_model = ? WHERE id = ? AND content_hash = ?')
    // A backend that is down fails every row; after a few failures in a row the
    // pass stops, and the next one (the next search) tries again.
    let failStreak = 0
    for (const r of rows) {
      if (r.source_type === 'memory' && memVec) {
        const m = memVec.get(Number(r.source_id), ident) as { embedding: string } | undefined
        let blob: Buffer | null = null
        try { blob = m ? vectorToBlob(JSON.parse(m.embedding)) : null } catch { /* unparsable: left for the memory's own re-embed */ }
        if (blob) { store.run(blob, ident, r.id, r.content_hash); res.reused++ }
        continue
      }
      const vec = await embedder(`${r.title}\n${r.body}`, 'document').catch(() => null)
      const blob = vec ? vectorToBlob(vec) : null
      if (blob) { store.run(blob, ident, r.id, r.content_hash); res.embedded++; failStreak = 0 }
      else {
        res.failed++
        if (++failStreak >= EMBED_FAIL_STREAK_STOP) break
      }
    }
    if (res.embedded || res.reused) vectorCache.clear()
    return res
  })().finally(() => { embedRunning = null })
  return embedRunning
}

// ---- Vectors ---------------------------------------------------------------

interface Vec { v: Float64Array; norm: number }

// Vectors are stored as float32 BLOBs, not JSON text as in `memories`:
// measured 2026-12-01 on a copy of the live store, the JSON form grew the
// database from 10.8 MB to 27.5 MB for 945 rows; float32 is 4 bytes a
// dimension (~3 KB a row at 768 dims). The precision loss does not move a
// cosine ranking at this scale.
export function vectorToBlob(arr: unknown): Buffer | null {
  if (!Array.isArray(arr) || !arr.length || !arr.every((x) => typeof x === 'number' && Number.isFinite(x))) return null
  return Buffer.from(Float32Array.from(arr as number[]).buffer)
}

export function blobToVector(buf: unknown): Float64Array | null {
  if (!Buffer.isBuffer(buf) || buf.byteLength === 0 || buf.byteLength % 4 !== 0) return null
  // Copy out: a Buffer from SQLite need not be 4-byte aligned for a Float32Array view.
  const f32 = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
  return Float64Array.from(f32)
}
const vectorCache = new Map<number, Vec | null>()

function loadVectors(db: Database.Database, where: string, params: unknown[]): { id: number; vec: Vec }[] {
  const rows = db.prepare(`SELECT id, embedding FROM sb_index WHERE embedding IS NOT NULL AND embedding_model = ? ${where}`)
    .all(sbEmbedIdentity(), ...params) as { id: number; embedding: Buffer }[]
  const out: { id: number; vec: Vec }[] = []
  for (const r of rows) {
    let v = vectorCache.get(r.id)
    if (v === undefined) {
      v = null
      const f = blobToVector(r.embedding)
      if (f) {
        let n = 0
        for (let i = 0; i < f.length; i++) n += f[i] * f[i]
        v = { v: f, norm: Math.sqrt(n) }
      }
      vectorCache.set(r.id, v)
    }
    if (v) out.push({ id: r.id, vec: v })
  }
  return out
}

function cosine(a: Vec, b: Vec): number {
  // A vector of another length is another model's: no score, not NaN.
  if (a.v.length !== b.v.length || !a.norm || !b.norm) return Number.NaN
  let dot = 0
  for (let i = 0; i < a.v.length; i++) dot += a.v[i] * b.v[i]
  return dot / (a.norm * b.norm)
}

// ---- Search ----------------------------------------------------------------

export interface SbSearchOptions {
  types?: SbSourceType[]
  from?: number
  to?: number
  limit?: number
}

function filterClause(opts: SbSearchOptions, alias = ''): { sql: string; params: unknown[] } {
  const p = alias ? alias + '.' : ''
  let sql = ''
  const params: unknown[] = []
  if (opts.types && opts.types.length) {
    sql += ` AND ${p}source_type IN (${opts.types.map(() => '?').join(',')})`
    params.push(...opts.types)
  }
  if (opts.from !== undefined) { sql += ` AND ${p}ts >= ?`; params.push(opts.from) }
  if (opts.to !== undefined) { sql += ` AND ${p}ts < ?`; params.push(opts.to) }
  return { sql, params }
}

function snippetOf(body: string, query: string): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  if (flat.length <= SNIPPET_MAX) return flat
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const hay = fold(flat)
  const terms = fold(query).split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 2)
  let at = -1
  for (const t of terms) { const i = hay.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i }
  const start = at < 0 ? 0 : Math.max(0, at - 80)
  const cut = flat.slice(start, start + SNIPPET_MAX)
  return (start > 0 ? '…' : '') + cut + (start + SNIPPET_MAX < flat.length ? '…' : '')
}

function ftsIds(db: Database.Database, expr: string, f: { sql: string; params: unknown[] }, limit: number): number[] {
  if (!expr) return []
  try {
    return (db.prepare(
      `SELECT s.id FROM sb_index_fts JOIN sb_index s ON s.id = sb_index_fts.rowid
        WHERE sb_index_fts MATCH ? ${f.sql} ORDER BY bm25(sb_index_fts, 3.0, 1.0) LIMIT ?`,
    ).all(expr, ...f.params, limit) as { id: number }[]).map((r) => r.id)
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'second brain: FTS query failed')
    return []
  }
}

/**
 * Hybrid search over the whole index: the keyword branch (strict, then relaxed)
 * and the vector branch fused by Reciprocal Rank Fusion, as the memory search
 * does (k = 60, equal weights). A vector-only hit must clear the same adaptive
 * floor as there (vectorSimilarityFloor over this query's scores).
 */
export async function searchSb(query: string, opts: SbSearchOptions = {}): Promise<SbSearchResult> {
  const db = getDb()
  ensureSbSchema(db)
  const limit = Math.max(1, Math.min(100, opts.limit ?? 30))
  const q = String(query || '').trim()
  if (!q) return { query: q, relaxed: false, vector_available: false, results: [] }
  const f = filterClause(opts, 's')

  let relaxed = false
  let lex = ftsIds(db, buildFtsMatchExpression(q), f, limit * 2)
  if (!lex.length) {
    lex = ftsIds(db, buildRelaxedFtsExpression(q), f, limit * 2)
    relaxed = lex.length > 0
  }
  const lexSet = new Set(lex)

  let vecRanked: { id: number; sim: number }[] = []
  let vectorAvailable = false
  const qv = await embedder(q, 'query').catch(() => null)
  if (qv && qv.length) {
    vectorAvailable = true
    const qf = Float64Array.from(qv)
    let qn = 0
    for (let i = 0; i < qf.length; i++) qn += qf[i] * qf[i]
    const qvec: Vec = { v: qf, norm: Math.sqrt(qn) }
    const scored = loadVectors(db, filterClause(opts).sql, filterClause(opts).params)
      .map(({ id, vec }) => ({ id, sim: cosine(qvec, vec) }))
      .filter((x) => Number.isFinite(x.sim))
    const floor = vectorSimilarityFloor(scored.map((x) => x.sim))
    vecRanked = scored
      .filter((x) => x.sim >= floor || lexSet.has(x.id))
      .sort((a, b) => b.sim - a.sim)
      .slice(0, limit * 2)
  }

  const score = new Map<number, number>()
  lex.forEach((id, rank) => score.set(id, (score.get(id) ?? 0) + 1 / (RRF_K + rank + 1)))
  const simById = new Map<number, number>()
  vecRanked.forEach((h, rank) => {
    score.set(h.id, (score.get(h.id) ?? 0) + 1 / (RRF_K + rank + 1))
    simById.set(h.id, h.sim)
  })
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
  const results = hydrate(db, ranked.map(([id]) => id)).map((row): SbHit => {
    const lexical = lexSet.has(row.id)
    const sim = simById.get(row.id)
    return {
      id: row.id,
      source_type: row.source_type as SbSourceType,
      source_id: row.source_id,
      agent_id: row.agent_id,
      title: row.title,
      snippet: snippetOf(row.body, q),
      ts: row.ts,
      link: row.link,
      match_kind: lexical && sim !== undefined ? 'lexical+vector' : lexical ? 'lexical' : 'vector',
      score: score.get(row.id) ?? 0,
      ...(sim !== undefined ? { similarity: Math.round(sim * 1000) / 1000 } : {}),
    }
  })
  return { query: q, relaxed, vector_available: vectorAvailable, results }
}

interface SbRow { id: number; source_type: string; source_id: string; agent_id: string | null; title: string; body: string; ts: number; link: string | null }

function hydrate(db: Database.Database, ids: number[]): SbRow[] {
  if (!ids.length) return []
  const rows = db.prepare(
    `SELECT id, source_type, source_id, agent_id, title, body, ts, link FROM sb_index WHERE id IN (${ids.map(() => '?').join(',')})`,
  ).all(...ids) as SbRow[]
  const byId = new Map(rows.map((r) => [r.id, r]))
  return ids.map((id) => byId.get(id)).filter((r): r is SbRow => !!r)
}

/** One indexed item with its full text, for the result's "open" view. */
export function getSbItem(type: SbSourceType, sourceId: string): (SbRow & { embedded: boolean }) | null {
  const db = getDb()
  ensureSbSchema(db)
  const r = db.prepare(
    'SELECT id, source_type, source_id, agent_id, title, body, ts, link, embedding IS NOT NULL AS embedded FROM sb_index WHERE source_type = ? AND source_id = ?',
  ).get(type, sourceId) as (SbRow & { embedded: number }) | undefined
  return r ? { ...r, embedded: !!r.embedded } : null
}

// ---- Related items -----------------------------------------------------------

export interface SbRelatedResult {
  /** False when the item has no vector yet (just indexed, or the backend is down): the list is empty for that reason. */
  embedded: boolean
  related: (Omit<SbHit, 'match_kind' | 'score'> & { similarity: number })[]
}

/**
 * The nearest items to one indexed item by cosine similarity, without the item
 * itself. Only rows above the adaptive floor (computed over this item's scores
 * against the whole index) come back, so a lonely item gets an empty list
 * rather than five unrelated ones.
 */
export function relatedSb(type: SbSourceType, sourceId: string, k = 5): SbRelatedResult | null {
  const db = getDb()
  ensureSbSchema(db)
  const self = db.prepare('SELECT id FROM sb_index WHERE source_type = ? AND source_id = ?').get(type, sourceId) as { id: number } | undefined
  if (!self) return null
  const all = loadVectors(db, '', [])
  const mine = all.find((x) => x.id === self.id)
  if (!mine) return { embedded: false, related: [] }
  const scored = all
    .filter((x) => x.id !== self.id)
    .map((x) => ({ id: x.id, sim: cosine(mine.vec, x.vec) }))
    .filter((x) => Number.isFinite(x.sim))
  const floor = vectorSimilarityFloor(scored.map((x) => x.sim))
  const top = scored.filter((x) => x.sim >= floor).sort((a, b) => b.sim - a.sim).slice(0, Math.max(1, Math.min(20, k)))
  const sim = new Map(top.map((x) => [x.id, x.sim]))
  return {
    embedded: true,
    related: hydrate(db, top.map((x) => x.id)).map((r) => ({
      id: r.id,
      source_type: r.source_type as SbSourceType,
      source_id: r.source_id,
      agent_id: r.agent_id,
      title: r.title,
      snippet: snippetOf(r.body, ''),
      ts: r.ts,
      link: r.link,
      similarity: Math.round((sim.get(r.id) ?? 0) * 1000) / 1000,
    })),
  }
}

// ---- Status ------------------------------------------------------------------

export interface SbStatus {
  last_sync_at: number | null
  last_sync: SbSyncResult | null
  embed_model: string
  by_type: Record<string, { total: number; embedded: number }>
}

export function sbStatus(): SbStatus {
  const db = getDb()
  ensureSbSchema(db)
  const rows = db.prepare(
    'SELECT source_type, COUNT(*) AS total, SUM(CASE WHEN embedding IS NOT NULL AND embedding_model = ? THEN 1 ELSE 0 END) AS embedded FROM sb_index GROUP BY source_type',
  ).all(sbEmbedIdentity()) as { source_type: string; total: number; embedded: number }[]
  const by_type: SbStatus['by_type'] = {}
  for (const r of rows) by_type[r.source_type] = { total: r.total, embedded: r.embedded ?? 0 }
  const meta = db.prepare("SELECT value FROM sb_meta WHERE key = 'last_sync_at'").get() as { value: string } | undefined
  return { last_sync_at: meta ? Number(meta.value) : null, last_sync: lastSyncResult, embed_model: sbEmbedIdentity(), by_type }
}

/** Tests only: forget the per-process state (sync clock, vector cache, schema flag). */
export function resetSbStateForTests(): void {
  lastSyncAt = 0
  lastSyncResult = null
  vectorCache.clear()
  schemaReadyFor = null
  embedRunning = null
}
