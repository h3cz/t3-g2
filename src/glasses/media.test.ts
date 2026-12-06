import { describe, expect, it } from 'vitest'
import type { ThreadMessage } from '../t3/types'
import { htmlOutline, mediaLine, mediaOf, stripImages } from './media'
import { chatView } from './screens'

const msg = (text: string, extra: Partial<ThreadMessage> = {}): ThreadMessage =>
  ({ id: 'm1', role: 'assistant', text, streaming: false, createdAt: '2026-12-05T10:00:00.000Z', ...extra })

describe('finding pictures in a reply', () => {
  it('reads image attachments and HTML attachments, and ignores other files', () => {
    const found = mediaOf(msg('done', {
      attachments: [
        { type: 'image', id: 'a1', name: 'shot.png', mimeType: 'image/png', sizeBytes: 1200 },
        { type: 'file', id: 'a2', name: 'report.html', mimeType: 'text/html' },
        { type: 'file', id: 'a3', name: 'notes.txt', mimeType: 'text/plain' },
      ],
    }))
    expect(found.map(f => [f.kind, f.name])).toEqual([['image', 'shot.png'], ['html', 'report.html']])
    expect(found[0].source).toEqual({ type: 'attachment', id: 'a1', mimeType: 'image/png', name: 'shot.png', sizeBytes: 1200 })
  })

  it('reads markdown images: server paths, the <...> form T3 writes, and data URIs', () => {
    const found = mediaOf(msg('a ![Login page](/home/me/shots/login.png) b ![](<C:/Users/me/My Shots/x%23.png>) c ![dot](data:image/png;base64,iVBORw0KGgo=)'))
    expect(found.map(f => f.source)).toEqual([
      { type: 'path', path: '/home/me/shots/login.png' },
      { type: 'path', path: 'C:/Users/me/My Shots/x#.png' },
      { type: 'data', mimeType: 'image/png', base64: 'iVBORw0KGgo=' },
    ])
    expect(found.map(f => f.name)).toEqual(['Login page', 'x#.png', 'dot'])
  })

  it('keeps Windows backslash paths exactly as written, including a `\.` that markdown would treat as an escape', () => {
    // The two paths from a real reply on a Windows machine; the second sits in the thread's own folder.
    const text = '![Home lab diagram](C:\\Users\\jrlop\\Pictures\\homelab\\homelab-diagram.png)\n' +
      '![Home lab diagram](C:\\Users\\jrlop\\.t3\\scratch\\2026-11-13-can-you-check-my-network-6c710709\\homelab-diagram.png)\n' +
      '![](<C:\\My Shots\\a b.png>) ![](out\\chart.png) ![](\\\\nas\\share\\x.png)'
    expect(mediaOf(msg(text)).map(f => [f.kind, f.name, f.source])).toEqual([
      ['image', 'Home lab diagram', { type: 'path', path: 'C:\\Users\\jrlop\\Pictures\\homelab\\homelab-diagram.png' }],
      ['image', 'Home lab diagram', { type: 'path', path: 'C:\\Users\\jrlop\\.t3\\scratch\\2026-11-13-can-you-check-my-network-6c710709\\homelab-diagram.png' }],
      ['image', 'a b.png', { type: 'path', path: 'C:\\My Shots\\a b.png' }],
      ['image', 'chart.png', { type: 'path', path: 'out\\chart.png' }],
      ['external', 'image', { type: 'external' }],
    ])
  })

  it('marks images on other hosts as external, so they are never fetched', () => {
    for (const target of ['https://cdn.example/a.png', 'http://192.168.1.2/a.png', 'ftp://x/a.png', 'javascript:alert(1)']) {
      expect(mediaOf(msg(`![a](${target})`))[0]).toMatchObject({ kind: 'external', source: { type: 'external' } })
    }
  })

  it('a file: URL, a protocol-relative URL or a network share is external too: nothing is signed for it', () => {
    for (const target of ['file:///etc/passwd', 'file://host/share/a.png', 'FILE:/x.png', '//evil.example/a.png', '\\\\server\\share\\a.png', '%2F%2Fevil.example/a.png']) {
      expect(mediaOf(msg(`![a](${target})`))[0], target).toMatchObject({ kind: 'external', source: { type: 'external' } })
    }
  })

  it('keys name the message and the file, so the same id in another message or a changed path is a new key', () => {
    const att = { type: 'image' as const, id: 'a1', name: 'shot.png', mimeType: 'image/png' }
    const k = (m: ThreadMessage) => mediaOf(m).map(f => f.key)
    expect(k(msg('x', { id: 'm1', attachments: [att] }))).not.toEqual(k(msg('x', { id: 'm2', attachments: [att] })))
    expect(k(msg('![a](/one.png)'))).not.toEqual(k(msg('![a](/two.png)')))
    expect(k(msg('![a](data:image/png;base64,AAAA)'))).not.toEqual(k(msg('![a](data:image/png;base64,AAAB)')))
    expect(k(msg('![a](/one.png)'))).toEqual(k(msg('![a](/one.png)')))
  })

  it('only looks at replies from the agent', () => {
    expect(mediaOf(msg('![a](/x.png)', { role: 'user' }))).toEqual([])
  })

  it('takes markdown images out of the text', () => {
    expect(stripImages('Before\n\n![a](/x.png)\n\nAfter')).toBe('Before\n\nAfter')
  })
})

