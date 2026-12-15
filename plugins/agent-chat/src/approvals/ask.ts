/**
 * AskUserQuestion while it waits for the answer. Pure (unit-tested).
 *
 * Claude Code 2.1.3xx writes the call to the transcript only together with its answer, so an open
 * dialog is read from the screen (`parseAskScreen`, one question at a time, following the CLI's
 * tabs). Where the transcript has the call while it waits (older versions), the card is built from
 * the transcript and the screen only confirms that the dialog is up before keys are sent.
 */

import { stripMarks, MARK_START, MARK_END } from '../interaction/screen.ts'

export interface AskOption {
  label: string
  description: string
  /** The option has a preview (Claude Code then uses a side-by-side layout: digits only focus). */
  hasPreview: boolean
  preview: string | null
}

export interface AskQuestion {
  question: string
  header: string
  multiSelect: boolean
  options: AskOption[]
}

/** The user's pick for one question: option indexes, and the "Other" text (null: none). */
export interface AskAnswer {
  picked: number[]
  other: string | null
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

export function parseAskInput(input: Record<string, unknown>): AskQuestion[] {
  if (!Array.isArray(input.questions)) return []
  const out: AskQuestion[] = []
  for (const q of input.questions) {
    if (!isObj(q) || typeof q.question !== 'string') continue
    const options = Array.isArray(q.options)
      ? q.options.filter(isObj).map((o) => ({
          label: str(o.label),
          description: str(o.description),
          hasPreview: typeof o.preview === 'string' && o.preview !== '',
          preview: typeof o.preview === 'string' && o.preview !== '' ? o.preview : null,
        }))
      : []
    out.push({ question: q.question, header: str(q.header), multiSelect: q.multiSelect === true, options })
  }
  return out
}

export function emptyAnswers(qs: readonly AskQuestion[]): AskAnswer[] {
  return qs.map(() => ({ picked: [], other: null }))
}

/** A question counts as answered with at least one pick or a non-empty "Other" text. */
export function isAnswered(a: AskAnswer | undefined): boolean {
  return !!a && (a.picked.length > 0 || (a.other !== null && a.other.trim() !== ''))
}

/**
 * Pick option `index` (or "Other" with `index === -1`). Single-select: replaces the pick (Other
 * and an option exclude each other, as in the TUI). Multi-select: toggles.
 */
export function pick(q: AskQuestion, a: AskAnswer, index: number): AskAnswer {
  if (index === -1) {
    if (q.multiSelect) return { ...a, other: a.other === null ? '' : null }
    return { picked: [], other: a.other ?? '' }
  }
  if (!q.multiSelect) return { picked: [index], other: null }
  const has = a.picked.includes(index)
  return { ...a, picked: has ? a.picked.filter((i) => i !== index) : [...a.picked, index].sort((x, y) => x - y) }
}

const norm = (s: string) =>
  s
    .replace(/[│┃|╭╮╰╯─━┌┐└┘├┤┬┴┼═║╔╗╚╝▌▐❯›]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** The first words of a text, enough to recognize it even when the screen wraps it later. */
function probe(text: string): string {
  const n = norm(text)
  return n.length > 28 ? n.slice(0, 28) : n
}

/**
 * Is a question dialog for these questions on screen? True when the screen (the last lines)
 * shows one of the question texts, together with one of its option labels.
 */
export function askOnScreen(screen: readonly string[], qs: readonly AskQuestion[]): boolean {
  if (qs.length === 0) return false
  const text = norm(screen.slice(-80).join(' '))
  if (/ready to submit your answers\?/.test(text)) return true
  return qs.some((q) => {
    const p = probe(q.question)
    if (!p || !text.includes(p)) return false
    return q.options.some((o) => o.label && text.includes(probe(o.label)))
  })
}

/** Which question the dialog shows now (by its text), or -1. */
export function questionOnScreen(screen: readonly string[], qs: readonly AskQuestion[]): number {
  const text = norm(screen.slice(-80).join(' '))
  for (let i = qs.length - 1; i >= 0; i--) if (text.includes(probe(qs[i].question))) return i
  return -1
}

/** The review step after the last of several questions ("Ready to submit your answers?"). */
export function askReviewOnScreen(screen: readonly string[]): boolean {
  return /ready to submit your answers\?/.test(norm(screen.slice(-40).join(' ')))
}

/*
 * ── The question dialog read from the screen ─────────────────────────────────────────────────
 *
 * Claude Code 2.1.3xx writes the AskUserQuestion call to the transcript only together with its
 * answer, so while the dialog is open the chat only has the screen. The dialog (captured live):
 *
 *     ← ☐ Single  ☐ Multi  ✓ Submit →            tab bar (one tab per question, then Submit)
 *
 *     │ Which option?                            question text (may wrap)
 *
 *     ❯ 1. Alpha option                          options, cursor ❯ — multi-select: `1. [ ] Red`
 *          First option, with a description.     description lines (indented)
 *       2. Beta option
 *       3. Type something.                       the "Other" text field (always last)
 *          Submit                                multi-select only: the Submit / Next button
 *     ────────────────
 *       4. Chat about this
 *
 *     Enter to select · Tab/Arrow keys to navigate · Esc to cancel
 *
 * and after the last question of several:
 *
 *     Review your answers
 *      ● Which option?
 *        → Alpha option
 *     Ready to submit your answers?
 *     ❯ 1. Submit answers
 *       2. Cancel
 */

export interface ScreenAskTab {
  label: string
  /** Already answered (☒ / ✓). */
  done: boolean
}

export interface ScreenQuestion {
  kind: 'question'
  /** Identifies this dialog step (question text, options, tabs): changes when the dialog moves on. */
  key: string
  question: AskQuestion
  /** Multi-select: which options are ticked now. */
  checked: boolean[]
  /** The question tabs (without Submit); empty without a tab bar. */
  tabs: ScreenAskTab[]
  /** The tab shown now (highlighted in the tab bar), -1 when unknown. */
  current: number
  /** Cursor row: 0..n-1 an option, n the "Other" field, n+1 the Submit / Next button; -1 unknown. */
  cursor: number
  /** Multi-select: the button below the options ("Submit", "Next"), null if none seen. */
  action: string | null
  /** Number (1-based, as shown) of the "Chat about this" row, or null (preview layout: not numbered). */
  chatNumber: number | null
  /**
   * `preview`: options with previews — labels in a left column, the focused option's preview on
   * the right, no "Other" field; a digit only moves the cursor and Enter picks.
   */
  layout: 'list' | 'preview'
  /** Preview layout: the preview shown now (it belongs to the option under the cursor). */
  preview: { index: number; text: string } | null
}

export interface ScreenReview {
  kind: 'review'
  key: string
  items: { question: string; answer: string }[]
  /** "You have not answered all questions" is shown. */
  incomplete: boolean
}

export type ScreenAsk = ScreenQuestion | ScreenReview

const OPTION_ROW = /^\s*([❯›>]\s*)?(\d{1,2})\.\s+(?:\[(.)\]\s*)?(.*?)\s*$/
const CHAT_ROW = /^\s*[❯›>]?\s*(\d{1,2})\.\s+Chat about this\s*$/
const RULE = /^\s*[─━—-]{6,}\s*$/
const TAB_MARK = /([☐☒✓✔☑■□])\s*([^☐☒✓✔☑■□←→]+)/g
const BOX_PREFIX = /^[\s│┃▏▕|]+/

const isTabBar = (l: string) =>
  (l.includes('←') && l.includes('→') && /[☐☒✓✔☑■□]/.test(l)) ||
  // One question: just its tab (`☐ Header`), no arrows.
  /^\s*(?:[☐☒✓✔☑■□]\s*[^☐☒✓✔☑■□│]+\s*)+$/.test(l)
const PREVIEW_CHAT = /^\s*[❯›>]?\s*Chat about this\s*$/
const indentOf = (l: string) => l.length - l.replace(/^\s+/, '').length

/**
 * The tabs of a tab bar line. `raw` may carry highlight marks (`renderScreen` `marks`): the tab
 * drawn highlighted is the one shown now.
 */
function parseTabs(raw: string): { tabs: ScreenAskTab[]; current: number } {
  // The plain text, and which of its characters were highlighted.
  let plain = ''
  const lit: boolean[] = []
  let on = false
  for (const ch of raw) {
    if (ch === MARK_START) on = true
    else if (ch === MARK_END) on = false
    else {
      plain += ch
      lit.push(on)
    }
  }
  const tabs: ScreenAskTab[] = []
  let current = -1
  for (const m of plain.matchAll(TAB_MARK)) {
    const label = m[2].trim()
    if (!label || /^submit$/i.test(label)) continue
    const start = m.index! + m[0].indexOf(m[2])
    const end = start + m[2].trimEnd().length
    if (current < 0 && lit.slice(m.index!, end).some(Boolean)) current = tabs.length
    tabs.push({ label, done: m[1] !== '☐' && m[1] !== '□' })
  }
  return { tabs, current }
}

/**
 * The question dialog (or its review step) on screen, read from the last lines; null if none.
 * The screen may carry highlight marks (`TerminalWatch.markedScreen()`): then the tab shown now
 * is known.
 */
export function parseAskScreen(screen: readonly string[]): ScreenAsk | null {
  const raw = screen.slice(-70)
  const lines = raw.map(stripMarks)
  return parseQuestionScreen(lines, raw) ?? parsePreviewScreen(lines, raw) ?? parseReviewScreen(lines)
}

/** The question text above `first` (up to the tab bar or a rule), and the tabs. */
function questionAbove(lines: readonly string[], raw: readonly string[], first: number) {
  const text: string[] = []
  let tabs: ScreenAskTab[] = []
  let current = -1
  for (let i = first - 1, seen = 0; i >= 0 && seen < 24; i--, seen++) {
    const l = lines[i]
    if (isTabBar(l)) {
      ;({ tabs, current } = parseTabs(raw[i]))
      break
    }
    if (RULE.test(l)) break
    text.unshift(l.replace(BOX_PREFIX, '').trim())
  }
  if (current < 0 && tabs.length) current = Math.max(0, tabs.findIndex((t) => !t.done))
  return { question: text.join(' ').replace(/\s+/g, ' ').trim(), tabs, current }
}

/** The preview layout (options with previews): labels left, the focused option's preview right. */
function parsePreviewScreen(lines: readonly string[], raw: readonly string[]): ScreenQuestion | null {
  let chat = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (PREVIEW_CHAT.test(lines[i])) {
      chat = i
      break
    }
  }
  if (chat < 0) return null
  let first = -1
  for (let i = chat - 1; i >= 0 && i >= chat - 60; i--) {
    const m = OPTION_ROW.exec(lines[i])
    if (m && m[2] === '1') {
      first = i
      break
    }
  }
  if (first < 0) return null
  // Option rows: consecutive numbers from `first` on; the label ends at the gap before the preview.
  const opts: { label: string; cursor: boolean }[] = []
  let leftWidth = 0
  let i = first
  for (; i < chat; i++) {
    const m = /^(\s*([❯›>]\s*)?(\d{1,2})\.\s+)(.*)$/.exec(lines[i])
    if (!m || Number(m[3]) !== opts.length + 1) break
    const rest = m[4]
    const gap = rest.search(/\s{2,}|[│┌└├]/)
    const label = (gap < 0 ? rest : rest.slice(0, gap)).trim()
    opts.push({ label, cursor: !!m[2] })
    leftWidth = Math.max(leftWidth, m[1].length + label.length)
  }
  if (opts.length < 2) return null
  // The preview: the right column from the first option row down to the notes line / rule.
  let end = chat
  for (let k = first; k < chat; k++) {
    if (RULE.test(lines[k]) || /^\s*Notes:/.test(lines[k])) {
      end = k
      break
    }
  }
  let rows = lines.slice(first, end).map((l) => (l.length > leftWidth ? l.slice(leftWidth) : '').replace(/\s+$/, ''))
  while (rows.length && !rows[0].trim()) rows.shift()
  while (rows.length && !rows[rows.length - 1].trim()) rows.pop()
  // Drop the frame Claude Code draws around the preview.
  if (rows.length >= 2 && /^\s*┌/.test(rows[0]) && /^\s*└/.test(rows[rows.length - 1])) {
    const left = rows[0].indexOf('┌')
    rows = rows.slice(1, -1).map((r) => r.slice(left + 1).replace(/\s*│\s*$/, ''))
    while (rows.length && !rows[0].trim()) rows.shift()
    while (rows.length && !rows[rows.length - 1].trim()) rows.pop()
  }
  const indent = Math.min(...rows.filter((r) => r.trim()).map((r) => r.length - r.replace(/^\s+/, '').length), Infinity)
  const text = rows.map((r) => r.slice(Number.isFinite(indent) ? indent : 0)).join('\n').replace(/\s+$/, '')
  const { question, tabs, current } = questionAbove(lines, raw, first)
  if (!question) return null
  const cursor = opts.findIndex((o) => o.cursor)
  const q: AskQuestion = {
    question,
    header: current >= 0 && tabs[current] ? tabs[current].label : '',
    multiSelect: false,
    options: opts.map((o) => ({ label: o.label, description: '', hasPreview: true, preview: null })),
  }
  return {
    kind: 'question',
    key: `p|${current}|${question}|${opts.map((o) => o.label).join('|')}|${tabs.map((t) => t.label + (t.done ? '+' : '')).join(',')}`,
    question: q,
    checked: opts.map(() => false),
    tabs,
    current,
    cursor: cursor < 0 ? (lines.slice(first, chat + 1).some((l) => /^\s*[❯›>]\s*Chat about this/.test(l)) ? opts.length : -1) : cursor,
    action: null,
    chatNumber: null,
    layout: 'preview',
    preview: text && cursor >= 0 ? { index: cursor, text } : null,
  }
}

function parseQuestionScreen(lines: readonly string[], raw: readonly string[]): ScreenQuestion | null {
  let chat = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (CHAT_ROW.test(lines[i])) {
      chat = i
      break
    }
  }
  if (chat < 0) return null
  const chatNumber = Number(CHAT_ROW.exec(lines[chat])![1])
  // Option rows above it, up to row 1.
  let first = -1
  for (let i = chat - 1; i >= 0 && i >= chat - 40; i--) {
    const m = OPTION_ROW.exec(lines[i])
    if (m && m[2] === '1') {
      first = i
      break
    }
  }
  if (first < 0) return null

