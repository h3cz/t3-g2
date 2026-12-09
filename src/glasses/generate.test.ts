import { describe, expect, it } from 'vitest'
import { emptyLive, type ThreadLive } from '../t3/activity'
import type { ServerConfig } from '../t3/serverConfig'
import { codexModel, generatedOf, generatePrompt, GLASSES_MODE_TEXT, pickGenerateMachine } from './generate'

const at = '2026-12-05T10:00:00.000Z'
const live = (reply: string | null, patch: Partial<ThreadLive> = {}): ThreadLive => ({
  ...emptyLive(),
  sequence: 2,
  messages: [
    { id: 'u', role: 'user', text: 'brief', streaming: false, createdAt: at },
    ...(reply === null ? [] : [{ id: 'a', role: 'assistant' as const, text: reply, streaming: false, createdAt: at }]),
  ],
  ...patch,
})

describe('the generate prompt', () => {
  it('asks for the image tool, a PNG under ./generated/ and one markdown link, with an SVG fallback', () => {
    const text = generatePrompt(false)
    expect(text).toContain('image_generation')
    expect(text).toContain('./generated/')
    expect(text).toMatch(/!\[[^\]]*\]\(generated\/[\w-]+\.png\)/)
    expect(text).toContain('./generated/<name>.svg')
    expect(text).not.toContain(GLASSES_MODE_TEXT)
  })

  it('adds Glasses mode (black, thick bright lines, 2:1, high contrast) when on, and the voice instructions first', () => {
    const text = generatePrompt(true, 'VOICE')
    expect(text.startsWith('VOICE')).toBe(true)
    expect(text).toContain(GLASSES_MODE_TEXT)
    expect(GLASSES_MODE_TEXT).toMatch(/black background/i)
    expect(GLASSES_MODE_TEXT).toMatch(/thick, bright/i)
    expect(GLASSES_MODE_TEXT).toContain('2:1')
    expect(GLASSES_MODE_TEXT).toMatch(/high-contrast/i)
  })
})

describe('the model it generates with', () => {
  const config = (models: Array<[string, string, string]>, def?: [string, string]): ServerConfig => ({
    models: models.map(([instanceId, provider, slug]) => ({ instanceId, provider, slug, name: slug })),
    defaultModel: def ? { instanceId: def[0], model: def[1] } : null,
    defaultRuntimeMode: null, defaultTheme: '', defaultAppearance: '',
  })

  it('is a Codex model: the default when it is one, else the first', () => {
    expect(codexModel(config([['claudeAgent', 'Claude', 'opus'], ['codex', 'Codex', 'a'], ['codex', 'Codex', 'b']], ['codex', 'b']))).toEqual({ instanceId: 'codex', model: 'b' })
    expect(codexModel(config([['claudeAgent', 'Claude', 'opus'], ['codex', 'Codex', 'a']], ['claudeAgent', 'opus']))).toEqual({ instanceId: 'codex', model: 'a' })
  })

  it('is none without a Codex model or a config', () => {
    expect(codexModel(config([['claudeAgent', 'Claude', 'opus']]))).toBeNull()
    expect(codexModel(null)).toBeNull()
  })
})

describe('the machine it runs on', () => {
  const m = (id: string, label: string, canOperate = true) => ({ id, label, canOperate })

  it('is the one set, while it is paired', () => {
    expect(pickGenerateMachine([m('a', 'Laptop'), m('b', 'Desk')], 'b', 'a')).toBe('b')
  })

  it('Auto: the only machine, else a NAS/server, else the current one', () => {
    expect(pickGenerateMachine([m('a', 'Laptop')], '', null)).toBe('a')
    expect(pickGenerateMachine([m('a', 'Laptop'), m('n', 'NAS')], '', 'a')).toBe('n')
    expect(pickGenerateMachine([m('a', 'Laptop'), m('n', 'Home NAS')], '', 'a')).toBe('n')
    expect(pickGenerateMachine([m('a', 'Laptop'), m('d', 'Desk')], '', 'd')).toBe('d')
    expect(pickGenerateMachine([m('a', 'Laptop'), m('d', 'Desk')], 'gone', 'a')).toBe('a')
  })

  it('Auto passes over a read-only NAS, and prefers one that can operate when nothing is current', () => {
    expect(pickGenerateMachine([m('a', 'Laptop'), m('n', 'NAS', false)], '', 'a')).toBe('a')
    expect(pickGenerateMachine([m('r', 'Viewer', false), m('d', 'Desk')], '', null)).toBe('d')
    expect(pickGenerateMachine([], '', null)).toBeNull()
  })
})

describe('reading the reply', () => {
  it('a finished reply linking a picture is done, even before the thread is in the feed', () => {
    const state = generatedOf(live('Done.\n\n![harbor](generated/harbor.png)'), null)
    expect(state).toMatchObject({ state: 'done' })
    expect(state.state === 'done' && state.media.map(m => m.source)).toEqual([{ type: 'path', path: 'generated/harbor.png' }])
  })

  it('waits while streaming, running a step, busy, or before any reply', () => {
    expect(generatedOf(live(null), false)).toEqual({ state: 'waiting' })
    expect(generatedOf(live('![x](generated/x.png)', { messages: [{ id: 'a', role: 'assistant', text: '![x](generated/x.png)', streaming: true, createdAt: at }] }), false)).toEqual({ state: 'waiting' })
    expect(generatedOf(live('![x](generated/x.png)', { steps: [{ id: 's', label: '$ cp', status: 'running', ordinal: 1 }] }), false)).toEqual({ state: 'waiting' })
    expect(generatedOf(live('![x](generated/x.png)'), true)).toEqual({ state: 'waiting' })
  })

  it('a reply without a picture is only final once the thread is known to be idle', () => {
    expect(generatedOf(live('Let me make that.'), null)).toEqual({ state: 'waiting' })
    expect(generatedOf(live('I cannot.'), false)).toEqual({ state: 'done', media: [], text: 'I cannot.' })
  })

  it('a link to another site is not a picture it made', () => {
    expect(generatedOf(live('![x](https://example.com/x.png)'), false)).toMatchObject({ state: 'done', media: [] })
  })

  it('an open request is blocked', () => {
    expect(generatedOf(live(null, { requests: [{ kind: 'approval', requestId: '1', itemId: 'i', what: 'Write?', detail: '', options: [] }] }), null)).toEqual({ state: 'blocked' })
  })
})
