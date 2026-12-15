/**
 * Data the tool cards need, derived from a tool call's `input` and result text: todos, questions
 * and their answers, plan approval, Read output, relative times. Pure and DOM-free (unit-tested in
 * `test/rendering.test.ts`).
 */

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

// --- TodoWrite ---------------------------------------------------------------------------------

export type TodoStatus = 'pending' | 'in_progress' | 'completed'
export interface Todo {
  content: string
  activeForm: string
  status: TodoStatus
}

export function parseTodos(input: Json): Todo[] {
  if (!Array.isArray(input.todos)) return []
  const out: Todo[] = []
  for (const t of input.todos) {
    if (!isObj(t)) continue
    const s = str(t.status)
    const status: TodoStatus = s === 'in_progress' || s === 'completed' ? s : 'pending'
    out.push({ content: str(t.content), activeForm: str(t.activeForm), status })
  }
  return out
}

// --- AskUserQuestion ---------------------------------------------------------------------------

export interface QuestionOption {
  label: string
  description: string
}
export interface Question {
  question: string
  header: string
  multiSelect: boolean
  options: QuestionOption[]
}

export function parseQuestions(input: Json): Question[] {
  if (!Array.isArray(input.questions)) return []
  const out: Question[] = []
  for (const q of input.questions) {
    if (!isObj(q)) continue
    const options = Array.isArray(q.options)
      ? q.options.filter(isObj).map((o) => ({ label: str(o.label), description: str(o.description) }))
      : []
    out.push({ question: str(q.question), header: str(q.header), multiSelect: q.multiSelect === true, options })
  }
  return out
}

/**
 * The answers in an AskUserQuestion result text (`User has answered your questions: "Q"="A",
 * "Q2"="A2". You can now continue…`), by question. Answers are not escaped, so each one is
 * delimited by the next known question rather than by quotes.
 */
export function parseAnswers(text: string, questions: Question[]): Map<string, string> {
  const marks: { q: string; start: number; end: number }[] = []
  for (const { question } of questions) {
    if (!question) continue
    const marker = `"${question}"="`
    const at = text.indexOf(marker)
    if (at >= 0) marks.push({ q: question, start: at, end: at + marker.length })
  }
  marks.sort((a, b) => a.start - b.start)
  const answers = new Map<string, string>()
  marks.forEach((m, i) => {
    const limit = i + 1 < marks.length ? marks[i + 1].start : text.length
    let seg = text.slice(m.end, limit)
    // Options with previews: `"Label" selected preview:` + newline + the preview — the answer is the label.
    const pv = seg.indexOf('" selected preview:')
    if (pv >= 0) {
      answers.set(m.q, seg.slice(0, pv))
      return
    }
    if (i + 1 < marks.length) seg = seg.replace(/",\s*$/, '')
    else {
      const close = seg.lastIndexOf('".')
      seg = close >= 0 ? seg.slice(0, close) : seg.replace(/"\s*$/, '')
    }
    answers.set(m.q, seg)
  })
  return answers
}

/** Which options an answer picked (multi-select answers are comma-joined) and any free text. */
export function matchAnswer(answer: string, options: QuestionOption[]): { picked: Set<string>; other: string | null } {
  const picked = new Set<string>()
  const labels = new Set(options.map((o) => o.label))
  if (labels.has(answer)) return { picked: new Set([answer]), other: null }
  const rest: string[] = []
  for (const part of answer.split(/,\s*/)) {
    if (labels.has(part)) picked.add(part)
    else if (part.trim()) rest.push(part)
  }
  // Nothing matched: the whole answer is free text (it may contain commas).
  if (picked.size === 0) return { picked, other: answer.trim() || null }
  return { picked, other: rest.length ? rest.join(', ') : null }
}

// --- ExitPlanMode ------------------------------------------------------------------------------

export type PlanDecision = 'pending' | 'approved' | 'rejected'

export function planDecision(result: { isError: boolean; text: string } | null): PlanDecision {
  if (!result) return 'pending'
  if (result.isError) return 'rejected'
  return /approved/i.test(result.text) ? 'approved' : /doesn't want|rejected|not approved/i.test(result.text) ? 'rejected' : 'approved'
}

// --- Read --------------------------------------------------------------------------------------

/**
 * Read output is `cat -n` style (`     1\tcode` or `     1→code`). Returns the code without the
 * numbers and the first line number, or null when the text is not in that form.
 */
export function stripLineNumbers(text: string): { code: string; start: number } | null {
  const lines = text.replace(/\n$/, '').split('\n')
  const re = /^\s*(\d+)(?:\t|→)/
  const first = re.exec(lines[0] ?? '')
  if (!first) return null
  const out: string[] = []
  for (const l of lines) {
    const m = re.exec(l)
    if (!m) {
      // Trailing notes (e.g. a system reminder) end the code.
      if (out.length && (l.startsWith('<') || l.trim() === '')) break
      return null
    }
    out.push(l.slice(m[0].length))
  }
  return { code: out.join('\n'), start: Number(first[1]) }
}

// --- Time --------------------------------------------------------------------------------------

/** "just now", "5 min ago", "3 h ago", "2 days ago" — plus the absolute local time. */
export function relativeTime(at: string | null, now: number = Date.now()): string | null {
  if (!at) return null
  const t = Date.parse(at)
  if (Number.isNaN(t)) return null
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}