  interface Row {
    n: number
    label: string
    box: string | undefined
    cursor: boolean
    desc: string[]
  }
  const rows: Row[] = []
  let action: string | null = null
  let actionCursor = false
  let optIndent = -1
  for (let i = first; i < chat; i++) {
    const l = lines[i]
    if (RULE.test(l)) break
    const m = OPTION_ROW.exec(l)
    if (m && Number(m[2]) === rows.length + 1) {
      rows.push({ n: rows.length + 1, label: m[4], box: m[3], cursor: !!m[1], desc: [] })
      if (optIndent < 0) optIndent = indentOf(l.replace(/[❯›>]/, ' '))
      continue
    }
    const t = l.trim()
    if (!t || rows.length === 0) continue
    const bare = t.replace(/^[❯›>]\s*/, '')
    // The multi-select button below the "Other" row.
    if (/^(submit|next)$/i.test(bare)) {
      action = bare
      actionCursor = /^[❯›>]/.test(t)
      continue
    }
    rows[rows.length - 1].desc.push(t)
  }
  // Options + the "Other" field: at least two rows, the last being the text field.
  if (rows.length < 2 || rows.length + 1 !== chatNumber) return null
  const opts = rows.slice(0, -1)
  const multiSelect = opts.every((r) => r.box !== undefined)

