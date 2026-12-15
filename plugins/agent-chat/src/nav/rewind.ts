/**
 * Rewind from the chat by driving Claude Code's own rewind menu
 * (https://code.claude.com/docs/en/checkpointing): `/rewind` opens a list of the prompts you sent
 * (the newest at the bottom, above the current position); Enter on one shows the actions —
 * "Restore code and conversation", "Restore conversation", "Restore code" (the two code actions
 * only when that checkpoint has file changes), "Summarize from here", "Summarize up to here",
 * "Never mind". After restoring the conversation the CLI puts the original prompt back into its
 * input field.
 *
 * Nothing is pressed blindly: the driver moves the selection with Up and reads the terminal screen
 * after every key until the selected row shows the message's text; Enter only then. The action is
 * picked by its label on screen (its number key when the menu numbers it). Any step it cannot
 * confirm stops the run (and closes the menu when it had opened it), so the terminal is left as
 * the user would expect. Pure apart from the target and timers (unit-tested with a fake screen).
 */
import type { ChatItem } from '../transcript.ts'

export type RewindMode = 'both' | 'conversation' | 'code'

export const RESTORE_LABEL: Record<RewindMode, string> = {
  both: 'Restore code and conversation',
  conversation: 'Restore conversation',
  code: 'Restore code',
}

const UP = '\x1b[A'
const DOWN = '\x1b[B'
const ENTER = '\r'
const ESC = '\x1b'

/** The prompts the rewind menu lists: your messages since the last compaction (mid-turn ones too). */
export function rewindEntries(items: readonly ChatItem[]): Extract<ChatItem, { kind: 'user' }>[] {
  let from = 0
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'notice' && it.tone === 'info' && it.text === 'Conversation compacted') {
      from = i + 1
      break
    }
  }
  const out: Extract<ChatItem, { kind: 'user' }>[] = []
  for (let i = from; i < items.length; i++) {
    const it = items[i]
    if (it.kind === 'user' && it.text.trim()) out.push(it)
  }
  return out
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The text that identifies a prompt in the menu: the start of its first non-empty line. */
export function promptProbe(text: string): string {
  const line = text.split(/\r?\n/).find((l) => l.trim()) ?? ''
  return squash(line).slice(0, 28)
}

export interface RewindPlan {
  probe: string
  /** Up presses from the menu's start (the current position at the bottom) to the message. */
  hint: number
  /** Another listed prompt starts the same way: only the hinted position counts. */
  ambiguous: boolean
  /** Probes of the newest listed prompts: one of them on screen means the menu is open. */
  recent: string[]
}

/** Where `itemId` is in the menu; null when it cannot be rewound to from the chat. */
export function planRewind(items: readonly ChatItem[], itemId: string): RewindPlan | null {
  const entries = rewindEntries(items)
  const i = entries.findIndex((e) => e.id === itemId)
  if (i < 0) return null
  const probe = promptProbe(entries[i].text)
  if (probe.length < 3) return null
  const ambiguous = entries.some((e, j) => j !== i && promptProbe(e.text) === probe)
  const recent = entries.slice(-4).map((e) => promptProbe(e.text)).filter((x) => x.length >= 3)
  return { probe, hint: entries.length - i, ambiguous, recent }
}

/**
 * The selection pointer of Claude Code's menus. Not a plain `>`: that is how the prompt input and
 * your earlier messages are drawn, and Up in the input recalls history — taking it for the menu
 * could resend an old prompt.
 */
const POINTER = /^[❯›▸▶]\s*/

/** A screen line without the selection pointer and a leading "3." / "3)". */
const optionText = (line: string) => squash(line).replace(/^[❯›▸▶>]\s*/, '').replace(/^\d+[.)]\s*/, '')

/** What the menu's selection shows: the message (`target`), another row, or no selection at all. */
export function selection(screen: readonly string[], probe: string): 'target' | 'other' | 'none' {
  let seen = false
  const p = probe.toLowerCase()
  for (const raw of screen) {
    const l = squash(raw)
    if (!POINTER.test(l)) continue
    seen = true
    if (l.toLowerCase().includes(p)) return 'target'
  }
  return seen ? 'other' : 'none'
}

export interface OptionOnScreen {
  present: boolean
  selected: boolean
  /** Its number key, when the menu numbers its options. */
  digit?: string
  /** Line index on screen. */
  line: number
}

/** Find an action of the menu by its label (exactly: "Restore conversation" is not "Restore code and conversation"). */
export function findOption(screen: readonly string[], label: string): OptionOnScreen {
  const want = label.toLowerCase()
  for (let i = screen.length - 1; i >= 0; i--) {
    const l = squash(screen[i])
    const text = optionText(l).toLowerCase()
    if (!text.startsWith(want)) continue
    const rest = text.slice(want.length)
    if (rest && /^[a-z]/.test(rest)) continue
    if (want === 'restore code' && rest.startsWith(' and')) continue
    const d = /^(?:[❯›▸▶>]\s*)?(\d+)[.)]/.exec(l)
    return { present: true, selected: POINTER.test(l), digit: d?.[1], line: i }
  }
  return { present: false, selected: false, line: -1 }
}

