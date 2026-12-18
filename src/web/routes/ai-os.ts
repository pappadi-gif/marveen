import { join } from 'node:path'
import { serveFile } from '../http-helpers.js'
import type { RouteContext } from './types.js'

// AI OS home page (fork-local feature): the static assets of the "AI OS"
// landing page live in web/ai-os/ and are served from here, so the upstream
// static route (static.ts, a strict allowlist) stays untouched. The page itself
// reads existing dashboard APIs (/api/overview, /api/kanban, /api/approvals,
// /api/kanban-projects/summary, /api/daily-log, /api/agents). Its search panel
// (second-brain.js) reads /api/sb/*, which lives in routes/second-brain.ts.
//
// Allowlist, not a directory mount: only these exact URLs map to files, so no
// path from the request ever reaches the filesystem (no traversal surface).
export const AI_OS_ASSETS: Readonly<Record<string, string>> = Object.freeze({
  '/ai-os/ai-os.js': 'ai-os.js',
  '/ai-os/ai-os.css': 'ai-os.css',
  '/ai-os/agent-areas.js': 'agent-areas.js',
  // "Nem válaszol?" menu on the agent cards and the agent detail page.
  '/ai-os/agent-unstick.js': 'agent-unstick.js',
  // Second brain search panel (stage 1), loaded by ai-os.js on demand.
  '/ai-os/second-brain.js': 'second-brain.js',
})

export function aiOsAssetFile(path: string): string | null {
  return Object.prototype.hasOwnProperty.call(AI_OS_ASSETS, path) ? AI_OS_ASSETS[path] : null
}

export async function tryHandleAiOs(ctx: RouteContext, webDir: string): Promise<boolean> {
  const { req, res, path, method } = ctx
  if (!path.startsWith('/ai-os/')) return false
  const file = aiOsAssetFile(path)
  if (!file || (method !== 'GET' && method !== 'HEAD')) {
    res.writeHead(404)
    res.end('Not found')
    return true
  }
  // No max-age: these URLs are not versioned, so serveFile's default
  // (no-cache + ETag revalidation) keeps the browser in step with the file.
  serveFile(req, res, join(webDir, 'ai-os', file))
  return true
}
