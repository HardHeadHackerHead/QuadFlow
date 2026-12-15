/**
 * Is the agent working right now? Inferred from the transcript, confirmed by terminal output.
 * Pure (unit-tested in `test/interaction.test.ts`).
 *
 * The transcript says what the agent *owes*: a prompt with no reply after it, a tool call without
 * its result, a tool result or thinking not yet followed by the next message. It cannot say that a
 * turn ended without a final message (Esc interrupts are not shown; the process may have died),
 * so a pending transcript alone is not trusted for long:
 *
 * - with a terminal output signal (`lastOutputAt` from `terminals.onData`): Claude Code animates
 *   its spinner and elapsed time several times a second while it works, so pending + output in
 *   the last {@link OUTPUT_FRESH_MS} = working; pending + a silent terminal = not working (waiting
 *   for an approval, interrupted, or stuck — the caller shows a detected approval prompt instead);
 * - without it: pending counts as working only while the last transcript activity is younger than
 *   {@link STALE_MS}.
 */
import type { ChatItem } from '../parse'

/** Terminal output this recent means the agent's spinner is still running. */
export const OUTPUT_FRESH_MS = 4000
/** Without a terminal signal: a pending turn older than this is not claimed as working. */
export const STALE_MS = 5 * 60 * 1000

export interface ActivityInput {
  items: readonly ChatItem[]
  now: number
  /** Last time the terminal printed anything (ms), `null` when not known yet. */
  lastOutputAt: number | null
  /** The terminal's output is being followed (so silence means something). */
  hasOutputSignal: boolean
  /** Last time the transcript changed (ms). */
  lastTranscriptAt: number | null
  /** The terminal's process exited. */
  exited?: boolean
}

export interface Activity {
  working: boolean
  /** The transcript has a turn the agent has not finished (even if it is not working). */
  pending: boolean
  /** A tool call is waiting for its result (an approval prompt may be on screen). */
  pendingTool: boolean
  /** When the current turn started (the prompt's timestamp, ms), for "working for 1m 20s". */
  since: number | null
}

const IDLE: Activity = { working: false, pending: false, pendingTool: false, since: null }

const ms = (at: string | null): number | null => {
  if (!at) return null
  const t = Date.parse(at)
  return Number.isFinite(t) ? t : null
}

/** What the transcript leaves open at its end. */
export function pendingTurn(items: readonly ChatItem[]): { pending: boolean; pendingTool: boolean; since: number | null } {
  let last: ChatItem | undefined
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    // A compaction notice says nothing about whether a reply is owed.
    if (it.kind === 'notice' && it.tone === 'info') continue
    last = it
    break
  }
  if (!last) return { pending: false, pendingTool: false, since: null }
  let pending = false
  let pendingTool = false
  switch (last.kind) {
    case 'user':
    case 'thinking':
      pending = true
      break
    case 'tool':
      // Without a result: running or awaiting approval; with one: the agent's next message is due.
      pending = true
      pendingTool = last.result === null
      break
    default:
      // assistant text (end of turn), a local slash command, an error notice
      pending = false
  }
  if (!pending) return { pending, pendingTool, since: null }
  // Any tool call still without a result in the current turn also counts (parallel calls).
  let since: number | null = null
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'tool' && it.result === null) pendingTool = true
    if (it.kind === 'user') {
      since = ms(it.at)
      break
    }
  }
  return { pending, pendingTool, since: since ?? ms(last.at) }
}

export function inferActivity(a: ActivityInput): Activity {
  if (a.exited) return IDLE
  const p = pendingTurn(a.items)
  if (!p.pending) return { ...IDLE }
  let working: boolean
  if (a.hasOutputSignal) {
    const fresh = (t: number | null) => t !== null && a.now - t < OUTPUT_FRESH_MS
    working = fresh(a.lastOutputAt) || fresh(a.lastTranscriptAt)
  } else {
    const last = Math.max(a.lastTranscriptAt ?? 0, lastItemAt(a.items) ?? 0)
    working = last > 0 && a.now - last < STALE_MS
  }
  return { working, pending: true, pendingTool: p.pendingTool, since: p.since }
}

function lastItemAt(items: readonly ChatItem[]): number | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const t = ms(items[i].at)
    if (t !== null) return t
  }
  return null
}

/** "12s", "3m 05s", "1h 02m". */
export function formatElapsed(msElapsed: number): string {
  const s = Math.max(0, Math.floor(msElapsed / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** Claude Code's spinner line: its word of the moment ("Whisking…") and the token count, if shown. */
export interface Spinner {
  verb: string
  /** e.g. "↓ 1.6k tokens". */
  tokens?: string
}

const SPINNER = /^\s*[·✢✳✶✻✽✺✹*•∗]\s+([A-Z][\p{L}'’-]*(?: [\p{L}'’-]+){0,3})…\s*(?:\(([^)]*)\))?\s*$/u

/**
 * The spinner line Claude Code draws while it works (`✽ Whisking… (24s · ↓ 1.6k tokens)`),
 * from the last lines of the screen; null when none is shown. Pure.
 */
export function spinnerOnScreen(screen: readonly string[]): Spinner | null {
  for (let i = screen.length - 1; i >= 0 && i >= screen.length - 30; i--) {
    const m = SPINNER.exec(screen[i])
    if (!m) continue
    const out: Spinner = { verb: `${m[1]}…` }
    const tokens = m[2]?.split('·').map((x) => x.trim()).find((x) => /tokens?$/.test(x))
    if (tokens) out.tokens = tokens
    return out
  }
  return null
}
