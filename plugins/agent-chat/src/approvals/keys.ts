/**
 * Answers as key sequences for the agent's TUI. Pure (unit-tested). How each dialog takes keys is
 * documented in README.md in this folder (read from Claude Code 2.1's shipped code):
 *
 * - Select lists (approvals, plan approval, single-select questions): a digit picks that option at
 *   once — except an option that is a text field: its digit only focuses it (then type, Enter).
 *   ↑/↓ move the cursor (❯). Tab on a focused "Yes" / "No" option turns it into a text field
 *   ("Tab to amend") whose text goes back to the model with the decision.
 * - Multi-select questions: a digit toggles that option; ↓ past the last option focuses the
 *   Submit / Next button; Enter presses it.
 * - Several questions: answering one moves to the next; after the last, a review step ("Ready to
 *   submit your answers?") whose first option, focused, is "Submit answers" (Enter).
 *
 * Every key is its own write (Ink reads a chunk of several keys as one "input" string, and a
 * digit must arrive alone to count as a digit press); steps wait for the screen where the next key
 * depends on the TUI having moved on.
 */
import { detectPermissionPrompt, type PermissionPrompt } from '../interaction/prompt.ts'
import { askReviewOnScreen, parseAskScreen, questionOnScreen, type AskAnswer, type AskQuestion, type ScreenQuestion } from './ask.ts'
import { optionRole } from './options.ts'

export const KEY = {
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  tab: '\t',
  enter: '\r',
  esc: '\x1b',
} as const

export type ScreenTest = (screen: string[]) => boolean

export type Step =
  /** One key press (a write of its own). */
  | { t: 'key'; data: string }
  /** Text typed into a TUI text field (no Enter). */
  | { t: 'text'; data: string }
  | { t: 'pause'; ms: number }
  /** Wait until the screen passes `test`; when it does not within `timeoutMs`, fail (`required`) or go on. */
  | { t: 'until'; test: ScreenTest; timeoutMs: number; label: string; required?: boolean }
  /** Run `then` only if the screen passes `test` within `timeoutMs`. */
  | { t: 'if'; test: ScreenTest; timeoutMs: number; then: Step[] }
  /** A normal message into the agent's main prompt (typed / pasted, then Enter). */
  | { t: 'message'; text: string }
  /** Steps that depend on the screen at this point (e.g. where the cursor is), built then. */
  | { t: 'screen'; build: (screen: string[]) => Step[] }

/** Text for a single-line TUI text field: no control characters, line breaks as spaces. */
export function fieldText(s: string): string {
  return (
    s
      .replace(/\r\n?|\n/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x1f\x7f]/g, '')
      .trim()
  )
}

const key = (data: string): Step => ({ t: 'key', data })
const pause = (ms: number): Step => ({ t: 'pause', ms })
const digit = (i: number) => key(String(i + 1))

/** The TUI offers "Tab to amend" (Claude Code 2.1+): feedback can go with the choice itself. */
export function canAmend(p: PermissionPrompt): boolean {
  return p.hints.some((h) => /\btab\b\W{0,4}(?:to\s+)?amend\b/i.test(h))
}

/** Arrow keys that move the cursor from option `from` to option `to`. */
export function moveKeys(from: number, to: number): Step[] {
  const n = Math.abs(to - from)
  return Array.from({ length: n }, () => key(to > from ? KEY.down : KEY.up))
}

export interface PermissionChoice {
  /** Index into `prompt.options`. */
  index: number
  /** Feedback for a "No, and tell …" / text option. */
  feedback?: string
}

/**
 * The keys that choose an approval prompt's option.
 *
 * - Plain option: its digit.
 * - Text option ("Tell Claude what to change"): digit (focuses the field), the text, Enter.
 * - "No" with feedback: when the TUI offers "Tab to amend", move the cursor to the option, Tab,
 *   type, Enter — the feedback goes back with the denial in the same turn. Otherwise (older Claude
 *   Code, Codex) deny with the digit, wait for the dialog to close, then send the feedback as the
 *   next message (what the TUI tells you to do after "No, and tell … differently").
 */
export function permissionSteps(prompt: PermissionPrompt, choice: PermissionChoice): Step[] {
  const o = prompt.options[choice.index]
  if (!o) return []
  const role = optionRole(o.label)
  const fb = fieldText(choice.feedback ?? '')
  if (role === 'text') {
    if (!fb) return [digit(choice.index)]
    return [digit(choice.index), pause(150), { t: 'text', data: fb }, pause(80), key(KEY.enter)]
  }
  if (fb && (role === 'deny' || role === 'denyFeedback')) {
    if (canAmend(prompt)) {
      return [...moveKeys(prompt.selectedIndex, choice.index), pause(60), key(KEY.tab), pause(150), { t: 'text', data: fb }, pause(80), key(KEY.enter)]
    }
    const gone: ScreenTest = (s) => detectPermissionPrompt(s)?.signature !== prompt.signature
    return [digit(choice.index), { t: 'until', test: gone, timeoutMs: 4000, label: 'the dialog to close', required: true }, pause(300), { t: 'message', text: choice.feedback ?? '' }]
  }
  return [digit(choice.index)]
}

/**
 * The keys that answer an AskUserQuestion dialog with `answers` (one per question, in order).
 * Assumes the dialog is fresh: on the first question, the cursor on the first option.
 */
