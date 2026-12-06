import { describe, expect, it } from 'vitest'
import type { ThreadMessage } from '../t3/types'
import { DEFAULT_QUICK_REPLIES } from '../settings'
import { latestSettledAssistant, MAX_SMART, SMART_MARK, smartLabel, smartReplies } from './smartReplies'

const bytes = (s: string) => new TextEncoder().encode(s).length
/** The menu labels without the suggestion mark. */
const labels = (text: string, fixed: readonly string[] = []) => smartReplies(text, fixed).map(r => r.label.slice(SMART_MARK.length))
const texts = (text: string) => smartReplies(text).map(r => r.text)

describe('choice questions: "A, B, or C?"', () => {
  it.each([
    ['Themes: glasses look, phone colours, or both?', ['Glasses look', 'Phone colours', 'Both']],
    ['I can theme either side.\n\nThemes: glasses look, phone colours, or both?', ['Glasses look', 'Phone colours', 'Both']],
    ['Should I use Postgres or SQLite?', ['Postgres', 'SQLite']],
    ['Which do you prefer: tabs, spaces, or whatever the repo uses?', ['Tabs', 'Spaces', 'Whatever the repo uses']],
    ['Do you want me to open a PR, or keep going on the branch?', ['Open a PR', 'Keep going on the branch']],
    ['Want me to fix the flaky test now or after the release?', ['Fix the flaky test now', 'After the release']],
    ['Ship it as is, or add the e2e test first?', ['Ship it as is', 'Add the e2e test first']],
    ['The build is green. So, merge now or wait for review?', ['Merge now', 'Wait for review']],
    ['Is it the phone app or the glasses that crashes?', ['The phone app', 'The glasses that crashes']],
    ['Dark mode: auto / always / never?', null],
    ['Should the timeout be 5 s, 10 s, or 30 s?', ['5 s', '10 s', '30 s']],
    ['I fixed the bug and updated the tests, should I commit or push?', ['Commit', 'Push']],
    ['Release now or tomorrow, or something else?', ['Release now', 'Tomorrow']],
  ])('%s', (text, expected) => {
    if (expected) expect(labels(text)).toEqual(expected)
    else expect(smartReplies(text).every(r => r.kind !== 'choice')).toBe(true)
  })

  it('sends the alternative itself', () => {
    expect(texts('Themes: glasses look, phone colours, or both?')).toEqual(['Glasses look', 'Phone colours', 'Both'])
  })

  it('"or not" is a yes/no question, not a choice', () => {
    expect(labels('Do you want to keep the old config or not?')).toEqual(['Yes', 'No'])
  })

  it('alternatives that are long clauses are not offered as picks', () => {
    expect(smartReplies('Should I rewrite the whole sync layer so it batches every write through one queue, or just patch the retry loop in the uploader?').filter(r => r.kind === 'choice')).toEqual([])
  })
})

describe('numbered and lettered options', () => {
  it('a numbered list after a question becomes "1. title" picks that send the whole option', () => {
    const text = [
      'The cache misses come from two places. How do you want to fix it?',
      '',
      '1. Warm the cache on boot — adds ~2 s to start-up',
      '2. Cache per request (simpler, slower first hit)',
      '3. Drop the cache entirely',
    ].join('\n')
    const replies = smartReplies(text)
    expect(replies.map(r => r.label)).toEqual(['▷ 1. Warm the cache on boot', '▷ 2. Cache per request', '▷ 3. Drop the cache entirely'])
    expect(replies[0].text).toBe('Go with option 1: Warm the cache on boot — adds ~2 s to start-up')
    expect(replies.every(r => r.kind === 'option')).toBe(true)
  })

  it('lettered options with a "which" after them', () => {
    const text = 'Two ways to do this:\n\nA) Keep the menu ids as they are\nB) Renumber everything from 40\n\nWhich one?'
    expect(labels(text)).toEqual(['A. Keep the menu ids as they are', 'B. Renumber everything from 40'].map(l => smartLabel(l).slice(SMART_MARK.length)))
    expect(texts(text)[1]).toBe('Go with option B: Renumber everything from 40')
  })

  it('"Option 1:" headings in bold', () => {
    const text = 'Here are the options:\n\n**Option 1:** Rebase onto main\n**Option 2:** Merge main in\n\nI lean towards 1.'
    expect(labels(text)).toEqual(['1. Rebase onto main', '2. Merge main in'])
  })

  it('more options than fit: the first four', () => {
    const text = 'Pick a model:\n1. Opus\n2. Sonnet\n3. Haiku\n4. GPT\n5. Gemini\n6. Kimi'
    expect(labels(text)).toEqual(['1. Opus', '2. Sonnet', '3. Haiku', '4. GPT'])
    expect(smartReplies(text)).toHaveLength(MAX_SMART)
  })

  it('options with indented detail under each', () => {
    const text = 'Which approach do you prefer?\n1. Polling\n   - simple\n   - wastes battery\n2. Push\n   - needs a server change'
    expect(labels(text)).toEqual(['1. Polling', '2. Push'])
  })

  it('a numbered list of steps that were done is not a choice', () => {
    const text = 'Done. Here is what changed:\n\n1. Fixed the null check in send.ts\n2. Added a regression test\n3. Bumped the version\n\nAll tests pass.'
    expect(smartReplies(text)).toEqual([])
  })

  it('steps followed by an offer give the offer, not the steps', () => {
    const text = 'Next steps:\n1. Bump the version\n2. Tag the release\n\nWant me to start?'
    expect(labels(text)).toEqual(['Yes, do it', 'No'])
  })

  it('a list that does not start at 1 or A is not taken', () => {
    expect(smartReplies('Which one?\n3. Foo\n4. Bar')).toEqual([])
  })

  it('a numbered list far above the end is ignored', () => {
    const filler = 'More detail about the change. '.repeat(20)
    expect(smartReplies(`Which one?\n1. Foo\n2. Bar\n\n${filler}`)).toEqual([])
  })
})

