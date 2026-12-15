/**
 * Taking queued messages back out of Claude Code's queue, the way `Up` does in the CLI. Pure state
 * machine (unit-tested); `useQueueEditor` performs the side effects.
 *
 * The CLI's queue is all-or-nothing: `Up` (from the first line of an empty input) moves every
 * queued message of yours into its input box, one per line, and records `popAll` in the
 * transcript. So every queue edit is the same primitive:
 *
 *   1. `pulling`  — press Up in the terminal, wait for the transcript's `popAll`
 *                   (`meta.queuePops` goes up). If the queue empties without one, Claude Code
 *                   read the messages itself (nothing to edit); if nothing happens, give up.
 *   2. `clearing` — the text is now in the CLI's input box: clear it there (`Ctrl+U`s).
 *   3. `done`     — the caller applies the intent: put the text into the composer (edit), or
 *                   re-queue the messages that stay (remove one).
 */

export type QueueIntent = { kind: 'edit' } | { kind: 'remove'; index: number }

export type QueueEditState =
  | { phase: 'idle' }
  | { phase: 'pulling'; texts: string[]; basePops: number; startedAt: number; intent: QueueIntent }
  | { phase: 'clearing'; texts: string[]; intent: QueueIntent }
  | { phase: 'done'; texts: string[]; intent: QueueIntent }
  | { phase: 'failed'; reason: 'empty' | 'taken' | 'timeout' | 'unsupported' }

export type QueueEditEvent =
  | { type: 'start'; texts: string[]; pops: number; now: number; intent: QueueIntent }
  /** The transcript or the clock moved. */
  | { type: 'observe'; pops: number; queued: number; now: number }
  | { type: 'cleared' }
  | { type: 'reset' }

/** How long to wait for the transcript to record the pull. */
export const PULL_TIMEOUT_MS = 3000

export const IDLE: QueueEditState = { phase: 'idle' }

export function queueEditStep(s: QueueEditState, e: QueueEditEvent): QueueEditState {
  if (e.type === 'reset') return IDLE
  switch (s.phase) {
    case 'idle':
    case 'done':
    case 'failed':
      if (e.type !== 'start') return s
      if (e.texts.length === 0) return { phase: 'failed', reason: 'empty' }
      return { phase: 'pulling', texts: e.texts, basePops: e.pops, startedAt: e.now, intent: e.intent }
    case 'pulling':
      if (e.type !== 'observe') return s
      if (e.pops > s.basePops) return { phase: 'clearing', texts: s.texts, intent: s.intent }
      if (e.queued === 0) return { phase: 'failed', reason: 'taken' }
      if (e.now - s.startedAt > PULL_TIMEOUT_MS) return { phase: 'failed', reason: 'timeout' }
      return s
    case 'clearing':
      return e.type === 'cleared' ? { phase: 'done', texts: s.texts, intent: s.intent } : s
  }
}

/** The text the CLI put into its input box: the queued messages, one per line. */
export const pulledText = (texts: readonly string[]) => texts.join('\n')

/** After removing message `index`: the messages to queue again, in order. */
export function survivors(texts: readonly string[], index: number): string[] {
  return texts.filter((_, i) => i !== index)
}

export function failureText(reason: Extract<QueueEditState, { phase: 'failed' }>['reason']): string {
  switch (reason) {
    case 'empty':
      return 'Nothing is queued.'
    case 'taken':
      return 'The agent read the queued messages before they could be taken back.'
    case 'timeout':
      return 'Could not take the queue back — check the terminal: the messages may be in its input box.'
    case 'unsupported':
      return 'Editing the queue needs the terminal to be followed (terminal access).'
  }
}