export function askSteps(questions: readonly AskQuestion[], answers: readonly AskAnswer[]): Step[] {
  const steps: Step[] = []
  questions.forEach((q, i) => {
    const a = answers[i] ?? { picked: [], other: null }
    const n = q.options.length
    const other = a.other !== null ? fieldText(a.other) : ''
    const preview = q.options.some((o) => o.hasPreview)
    if (!q.multiSelect) {
      if (other) steps.push(digit(n), pause(150), { t: 'text', data: other }, pause(80), key(KEY.enter))
      else if (a.picked.length) {
        steps.push(digit(a.picked[0]))
        // With previews the digit only moves the cursor; Enter picks.
        if (preview) steps.push(pause(80), key(KEY.enter))
      }
    } else {
      for (const p of a.picked) steps.push(digit(p), pause(60))
      // Cursor from the first option down to "Other" (the last row), type, then once more onto
      // the Submit / Next button.
      for (let k = 0; k < n; k++) steps.push(key(KEY.down))
      if (other) steps.push(pause(80), { t: 'text', data: other }, pause(80))
      steps.push(key(KEY.down), pause(80), key(KEY.enter))
    }
    if (i < questions.length - 1) {
      const next = i + 1
      steps.push({ t: 'until', test: (s) => questionOnScreen(s, questions) === next, timeoutMs: 2500, label: `question ${next + 1}` })
      steps.push(pause(120))
    }
  })
  // Several questions (or a multi-select one): the review step, if Claude Code shows one.
  if (questions.length > 1 || questions.some((q) => q.multiSelect)) {
    steps.push({ t: 'if', test: askReviewOnScreen, timeoutMs: 2500, then: [pause(120), key(KEY.enter)] })
  }
  return steps
}

/**
 * Answer the question dialog step shown on screen now (`parseAskScreen`), one question at a time:
 * with several questions the dialog then shows the next one (or its review step), which the chat
 * reads again and shows as the next card.
 *
 * - Single-select: the option's digit (picks and moves on); "Other": its digit focuses the field,
 *   type, Enter.
 * - Multi-select: digits toggle the options whose state differs from what is ticked now; then
 *   the cursor goes (from where it is, read from the screen) to the "Other" field to type, and on
 *   to the Submit / Next button, Enter.
 */
export function screenAskSteps(s: ScreenQuestion, a: AskAnswer): Step[] {
  const q = s.question
  const n = q.options.length
  const other = a.other !== null ? fieldText(a.other) : ''
  if (s.layout === 'preview') {
    // Digits only move the cursor here; Enter picks. No "Other" field in this layout.
    return a.picked.length ? [digit(a.picked[0]), pause(120), key(KEY.enter)] : []
  }
  if (!q.multiSelect) {
    if (other) return [digit(n), pause(150), { t: 'text', data: other }, pause(80), key(KEY.enter)]
    return a.picked.length ? [digit(a.picked[0])] : []
  }
  const steps: Step[] = []
  q.options.forEach((_, i) => {
    if (a.picked.includes(i) !== !!s.checked[i]) steps.push(digit(i), pause(60))
  })
  steps.push(pause(120), {
    t: 'screen',
    build: (screen) => {
      const now = parseAskScreen(screen)
      let at = now?.kind === 'question' && now.cursor >= 0 ? now.cursor : 0
      const out: Step[] = []
      const go = (to: number) => {
        for (; at < to; at++) out.push(key(KEY.down))
        for (; at > to; at--) out.push(key(KEY.up))
      }
      if (other) {
        go(n)
        out.push(pause(80), { t: 'text', data: other }, pause(80))
      }
      go(n + 1)
      out.push(pause(80), key(KEY.enter))
      return out
    },
  })
  return steps
}

/** The review step after several questions: "Submit answers" (1) or "Cancel" (2). */
export function reviewSteps(submit: boolean): Step[] {
  return [key(submit ? '1' : '2')]
}

/**
 * "Chat about this": leaves the dialog to talk about the question. Its digit in the list layout;
 * in the preview layout (not numbered) the cursor goes down to it from where it is, then Enter.
 */
export function chatAboutSteps(s: ScreenQuestion): Step[] {
  if (s.chatNumber !== null) return [key(String(s.chatNumber))]
  const target = s.question.options.length
  return [
    {
      t: 'screen',
      build: (screen) => {
        const now = parseAskScreen(screen)
        let at = now?.kind === 'question' && now.cursor >= 0 ? now.cursor : 0
        const out: Step[] = []
        for (; at < target; at++) out.push(key(KEY.down))
        for (; at > target; at--) out.push(key(KEY.up))
        out.push(pause(80), key(KEY.enter))
        return out
      },
    },
  ]
}

/** Preview layout: move the cursor to option `index` (shows its preview; picks nothing). */
export function previewCursorSteps(index: number): Step[] {
  return [digit(index)]
}

/** Move the question dialog from tab `from` to tab `to` (←/→; the Submit tab is after the last question). */
export function tabSteps(from: number, to: number): Step[] {
  const out: Step[] = []
  for (let i = from; i < to; i++) out.push(key(KEY.right), pause(60))
  for (let i = from; i > to; i--) out.push(key(KEY.left), pause(60))
  return out
}
