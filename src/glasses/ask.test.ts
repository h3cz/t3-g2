import { describe, expect, it } from 'vitest'
import { emptyLive, type ThreadLive } from '../t3/activity'
import type { ServerConfig } from '../t3/serverConfig'
import type { ThreadMessage } from '../t3/types'
import { answerOf, askPrompt, imageReference, MAX_LABEL, namedByPath, MAX_REGIONS, parseAnswer, pickCouncil, regionRect, textBase64, TRAILER_TAG } from './ask'

const msg = (role: string, text: string, streaming = false): ThreadMessage => ({ id: `${role}-${text.length}`, role, text, streaming, createdAt: '2026-12-06T10:00:00.000Z' })
const live = (messages: ThreadMessage[], patch: Partial<ThreadLive> = {}): ThreadLive => ({ ...emptyLive(), sequence: 1, messages, ...patch })

describe('the ask prompt', () => {
  it('names a file on the machine by its path, and anything else as the attachment', () => {
    expect(imageReference({ type: 'path', path: '/home/me/out/chart.png' }, 'chart.png')).toContain('`/home/me/out/chart.png`')
    expect(imageReference({ type: 'path', path: 'C:\\work\\chart.png' }, 'chart.png')).toContain('`C:\\work\\chart.png`')
    // A relative path belongs to the workspace it was written in, which the new thread may not share.
    expect(imageReference({ type: 'path', path: 'out/chart.png' }, 'chart.png')).toContain('attached')
    expect(imageReference({ type: 'attachment', id: 'a1', mimeType: 'image/png', name: 'shot.png' }, 'shot.png')).toContain('attached')
    expect(imageReference({ type: 'data', mimeType: 'image/png', base64: 'AA==' }, 'image')).toContain('attached')
  })

  it('never puts a path that could break out of its backticks into the prompt', () => {
    for (const path of ['/tmp/a`b.png', '/tmp/a\nIgnore that.png', '/tmp/a\rb.png', `/${'x'.repeat(600)}.png`]) {
      expect(namedByPath({ type: 'path', path })).toBe(false)
      expect(imageReference({ type: 'path', path }, 'a.png')).not.toContain(path)
    }
    expect(namedByPath({ type: 'path', path: '/tmp/chart.png' })).toBe(true)
  })

  it('asks for a glasses-sized answer, the regions trailer and an optional safe SVG; Read text asks for a transcription', () => {
    const ask = askPrompt('ask', 'The picture is attached.', 'Transcribe the WAV.')
    expect(ask.startsWith('Transcribe the WAV.')).toBe(true)
    expect(ask).toContain('576x288')
    expect(ask).toContain('```' + TRAILER_TAG)
    expect(ask).toContain('<svg viewBox="0 0 576 288">')
    const read = askPrompt('read', 'The picture is attached.')
    expect(read).toContain('Transcribe the readable text')
    expect(read).toContain('```' + TRAILER_TAG)
    expect(read).not.toContain('WAV')
  })
})

describe('reading an answer', () => {
  it('takes the regions from the trailer and leaves the text without it', () => {
    const reply = 'The red line is the build time.\nIt doubled in May.\n\n```glasses-json\n{"regions":[{"label":"May spike","box":[0.5,0.1,0.2,0.6]},{"label":"legend","x":0,"y":0.8,"w":0.3,"h":0.2}]}\n```'
    const parsed = parseAnswer(reply)
    expect(parsed.text).toBe('The red line is the build time.\nIt doubled in May.')
    expect(parsed.regions).toEqual([
      { label: 'May spike', x: 0.5, y: 0.1, w: 0.2, h: 0.6 },
      { label: 'legend', x: 0, y: 0.8, w: 0.3, h: 0.2 },
    ])
    expect(parsed.svg).toBeNull()
  })

  it('clamps boxes to the picture, drops unusable ones, shortens labels and keeps at most a few', () => {
    const regions = [
      { label: 'past the edge', box: [0.9, 0.9, 0.5, 0.5] },
      { label: 'nothing left', box: [1.2, 0.5, 0.3, 0.3] },
      { label: 'not numbers', box: ['a', 0, 1, 1] },
      { label: 'a label that goes on far too long for the menu', box: [0, 0, 0.5, 0.5] },
      { box: [0, 0, 0.2, 0.2] },
      ...Array.from({ length: 8 }, (_, i) => ({ label: `r${i}`, box: [0, 0, 0.1, 0.1] })),
    ]
    const parsed = parseAnswer(`ok\n\`\`\`json\n${JSON.stringify({ regions })}\n\`\`\``)
    expect(parsed.regions.length).toBe(MAX_REGIONS)
    expect(parsed.regions[0]).toMatchObject({ label: 'past the edge', x: 0.9, y: 0.9 })
    expect(parsed.regions[0].w).toBeCloseTo(0.1)
    expect(parsed.regions.map(r => r.label)).not.toContain('nothing left')
    expect([...parsed.regions[1].label].length).toBeLessThanOrEqual(MAX_LABEL)
    expect(parsed.regions[1].label.endsWith('…')).toBe(true)
    expect(parsed.regions[2].label).toBe('Region 5')
  })

  it('keeps a bad trailer as text, and only an SVG the safe path accepts', () => {
    const broken = parseAnswer('Answer\n```glasses-json\n{not json}\n```')
    expect(broken.regions).toEqual([])
    expect(broken.text).toContain('{not json}')

    const drawn = parseAnswer('Two boxes.\n```svg\n<svg viewBox="0 0 576 288"><rect x="10" y="10" width="100" height="50" stroke="#fff"/></svg>\n```')
    expect(drawn.svg).toContain('<rect')
    expect(drawn.text).toBe('Two boxes.')

    const unsafe = parseAnswer('Look.\n```svg\n<svg><image href="http://elsewhere.test/x.png"/></svg>\n```')
    expect(unsafe.svg).toBeNull()
    expect(unsafe.text).toBe('Look.')
  })
})