  // The question: the lines between the tab bar / rule above and option 1.
  const text: string[] = []
  let tabs: ScreenAskTab[] = []
  let current = -1
  for (let i = first - 1, seen = 0; i >= 0 && seen < 24; i--, seen++) {
    const l = lines[i]
    if (isTabBar(l)) {
      ;({ tabs, current } = parseTabs(raw[i]))
      break
    }
    if (RULE.test(l)) break
    text.unshift(l.replace(BOX_PREFIX, '').trim())
  }
  const question = text.join(' ').replace(/\s+/g, ' ').trim()
  if (!question) return null

  const cursorRow = rows.findIndex((r) => r.cursor)
  const cursor = actionCursor ? rows.length : cursorRow
  const q: AskQuestion = {
    question,
    header: '',
    multiSelect,
    options: opts.map((r) => ({ label: r.label, description: r.desc.join(' '), hasPreview: false, preview: null })),
  }
  // The highlighted tab; without highlight information, the first one not answered yet.
  if (current < 0 && tabs.length) current = Math.max(0, tabs.findIndex((t) => !t.done))
  if (current >= 0 && tabs[current]) q.header = tabs[current].label
  return {
    kind: 'question',
    key: `q|${current}|${question}|${opts.map((r) => r.label).join('|')}|${tabs.map((t) => t.label + (t.done ? '+' : '')).join(',')}`,
    question: q,
    checked: opts.map((r) => r.box !== undefined && r.box !== ' '),
    tabs,
    current,
    cursor,
    action,
    chatNumber,
    layout: 'list',
    preview: null,
  }
}