describe('in the chat', () => {
  it('each picture gets its own line after the reply, and its line number is known', () => {
    const view = chatView([
      msg('Look at this:\n![chart](/tmp/chart.png)', { id: 'm1' }),
      msg('And the render', { id: 'm2', attachments: [{ type: 'file', id: 'h', name: 'page.html', mimeType: 'text/html' }] }),
    ], 556, 20, () => undefined, true)
    expect(view.lines).toEqual(['Look at this:', '▣ image: chart', '', 'And the render', '▣ HTML: page.html'])
    expect(view.media.map(m => m.line)).toEqual([1, 4])
    expect(view.lines.join('\n')).not.toContain('/tmp/chart.png')
  })

  it('a reply that is only a picture still shows its line', () => {
    const view = chatView([msg('', { attachments: [{ type: 'image', id: 'a', name: 'a.png', mimeType: 'image/png' }] })])
    expect(view.lines).toEqual(['▣ image: a.png'])
  })

  it('labels each kind', () => {
    expect(mediaLine({ key: 'k', kind: 'external', name: 'logo', source: { type: 'external' } })).toBe('▣ image (link, open on phone): logo')
  })
})

describe('HTML outline', () => {
  it('keeps the title, headings, paragraphs, list items and table rows, in order', () => {
    const html = `<!doctype html><html><head><title>Q3 report</title><style>h1{color:red}</style></head>
      <body><h1>Revenue</h1><p>Up <b>12%</b> &amp; rising&hellip;</p>
      <ul><li>EU</li><li>US</li></ul>
      <table><tr><th>Region</th><th>Sales</th></tr><tr><td>EU</td><td>4</td></tr></table></body></html>`
    expect(htmlOutline(html)).toEqual(['# Q3 report', '# Revenue', 'Up 12% & rising…', '· EU', '· US', 'Region │ Sales', 'EU │ 4'])
  })

  it('drops scripts, styles, frames and comments', () => {
    const lines = htmlOutline('<p>ok</p><script>steal()</script><!-- <p>hidden</p> --><iframe src="x"><p>no</p></iframe><noscript><p>nope</p></noscript>')
    expect(lines).toEqual(['ok'])
  })

  it('falls back to the plain text, and is empty when there is none', () => {
    expect(htmlOutline('<div>just a <span>div</span></div>')).toEqual(['just a div'])
    expect(htmlOutline('<canvas></canvas><script>draw()</script>')).toEqual([])
  })

  it('decodes numeric entities', () => {
    expect(htmlOutline('<p>&#169; &#x2713;</p>')).toEqual(['© ✓'])
  })
})