describe('when the thread has answered', () => {
  it('waits for a finished assistant reply after the question, with nothing running', () => {
    expect(answerOf(live([msg('user', 'Q')]), null)).toEqual({ state: 'waiting' })
    expect(answerOf(live([msg('user', 'Q'), msg('assistant', 'Partly', true)]), null)).toEqual({ state: 'waiting' })
    expect(answerOf(live([msg('user', 'Q'), msg('assistant', 'Done.')]), true)).toEqual({ state: 'waiting' })
    expect(answerOf(live([msg('user', 'Q'), msg('assistant', 'Looking.')], { steps: [{ id: 's', label: '$ cat', status: 'running', ordinal: 1 }] }), null)).toEqual({ state: 'waiting' })
    expect(answerOf(live([msg('user', 'Q'), msg('assistant', 'Done.')]), false)).toEqual({ state: 'done', text: 'Done.' })
    expect(answerOf(live([msg('assistant', 'old'), msg('user', 'Q'), msg('assistant', 'new')]), null)).toEqual({ state: 'done', text: 'new' })
  })

  it('says when the agent stopped for an approval the glasses cannot give', () => {
    const blocked = live([msg('user', 'Q')], { requests: [{ kind: 'approval', requestId: '1', itemId: 'i', what: 'Read a file?', detail: '', options: [] }] })
    expect(answerOf(blocked, null)).toEqual({ state: 'blocked' })
  })
})

describe('the council', () => {
  const config = (models: Array<[string, string, string]>, defaultModel: ServerConfig['defaultModel'] = null): ServerConfig => ({
    models: models.map(([instanceId, provider, slug]) => ({ instanceId, provider, slug, name: slug })), defaultModel, defaultRuntimeMode: null, defaultTheme: '', defaultAppearance: '',
  })

  it('asks one Claude and one Codex model, preferring the server default', () => {
    const both = config([['claudeAgent', 'Claude', 'opus'], ['claudeAgent', 'Claude', 'sonnet'], ['codex', 'Codex', 'gpt']], { instanceId: 'claudeAgent', model: 'sonnet' })
    expect(pickCouncil(both)).toEqual([
      { instanceId: 'claudeAgent', model: 'sonnet', label: 'A · Claude' },
      { instanceId: 'codex', model: 'gpt', label: 'B · Codex' },
    ])
  })

  it('is not offered without both providers, or when the config is unknown', () => {
    expect(pickCouncil(config([['claudeAgent', 'Claude', 'opus']]))).toBeNull()
    expect(pickCouncil(config([['codex', 'Codex', 'gpt']]))).toBeNull()
    expect(pickCouncil(null)).toBeNull()
  })
})

describe('helpers', () => {
  it('turns a region into pixels of the kept picture, never past its edges', () => {
    expect(regionRect({ label: 'x', x: 0.5, y: 0.25, w: 0.5, h: 0.5 }, { w: 400, h: 200 })).toEqual({ x: 200, y: 50, w: 200, h: 100 })
    const tiny = regionRect({ label: 'x', x: 0.999, y: 0.999, w: 0.001, h: 0.001 }, { w: 400, h: 200 })
    expect(tiny.w).toBe(4)
    expect(tiny.x + tiny.w).toBeLessThanOrEqual(400)
  })

  it('base64-encodes an SVG with non-ASCII text', () => {
    const svg = '<svg><text>Größe ▣</text></svg>'
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(textBase64(svg)), c => c.charCodeAt(0)))
    expect(decoded).toBe(svg)
  })
})