function parseReviewScreen(lines: readonly string[]): ScreenReview | null {
  let ready = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/Ready to submit your answers\?/.test(lines[i])) {
      ready = i
      break
    }
  }
  if (ready < 0) return null
  // The confirm buttons below it.
  const below = lines.slice(ready + 1, ready + 6).join('\n')
  if (!/\bSubmit answers\b/.test(below)) return null
  let start = -1
  for (let i = ready - 1; i >= 0 && i >= ready - 50; i--) {
    if (/Review your answers/.test(lines[i])) {
      start = i
      break
    }
  }
  const items: { question: string; answer: string }[] = []
  let incomplete = false
  if (start >= 0) {
    for (let i = start + 1; i < ready; i++) {
      const t = lines[i].replace(BOX_PREFIX, '').trim()
      if (!t) continue
      if (/not answered all questions/i.test(t)) {
        incomplete = true
        continue
      }
      if (/^[●•]/.test(t)) items.push({ question: t.replace(/^[●•]\s*/, ''), answer: '' })
      else if (/^→/.test(t) && items.length) items[items.length - 1].answer = t.replace(/^→\s*/, '')
      else if (items.length) {
        const it = items[items.length - 1]
        if (it.answer) it.answer += ' ' + t
        else it.question += ' ' + t
      }
    }
  }
  return { kind: 'review', key: `r|${items.map((x) => x.question + '=' + x.answer).join('|')}`, items, incomplete }
}
