// Agent areas (fork-local feature): the list of fields an agent is "the agent
// of" (April: stratégia, márka, SEO, ...), shown as editable chips on the AI OS
// home page and on the agent detail page.
//
// Stored as a top-level `areas` array in agents/<name>/agent-config.json, the
// same file and the same read-modify-write path as `tagline`. Until the owner
// edits the list, it is SEEDED (read-only, nothing is written) from the
// agent's description: the comma-separated part after the first colon of the
// CLAUDE.md lead line ("Marketing-részleg: stratégia, márka, SEO"). Once the
// key exists it wins, and an empty array is a valid explicit value ("none").
// CLAUDE.md is never written: it is the agent's prompt.
//
// Kept in its own file so the upstream agent-config.ts and routes/agents.ts
// carry only a few inserted lines (smaller weekly upstream merges).
import { join } from 'node:path'
import { agentDir, readFileOr, readJsonObjectForWrite } from './agent-config.js'
import { atomicWriteFileSync } from './atomic-write.js'

export const AGENT_AREA_MAX_LEN = 60
export const AGENT_AREAS_MAX = 40
// A seeded item longer than this is a sentence, not an area name.
const SEED_ITEM_MAX_LEN = 40
// extractDescriptionFromClaudeMd / packageDescription cut at 200 characters.
const DESCRIPTION_CUT = 200

/** Trim, collapse inner whitespace, drop empty / non-string items, dedupe
 *  case-insensitively (first spelling wins), cap each item and the count. */
export function cleanAreas(input: readonly unknown[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of input) {
    if (typeof raw !== 'string') continue
    const item = Array.from(raw.replace(/\s+/g, ' ').trim()).slice(0, AGENT_AREA_MAX_LEN).join('').trim()
    if (!item) continue
    const key = item.toLocaleLowerCase('hu')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
    if (out.length >= AGENT_AREAS_MAX) break
  }
  return out
}

/** The seed list from a description: the comma-separated part after the first
 *  colon. A description that is a sentence rather than a list (a parenthesis,
 *  a sentence break, or an item longer than SEED_ITEM_MAX_LEN) seeds nothing:
 *  a half-sentence chip is worse than an empty list the owner can fill. */
export function seedAreasFromDescription(description: string): string[] {
  const desc = String(description || '').split('\n')[0].trim()
  const colon = desc.indexOf(':')
  if (colon < 0) return []
  const tail = desc.slice(colon + 1).trim().replace(/[.;]+$/, '')
  if (!tail || /[()[\]]|[.!?;]\s/.test(tail)) return []
  let items = tail.split(',').map((s) => s.trim())
  // A description cut at the length cap ends in a half word: drop that item.
  if (Array.from(desc).length >= DESCRIPTION_CUT && items.length > 1) items = items.slice(0, -1)
  if (items.some((s) => s.length > SEED_ITEM_MAX_LEN)) return []
  return cleanAreas(items)
}

function configPath(name: string): string {
  return join(agentDir(name), 'agent-config.json')
}

/** The stored list when the key is an array, else the seed from `description`. */
export function readAgentAreas(name: string, description = ''): string[] {
  try {
    const config = JSON.parse(readFileOr(configPath(name), '{}'))
    if (config && Array.isArray(config.areas)) return cleanAreas(config.areas)
  } catch { /* unreadable config: fall back to the seed */ }
  return seedAreasFromDescription(description)
}

/** Writes the cleaned list (an empty list is stored as []) and returns it. */
export function writeAgentAreas(name: string, areas: readonly unknown[]): string[] {
  const path = configPath(name)
  const config = readJsonObjectForWrite(path)
  const clean = cleanAreas(areas)
  config.areas = clean
  atomicWriteFileSync(path, JSON.stringify(config, null, 2))
  return clean
}

/** Validates a PUT body: {areas: string[]}. Returns the list or an error text. */
export function parseAreasBody(body: unknown): { areas: string[] } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Body must be a JSON object' }
  const areas = (body as { areas?: unknown }).areas
  if (!Array.isArray(areas)) return { error: 'areas must be an array of strings' }
  if (!areas.every((a) => typeof a === 'string')) return { error: 'areas must be an array of strings' }
  if (areas.length > AGENT_AREAS_MAX) return { error: `areas: at most ${AGENT_AREAS_MAX} items` }
  if (areas.some((a) => Array.from((a as string).trim()).length > AGENT_AREA_MAX_LEN)) return { error: `areas: an item is longer than ${AGENT_AREA_MAX_LEN} characters` }
  return { areas: areas as string[] }
}
