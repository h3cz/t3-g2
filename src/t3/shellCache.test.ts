import { describe, expect, it } from 'vitest'
import { deserializeShell, serializeShell, shellCacheKey } from './shellCache'
import { fromSnapshot } from './shellStore'
import type { ThreadShell } from './types'

const ORIGIN = 'https://mac.tail.ts.net'

function makeThread(id: string, updatedAt = '2026-01-01T00:00:00.000Z', extra: Partial<ThreadShell> = {}): ThreadShell {
  return {
    id, projectId: 'p', title: id, status: 'idle',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt, archivedAt: null, deletedAt: null,
    pendingRuntimeRequest: { kind: 'approval', prompt: 'very long content'.repeat(100) },
    lineage: {},
    ...extra,
  }
}

describe('shellCacheKey', () => {
  it('prefixes the machine id', () => {
    expect(shellCacheKey('env-abc')).toBe('t3g2.sc.env-abc')
  })
})

describe('serializeShell / deserializeShell round-trip', () => {
  it('restores threads and projects', () => {
    const state = fromSnapshot({
      threads: [makeThread('t1'), makeThread('t2')],
      projects: [{ id: 'p1', title: 'App' }],
    })
    const raw = serializeShell(state, ORIGIN)
    const result = deserializeShell(raw, ORIGIN)
    expect(result).not.toBeNull()
    expect(result!.threads).toHaveLength(2)
    expect(result!.projects).toHaveLength(1)
    expect(result!.projects[0].title).toBe('App')
  })

  it('strips pendingRuntimeRequest before saving (large field)', () => {
    const state = fromSnapshot({
      threads: [makeThread('t1')],
      projects: [],
    })
    const raw = serializeShell(state, ORIGIN)
    const parsed = JSON.parse(raw)
    // The serialised thread must not carry the large field.
    expect(parsed.threads[0].pendingRuntimeRequest).toBeUndefined()
  })

  it('restores pendingRuntimeRequest as null so callers can use the snapshot directly', () => {
    const state = fromSnapshot({ threads: [makeThread('t1')], projects: [] })
    const raw = serializeShell(state, ORIGIN)
    const result = deserializeShell(raw, ORIGIN)
    expect((result!.threads[0] as ThreadShell).pendingRuntimeRequest).toBeNull()
  })
})

describe('cap at 200 threads', () => {
  it('keeps at most 200 threads, selecting the most-recently-updated ones', () => {
    const threads = Array.from({ length: 250 }, (_, i) => {
      // Threads 200-249 have higher timestamps (more recent).
      const ts = new Date(Date.now() + i * 1000).toISOString()
      return makeThread(`t${i}`, ts)
    })
    const state = fromSnapshot({ threads, projects: [] })
    const raw = serializeShell(state, ORIGIN)
    const result = deserializeShell(raw, ORIGIN)
    expect(result!.threads).toHaveLength(200)
    // The 200 newest (indices 50-249) should be kept, not the 50 oldest.
    const ids = new Set(result!.threads.map((t: ThreadShell) => t.id))
    for (let i = 50; i < 250; i++) expect(ids.has(`t${i}`)).toBe(true)
    for (let i = 0; i < 50; i++) expect(ids.has(`t${i}`)).toBe(false)
  })
})

describe('origin validation', () => {
  it('returns null when the stored origin does not match the session origin', () => {
    const state = fromSnapshot({ threads: [makeThread('t1')], projects: [] })
    const raw = serializeShell(state, ORIGIN)
    expect(deserializeShell(raw, 'https://other.tail.ts.net')).toBeNull()
  })

  it('returns null for null input', () => {
    expect(deserializeShell(null, ORIGIN)).toBeNull()
  })

  it('returns null for malformed JSON', () => {
    expect(deserializeShell('not json', ORIGIN)).toBeNull()
  })

  it('returns null when threads is not an array', () => {
    const payload = JSON.stringify({ origin: ORIGIN, threads: null, projects: [] })
    expect(deserializeShell(payload, ORIGIN)).toBeNull()
  })
})
