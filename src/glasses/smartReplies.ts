import type { ThreadMessage } from '../t3/types'

/**
 * Smart quick replies: answers suggested from the agent's latest reply, so the user can answer with
 * the ring instead of voice. Worked out on the phone with a few conservative patterns (numbered or
 * lettered options, "A, B, or C?", "Want me to ...?", yes/no questions); nothing leaves the phone
 * and no model is asked. Anything that does not match clearly gives no suggestions, and the user's
 * fixed quick replies are offered as before.
 */

export interface SmartReply {
  /** What the menu shows: marked as a suggestion, within the firmware's 32 bytes. */
  label: string
  /** What is sent when picked; can say more than the label. */
  text: string
  kind: 'option' | 'choice' | 'offer' | 'yesno'
}

/** At most this many suggestions, ahead of the fixed replies in the 10-item menu. */
export const MAX_SMART = 4
/** Marks a suggestion in the menu, so it reads apart from the fixed replies. */
export const SMART_MARK = '▷ '

const LABEL_BYTES = 32
/** Only the end of a reply is read: that is where the question is. */
const TAIL_CHARS = 1500
/** A question followed by more than this much text is not what the reply ends on. */
const AFTER_QUESTION_CHARS = 300
/** An option list followed by more than this much text is not what the reply ends on. */
const AFTER_OPTIONS_CHARS = 400
const MAX_CHOICE_WORDS = 8
const MAX_CHOICE_CHARS = 60

const encoder = new TextEncoder()
const bytes = (s: string) => encoder.encode(s).length

/** The reply the suggestions answer: the newest message, if it is a finished assistant reply. */
export function latestSettledAssistant(messages: readonly ThreadMessage[]): ThreadMessage | undefined {
  const last = messages.at(-1)
  if (!last || last.role !== 'assistant' || last.streaming || !last.text.trim()) return undefined
  return last
}

/** One line of plain text: no control characters, single spaces. */
const tidy = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()

/** Markdown reduced to the words: no code blocks, emphasis, inline code marks or link targets. */
function plain(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, '\n')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|\s)\*(\S[^*\n]*?)\*(?=\s|$|[.,:;!?])/g, '$1$2')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
}

