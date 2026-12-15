/**
 * AskUserQuestion while it waits for the answer. Pure (unit-tested).
 *
 * The tool call (with all its questions and options) is in the transcript as soon as Claude Code
 * shows the dialog — the result only follows once the user answered (verified on real
 * transcripts: tool_use, then the tool_result ~40 s later). So the card is built from the
 * transcript; the screen is only used to confirm that the dialog is the one on screen before any
 * key is sent.
 */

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
