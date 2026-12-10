import type { ShellState } from './shellStore'
import type { ShellSnapshot } from './types'

/** Storage key for a machine's cached shell. Keyed by id only; origin is validated inside the value. */
export const shellCacheKey = (machineId: string): string => `t3g2.sc.${machineId}`

const MAX_THREADS = 200

interface CachedPayload {
  /** The session origin the cache was written for — guards against re-paired machines. */
  origin: string
  threads: Array<Record<string, unknown>>
  projects: Array<{ id: string; title: string }>
}

/**
 * Serialises the current shell into a compact JSON string, capping at MAX_THREADS (most-recently-
 * updated first) and stripping `pendingRuntimeRequest` (arbitrary JSON that can be large).
 */
export function serializeShell(state: ShellState, origin: string): string {
  const threads = [...state.threads.values()]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_THREADS)
    .map(({ pendingRuntimeRequest: _, ...rest }) => rest as Record<string, unknown>)
  const projects = [...state.projects.values()]
  const payload: CachedPayload = { origin, threads, projects }
  return JSON.stringify(payload)
}

/**
 * Deserialises a cached shell. Returns null when the payload is absent, malformed, or was written
 * for a different origin (protects against showing stale data after re-pairing).
 */
export function deserializeShell(raw: string | null, sessionOrigin: string): ShellSnapshot | null {
  if (!raw) return null
  try {
    const cached = JSON.parse(raw) as Partial<CachedPayload>
    if (cached.origin !== sessionOrigin || !Array.isArray(cached.threads) || !Array.isArray(cached.projects ?? [])) return null
    // Restore the stripped field so callers can use the result directly with fromSnapshot().
    const threads = cached.threads.map(t => ({ pendingRuntimeRequest: null, ...t }))
    return { threads: threads as never, projects: (cached.projects ?? []) as never }
  } catch {
    return null
  }
}