/** The end of the reply, starting on a whole line. */
function tailOf(text: string): string {
  if (text.length <= TAIL_CHARS) return text
  const cut = text.slice(-TAIL_CHARS)
  const nl = cut.indexOf('\n')
  return nl >= 0 ? cut.slice(nl + 1) : cut
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** Words ("both", "the NAS") read better capitalised in the menu; names like "config.ts" or "src/app" do not. */
const labelCase = (s: string) => (/^[a-z]+(?:\s|$)/.test(s) && !/[./\\_@#]/.test(s) ? capital(s) : s)

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
/** Characters as the eye sees them (an emoji family, a letter with its accent), so a cut never splits one. */
const graphemes = (s: string): string[] => (segmenter ? Array.from(segmenter.segment(s), g => g.segment) : Array.from(s))

/** A menu label within 32 bytes with the mark, cut on a word where it can be, with "…" when cut. */
export function smartLabel(words: string): string {
  const clean = tidy(words) || '·'
  if (bytes(SMART_MARK + clean) <= LABEL_BYTES) return SMART_MARK + clean
  let out = ''
  for (const word of clean.split(' ')) {
    const next = out ? `${out} ${word}` : word
    if (bytes(`${SMART_MARK}${next}…`) > LABEL_BYTES) break
    out = next
  }
  // Too few words fit to say much: cut inside the word instead.
  if (out.length < 8) {
    out = ''
    for (const char of graphemes(clean)) {
      if (bytes(`${SMART_MARK}${out}${char}…`) > LABEL_BYTES) break
      out += char
    }
  }
  return `${SMART_MARK}${out.replace(/[\s,;:.—–-]+$/, '')}…`
}

/** Sentences, roughly: enough to tell what follows a question or a list. */
const sentences = (s: string) => tidy(s).split(/(?<=[.!?…])\s+/).filter(Boolean)

/** What may follow the question or list a reply ends on: an aside, a nudge to answer, or a recommendation. */
const CLOSING = /^(?:\(.*\)[.!]?|(?:let me know|tell me|just say|say the word|happy to|either (?:way|one)|no rush|thanks|your call|whichever|up to you)\b.*|.*\b(?:I(?:'d| would)? (?:recommend|suggest|lean|go with)|my (?:pick|recommendation|vote)|recommended)\b.*)$/i
const isQuestion = (s: string) => /\?\)?$/.test(s)

// --- options: "1. ...", "B) ...", "Option 2: ..." ------------------------------------------------

const OPTION_LINE = /^(?:[-*•]\s+)?(?:option\s+)?\(?(\d{1,2}|[a-h])(?:[.):]\s+|\s+[—–-]\s+)(.+)$/i
/** Words that make a list a set of choices rather than steps done or to do. */
const CHOICE_WORDS = /\b(?:which|pick|choose|prefer|preference|options?|either|one of|approach(?:es)?|alternatives?)\b/i

interface Option { key: string; body: string; line: number }

/** The value of an option key: 1, 2, ... or a = 1, b = 2, ... */
const ordinal = (key: string) => (/^\d+$/.test(key) ? Number(key) : key.toLowerCase().charCodeAt(0) - 96)

/** An option's name: the words before its explanation ("Rebase — keeps history linear" is "Rebase"). */
function optionTitle(body: string): string {
  const title = body.split(/\s+[—–-]\s+|:\s+|\s+\(|\.\s+/)[0] ?? body
  return tidy(title.replace(/[.:;,]$/, ''))
}

function options(tail: string): SmartReply[] {
  const lines = tail.split('\n')
  const groups: Option[][] = []
  let run: Option[] = []
  const close = () => { if (run.length) groups.push(run); run = [] }
  lines.forEach((raw, i) => {
    const line = raw.trim()
    const m = OPTION_LINE.exec(line)
    if (m) {
      const option = { key: m[1], body: tidy(m[2]), line: i }
      const prev = run.at(-1)
      if (prev && ordinal(option.key) !== ordinal(prev.key) + 1) close()
      run.push(option)
      return
    }
    // Blank lines, indented detail and sub-bullets stay inside an option list.
    if (run.length && (!line || /^\s/.test(raw) || /^[-*•]\s/.test(line))) return
    close()
  })
  close()
  const group = groups.filter(g => g.length >= 2 && ordinal(g[0].key) === 1).at(-1)
  if (!group) return []
  const last = group.at(-1)!
  // The last option's own detail (indented lines, sub-bullets) is part of the list, not what follows it.
  let end = last.line + 1
  while (end < lines.length && (!lines[end].trim() || /^\s/.test(lines[end]) || /^[-*•]\s/.test(lines[end].trim()))) end++
  const after = lines.slice(end).join('\n').trim()
  if (after.length > AFTER_OPTIONS_CHARS) return []
  // "Actually, let's use green." after the list: the list is no longer what the reply asks.
  if (!sentences(after).every(s => isQuestion(s) || CLOSING.test(s) || CHOICE_WORDS.test(s))) return []
  const before = lines.slice(0, group[0].line).map(l => l.trim()).filter(Boolean).at(-1) ?? ''
  // A list of steps ("1. Fixed X 2. Added Y") is only a choice when something asks to pick from it.
  const asks = /\?\s*$/.test(before) || CHOICE_WORDS.test(before) || CHOICE_WORDS.test(after)
  if (!asks) return []
  return group.slice(0, MAX_SMART).map(o => {
    const key = /^\d+$/.test(o.key) ? o.key : o.key.toUpperCase()
    return { kind: 'option', label: smartLabel(`${key}. ${optionTitle(o.body)}`), text: `Go with option ${key}: ${o.body}` }
  })
}

// --- the question the reply ends on -----------------------------------------------------------

/** The last question in the reply, if the reply ends on it (or nearly). */
function lastQuestion(tail: string): string | null {
  const at = tail.lastIndexOf('?')
  if (at < 0) return null
  const after = tail.slice(at + 1).trim()
  if (after.length > AFTER_QUESTION_CHARS) return null
  // "Should I deploy or roll back? I already deployed it.": the reply moved on from its question.
  if (!sentences(after).every(s => isQuestion(s) || CLOSING.test(s))) return null
  const before = tail.slice(0, at)
  let start = before.lastIndexOf('\n') + 1
  for (const m of before.matchAll(/[.!?](?=\s+\S)/g)) start = Math.max(start, (m.index ?? 0) + 1)
  const q = tidy(before.slice(start)).replace(/^(?:[-*•]|\d+[.)])\s+/, '')
  return q || null
}

/** A sentence lead-in that is not part of an answer: "So, ", "Should I use ", "Do you want me to ". */
const LEAD_IN = new RegExp([
  '^(?:(?:so|and|also|then|ok(?:ay)?|alright|now)[,\\s]+)?',
  '(?:which (?:one |of these )?(?:would you (?:like|prefer)|do you (?:want|prefer)|should (?:I|we)(?: use| pick| go with| do)?)',
  '|which (?:one|is it)',
  "|(?:should|will|would|could|can|does) (?:the |this |that |it )?[\\w' -]{0,30}? be",
  '|did you mean',
  '|do you (?:want|prefer|need)(?: me to| us to| to)?',
  '|would you (?:like|prefer|rather)(?: me to| us to| to| I)?',
  '|should (?:I|we)(?: use| go with| do| pick)?',
  '|shall (?:I|we)|(?:do you )?want me to|can I|is it|are we|are you|is that|prefer|either|whether(?: to)?)\\s+',
].join(''), 'i')
const SOFT_LEAD = /^(?:(?:so|and|also|then|ok(?:ay)?|alright|now)[,\s]+)/i

const stripLead = (s: string) => s.replace(LEAD_IN, '').replace(SOFT_LEAD, '').trim()

/** Alternatives the user cannot simply pick. */
const OPEN_ENDED = /^(?:something else|anything else|other|else|neither one|something different)$/i

/** Still a question once its lead-in is gone ("Is this a bug", "Did it fail"): not an answer to pick. */
const STILL_ASKS = /^(?:is|are|was|were|do|does|did|can|could|should|would|will|shall|have|has|which|what|where|when|who|why|how)\b/i

/** An either-or question: "A or B?", but not "... or not?". */
const eitherOr = (question: string) => /\bor\b/i.test(question) && !/\bor not\b/i.test(question)

/** "Themes: glasses look, phone colours, or both?" gives each alternative. */
function choices(question: string): SmartReply[] {
  if (!eitherOr(question)) return []
  let body = question
  // A label before a colon or a dash ("Themes:", "Which file — ") is not one of the alternatives.
  const label = /^.*(?::|\s[—–])\s+/.exec(body)
  if (label) body = body.slice(label[0].length)
  body = body.replace(SOFT_LEAD, '')
  let raw = body.split(/\s*[,;]\s*(?:or\s+)?|\s+or\s+|\s+\/\s+/i).map(p => p.trim()).filter(Boolean)
  // "I fixed it, should I commit or push?": the alternatives start where the question does.
  const asked = raw.findLastIndex(p => LEAD_IN.test(p))
  if (asked > 0) raw = raw.slice(asked)
  const parts = raw.map(p => stripLead(p).replace(/[.!]+$/, '').trim()).filter(Boolean)
  // A part that is a statement ("I updated the tests") is not something to pick.
  if (parts.some(p => /^(?:I|we|I've|I'm|we've|it's|this|that|there)\s/i.test(p))) return []
  // A part that still asks ("Is this a bug or expected?") would send the question back.
  if (parts.some(p => STILL_ASKS.test(p))) return []
  const picks = parts.filter(p => !OPEN_ENDED.test(p))
  if (parts.length < 2 || parts.length > 5 || picks.length < 2) return []
  if (picks.some(p => p.split(' ').length > MAX_CHOICE_WORDS || p.length > MAX_CHOICE_CHARS)) return []
  // What is sent keeps the agent's spelling ("npm", "config.ts"); only a plain-word label is capitalised.
  return picks.slice(0, MAX_SMART).map(p => ({ kind: 'choice', label: smartLabel(labelCase(p)), text: p }))
}

const OFFER = /^(?:(?:so|and|also|then|ok(?:ay)?)[,\s]+)?(?:(?:do you )?want me to|would you like me to|should I|shall I|do you want me to|want me to go ahead and|can I)\s+\S/i
/** Offers that are not questions: "Let me know if you want me to X." "I can X if you'd like." */
const OFFER_STATEMENT = /\b(?:let me know if you(?:'d like| want| would like) me to|if you(?:'d like| want| like),? I can|I can .{3,120}? if you(?:'d like| want| like))\b/i

const YES_NO = /^(?:(?:so|and|also|then|ok(?:ay)?)[,\s]+)?(?:is|are|was|were|does|do|did|can|could|should|shall|would|will|have|has|may|ok(?:ay)?|sounds? good|looks? good|good|ready|proceed|continue|go ahead|make sense|all good|any objections|right|correct)\b/i

const OFFER_REPLIES: SmartReply[] = [
  { kind: 'offer', label: smartLabel('Yes, do it'), text: 'Yes, do it.' },
  { kind: 'offer', label: smartLabel('No'), text: "No, don't do that." },
]
const YES_NO_REPLIES: SmartReply[] = [
  { kind: 'yesno', label: smartLabel('Yes'), text: 'Yes.' },
  { kind: 'yesno', label: smartLabel('No'), text: 'No.' },
]

/** Suggestions for the end of one reply, before dedupe: the first kind that matches wins. */
function suggest(text: string): SmartReply[] {
  const tail = tailOf(plain(text))
  const listed = options(tail)
  if (listed.length) return listed
  const question = lastQuestion(tail)
  if (question) {
    const picked = choices(question)
    if (picked.length) return picked
    // "Want me to run the tests, or should I just commit?": a plain Yes or No would not say which.
    if (eitherOr(question)) return []
    if (OFFER.test(question)) return OFFER_REPLIES
    if (YES_NO.test(question)) return YES_NO_REPLIES
    return []
  }
  // No question: an offer made as a statement, in the last couple of sentences.
  const end = tidy(tail.split('\n').filter(l => l.trim()).slice(-2).join(' ')).slice(-300)
  return OFFER_STATEMENT.test(end) ? OFFER_REPLIES : []
}

const sameWords = (s: string) => tidy(s).toLowerCase().replace(/[.!…]+$/, '')

/**
 * Up to MAX_SMART suggested replies to an assistant reply. Suggestions that say the same as each other
 * or as one of the user's fixed replies are dropped.
 */
export function smartReplies(text: string, fixed: readonly string[] = []): SmartReply[] {
  const seen = new Set(fixed.map(sameWords))
  const out: SmartReply[] = []
  for (const reply of suggest(text)) {
    const words = sameWords(reply.label.slice(SMART_MARK.length))
    const said = sameWords(reply.text)
    if (seen.has(words) || seen.has(said)) continue
    seen.add(words)
    seen.add(said)
    out.push(reply)
    if (out.length >= MAX_SMART) break
  }
  return out
}