/** The message list is open: a selected row, and one of the newest prompts (or the current position) on screen. */
export function menuOpen(screen: readonly string[], plan: RewindPlan): boolean {
  if (selection(screen, plan.probe) === 'none') return false
  const text = screen.map((l) => squash(l).toLowerCase())
  return text.some((l) => /\(current\)|^[❯›▸▶>]?\s*current\b/.test(l) || plan.recent.some((p) => p && l.includes(p.toLowerCase())))
}

/** The action menu is open (after Enter on a message). */
export const actionsOpen = (screen: readonly string[]) => findOption(screen, 'Never mind').present || findOption(screen, 'Restore conversation').present || findOption(screen, 'Summarize from here').present

export interface RewindTarget {
  write(data: string): Promise<void>
  screen(): string[]
  /** Type a slash command into the empty prompt and submit it. */
  command(text: string): Promise<void>
}

export interface DriveOptions {
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  /** Pause after each key (ms). */
  gapMs?: number
  /** Wait for the menu / screen (ms). */
  timeoutMs?: number
}

export type DriveResult =
  | { ok: true; mode: RewindMode; promptRestored: boolean; note?: string }
  | { ok: false; error: string; /** The menu was left open in the terminal. */ leftOpen?: boolean }

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function driveRewind(t: RewindTarget, plan: RewindPlan, wanted: RewindMode, o: DriveOptions = {}): Promise<DriveResult> {
  const sleep = o.sleep ?? realSleep
  const now = o.now ?? Date.now
  const gap = o.gapMs ?? 110
  const timeout = o.timeoutMs ?? 4000
  const waitFor = async (test: (s: string[]) => boolean, ms = timeout) => {
    const end = now() + ms
    for (;;) {
      if (test(t.screen())) return true
      if (now() >= end) return false
      await sleep(60)
    }
  }
  const key = async (k: string) => {
    await t.write(k)
    await sleep(gap)
  }
  const close = async (error: string): Promise<DriveResult> => {
    await key(ESC).catch(() => {})
    return { ok: false, error }
  }

  // 0. Only from the plain prompt: another menu or dialog on screen would take the keys.
  if (t.screen().some((l) => POINTER.test(squash(l)))) return { ok: false, error: 'The terminal shows a menu or dialog — finish it there first.' }

  // 1. Open the menu.
  await t.command('/rewind')
  if (!(await waitFor((s) => menuOpen(s, plan)))) return { ok: false, error: "Claude Code's rewind menu did not open — check the terminal." , leftOpen: true }

  // 2. Move the selection up to the message, checking the screen after every key.
  const max = plan.hint + 3
  let found = false
  for (let ups = 0; ups <= max; ups++) {
    const sel = selection(t.screen(), plan.probe)
    if (sel === 'target' && (!plan.ambiguous || ups === plan.hint)) {
      found = true
      break
    }
    if (ups === max) break
    if (!menuOpen(t.screen(), plan)) return { ok: false, error: 'Claude Code\'s rewind menu closed — check the terminal.' }
    await key(UP)
    // Let the TUI redraw before reading again.
    await waitFor((s) => selection(s, plan.probe) !== 'none', 600)
  }
  if (!found) return close('Could not find this message in Claude Code\'s rewind menu (it lists only prompts since the last compaction).')

  // 3. Open its actions and pick one by its label.
  await key(ENTER)
  if (!(await waitFor(actionsOpen))) return close('Claude Code did not show the rewind actions.')
  let mode = wanted
  let note: string | undefined
  let opt = findOption(t.screen(), RESTORE_LABEL[mode])
  if (!opt.present && mode === 'both') {
    // No tracked file changes at that point: the code actions are not offered.
    mode = 'conversation'
    note = 'Claude Code had no file changes to restore there; only the conversation was rewound.'
    opt = findOption(t.screen(), RESTORE_LABEL[mode])
  }
  if (!opt.present) return close(mode === 'code' ? 'Claude Code has no file changes to restore at that message.' : 'Claude Code did not offer "Restore conversation".')
  if (opt.digit) await key(opt.digit)
  else {
    // Move to it: the selected line and the option's line are both on screen.
    for (let n = 0; n < 8 && !findOption(t.screen(), RESTORE_LABEL[mode]).selected; n++) {
      const s = t.screen()
      const cur = s.findIndex((l) => POINTER.test(squash(l)))
      const target = findOption(s, RESTORE_LABEL[mode]).line
      if (cur < 0 || target < 0) break
      await key(target < cur ? UP : DOWN)
    }
    if (!findOption(t.screen(), RESTORE_LABEL[mode]).selected) return close('Could not select the rewind action.')
    await key(ENTER)
  }

  // 4. Conversation restored: the CLI puts the prompt back into its input.
  let promptRestored = false
  if (mode !== 'code') {
    promptRestored = await waitFor((s) => !actionsOpen(s) && s.slice(-12).some((l) => squash(l).toLowerCase().includes(plan.probe.toLowerCase())), 3000)
  } else await waitFor((s) => !actionsOpen(s), 3000)
  return { ok: true, mode, promptRestored, note }
}