describe('offers', () => {
  it.each([
    'Want me to open a PR?',
    'Do you want me to push the branch?',
    'Would you like me to add a test for that?',
    'Should I run the e2e suite too?',
    'Shall I deploy it to the NAS?',
    'All green. Want me to merge it?',
    'I can also clean up the old worktrees if you want.',
    'Let me know if you want me to file an issue for the flaky test.',
  ])('%s', text => {
    const replies = smartReplies(text)
    expect(replies.map(r => r.label)).toEqual(['▷ Yes, do it', '▷ No'])
    expect(replies.map(r => r.text)).toEqual(['Yes, do it.', "No, don't do that."])
  })
})

describe('yes/no questions', () => {
  it.each([
    'Does that look right?',
    'Is the NAS still on 192.168.1.160?',
    'Ready to ship?',
    'Sound good?',
    'Can you see the new menu item on the glasses?',
    'The fix is in place. Did that solve it for you?',
    'Okay to proceed?',
  ])('%s', text => {
    expect(labels(text)).toEqual(['Yes', 'No'])
    expect(texts(text)).toEqual(['Yes.', 'No.'])
  })
})

describe('no suggestions', () => {
  it.each([
    'Done. The build is green and the PR is up.',
    'What should the new page be called?',
    'Why do you think it started failing?',
    'Anything else?',
    '',
    'Here is the function:\n\n```ts\nconst ok = confirm("Delete it?")\n```\n\nIt asks before deleting.',
    'Should I keep going? Here is a long explanation after it. '.concat('Lots of detail. '.repeat(30)),
  ])('%s', text => {
    expect(smartReplies(text)).toEqual([])
  })

  it('a question inside a code block is not read', () => {
    expect(smartReplies('```\nWant me to do it?\n```\nThat prompt is what the CLI shows.')).toEqual([])
  })
})

describe('labels', () => {
  it('every label is marked and fits 32 bytes, even with long or multibyte text', () => {
    const cases = [
      'Themes: the glasses look including fonts and spacing, the phone colours and accents, or both?',
      'Which one?\n1. Überarbeitete Größenänderung für alle Bildschirme\n2. 日本語のメニューを全部やり直す\n3. 🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀',
      'Should I use the café’s naïve résumé parser or the new one?',
    ]
    for (const text of cases) {
      const replies = smartReplies(text)
      expect(replies.length).toBeGreaterThan(0)
      for (const r of replies) {
        expect(r.label.startsWith(SMART_MARK)).toBe(true)
        expect(bytes(r.label)).toBeLessThanOrEqual(32)
        expect(r.text.length).toBeLessThanOrEqual(200)
        expect(r.text).not.toMatch(/[\u0000-\u001f]/)
      }
    }
  })

  it('a long label is cut on a word with "…", while the full words are sent', () => {
    const [first] = smartReplies('Themes: the glasses look including fonts and spacing, or both?')
    expect(first.label).toBe('▷ The glasses look…')
    expect(first.text).toBe('The glasses look including fonts and spacing')
  })

  it('smartLabel keeps short text whole', () => {
    expect(smartLabel('Both')).toBe('▷ Both')
  })
})

describe('dedupe', () => {
  it('drops suggestions that say the same as a fixed quick reply', () => {
    expect(labels('Continue, or stop and summarize?', DEFAULT_QUICK_REPLIES)).toEqual([])
    expect(labels('Ship it, or explain briefly what changed, or wait?', DEFAULT_QUICK_REPLIES)).toEqual(['Explain briefly what changed', 'Wait'])
  })

  it('drops repeated alternatives', () => {
    expect(labels('Tabs, tabs, or spaces?')).toEqual(['Tabs', 'Spaces'])
  })
})

describe('latestSettledAssistant', () => {
  const at = '2026-12-06T10:00:00.000Z'
  const msg = (id: string, role: string, text: string, streaming = false): ThreadMessage => ({ id, role, text, streaming, createdAt: at })

  it('is the newest message when it is a finished assistant reply', () => {
    const last = msg('2', 'assistant', 'Want me to open a PR?')
    expect(latestSettledAssistant([msg('1', 'user', 'hi'), last])).toBe(last)
  })

  it('is nothing while the reply streams, once the user answered, or with no messages', () => {
    expect(latestSettledAssistant([msg('1', 'user', 'hi'), msg('2', 'assistant', 'Want me to', true)])).toBeUndefined()
    expect(latestSettledAssistant([msg('1', 'assistant', 'Want me to open a PR?'), msg('2', 'user', 'yes')])).toBeUndefined()
    expect(latestSettledAssistant([msg('1', 'assistant', '   ')])).toBeUndefined()
    expect(latestSettledAssistant([])).toBeUndefined()
  })
})
