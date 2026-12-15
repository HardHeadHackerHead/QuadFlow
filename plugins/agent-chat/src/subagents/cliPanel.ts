/**
 * Drive Claude Code's agent panel with keystrokes, the way a user does in the terminal.
 *
 * Claude Code (v2.1.2xx+) lists running subagents in a panel BELOW its prompt box, one row for
 * `main` and one per agent (nested agents as a tree). From an empty prompt:
 *
 * - `↓` past the end of the input history selects the first footer item (`onHistoryDownPastEnd`);
 *   `↑` / `↓` then move between the panel's rows (`footer:up` / `footer:down`; `↑` on the top row
 *   deselects);
 * - `Enter` on a row opens that agent's transcript; from then on what you type goes to THAT agent
 *   (the prompt's placeholder reads `Message @<name>…`). `Enter` on the `main` row returns to the
 *   main conversation;
 * - `x` stops the selected agent (`footer:close`); `Esc` clears the selection (`footer:clearSelection`)
 *   — but with nothing selected, `Esc` interrupts, so it is only sent once a selection is seen;
 * - `Ctrl+X Ctrl+K`, twice within 3 s, stops all background agents (`chat:killAgents`);
 *   `Ctrl+B` sends the running foreground task to the background (`task:background`).
 *
 * The selected row is drawn with a pointer (`❯`, `>` without Unicode). Every step is checked on
 * the terminal SCREEN (`screen.ts` replay of the output) before the next key: the driver never
 * presses Enter or `x` on a row it has not seen selected, and reports failure instead of guessing.
 * Screen parsing is pure (unit-tested in `test/subagents-model.test.ts`).
 */
import { renderScreen } from '../interaction/screen.ts'

export const KEY = {
  up: '\x1b[A',
  down: '\x1b[B',
  enter: '\r',
  esc: '\x1b',
  /** `footer:close` on the selected row. */
  stop: 'x',
  /** Ctrl+B: `task:background`. */
  background: '\x02',
  /** Ctrl+X Ctrl+K: `chat:killAgents` (press twice to confirm). */
  killAgents: '\x18\x0b',
} as const

/** A line that is (part of) a box border or a horizontal rule. */
const RULE = /^[\s╭╮╰╯│]*[─━═-]{8,}/
const POINTER = /^\s*(?:❯|>)\s/

export interface PanelScreen {
  /** The footer lines below the prompt box (empty when no box is found). */
  rows: string[]
  /** The selected footer row (with its pointer), if any. */
  selected: string | null
  /** The prompt's placeholder says an agent is being viewed: `Message @name…`. */
  viewing: string | null
}

/** Read the footer of a Claude Code screen (rendered lines, top to bottom). */
export function readPanel(lines: readonly string[]): PanelScreen {
  // The prompt box is the last two rules on screen; the footer comes after the last one.
  let lastRule = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (RULE.test(lines[i])) {
      lastRule = i
      break
    }
  }
  const rows = lastRule >= 0 ? lines.slice(lastRule + 1).filter((l) => l.trim() !== '') : []
  const selected = rows.find((l) => POINTER.test(l)) ?? null
  let viewing: string | null = null
  // The input line sits between the two rules; look a few lines above the last one.
  for (let i = Math.max(0, lastRule - 6); i <= Math.max(-1, lastRule - 1); i++) {
    const m = /Message @(\S+?)(?:…|\.\.\.)?\s*$/.exec(lines[i] ?? '')
    if (m) viewing = m[1]
  }
  return { rows, selected, viewing }
}

export interface PanelTarget {
  /** `main`, or the agent's name / type / description. */
  main?: boolean
  name?: string
  agentType?: string
  description?: string
  /** Among rows that only match by type, take the n-th (0-based, in launch order). */
  ordinal?: number
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

/** How well a selected panel row matches `t`: 3 name / main, 2 description, 1 type only, 0 not. */
export function rowMatch(row: string, t: PanelTarget): number {
  const r = norm(row.replace(POINTER, ''))
  if (t.main) return /(^|\s|[─│├└]\s*)main(\s|$)/.test(r) ? 3 : 0
  if (t.name && r.includes(norm(t.name))) return 3
  const d = norm(t.description ?? '')
  if (d.length >= 6 && r.includes(d.slice(0, Math.min(24, d.length)))) return 2
  if (t.agentType && new RegExp(`(^|\\s)${escapeRe(norm(t.agentType))}(\\s|$)`).test(r)) return 1
  return 0
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What the driver needs from the terminal (`interaction/terminal.ts` `TerminalWatch`). */
export interface PanelIO {
  write(data: string): Promise<void>
  /** The terminal's recent raw output (rendered with `renderScreen`). */
  screen(): Promise<string>
  /** Wait for the terminal to finish redrawing. */
  settle(): Promise<void>
}

export type PanelResult = { ok: true; viewing?: string | null } | { ok: false; reason: string }

/** Most rows walked looking for a target. */
const MAX_ROWS = 30

/**
 * Select the panel row matching `target` (entering the panel from the prompt). Leaves it selected;
 * on failure clears the selection (when one is on screen) and says why.
 */
export async function selectRow(io: PanelIO, target: PanelTarget): Promise<PanelResult> {
  const look = async () => readPanel(renderScreen(await io.screen()))
  await io.write(KEY.down)
  await io.settle()
  let p = await look()
  if (!p.selected) return { ok: false, reason: 'The agent panel did not open in the terminal (is the prompt empty and an agent running?).' }
  // Walk down: a name / description match is taken at once; rows that match only by type are
  // remembered, and the wanted one (by rank) is selected again after the last row.
  const seen: string[] = []
  const typeRows: number[] = []
  for (let n = 0; n < MAX_ROWS; n++) {
    const sel = p.selected
    if (!sel) break
    if (seen.length && rowKey(sel) === rowKey(seen[seen.length - 1])) break // the last row: did not move
    const m = rowMatch(sel, target)
    if (m >= 2) return { ok: true }
    if (m === 1) typeRows.push(seen.length)
    seen.push(sel)
    await io.write(KEY.down)
    await io.settle()
    p = await look()
  }
  const want = typeRows[Math.min(target.ordinal ?? 0, typeRows.length - 1)]
  if (want !== undefined && p.selected) {
    for (let k = seen.length - 1; k > want; k--) {
      await io.write(KEY.up)
      await io.settle()
    }
    const sel = (await look()).selected
    if (sel && rowKey(sel) === rowKey(seen[want])) return { ok: true }
  }
  // Leave the panel: Esc only clears a selection we can see.
  if ((await look()).selected) await io.write(KEY.esc)
  return { ok: false, reason: 'The agent is not in the terminal’s agent panel (it may have finished and left it).' }
}

/** A row without its live numbers (elapsed time, tokens), to tell rows apart across redraws. */
const rowKey = (row: string) => row.replace(POINTER, '').replace(/[\d.,:]+/g, '#').replace(/\s+/g, ' ').trim()

/** Open `target`'s transcript in the CLI so typed messages go to it. Verified by the `Message @…` placeholder. */
export async function openAgent(io: PanelIO, target: PanelTarget): Promise<PanelResult> {
  const sel = await selectRow(io, target)
  if (!sel.ok) return sel
  await io.write(KEY.enter)
  await io.settle()
  const p = readPanel(renderScreen(await io.screen()))
  if (target.main) return p.viewing ? { ok: false, reason: 'The terminal still shows the agent.' } : { ok: true, viewing: null }
  if (!p.viewing) return { ok: false, reason: 'Could not confirm in the terminal that the agent opened (no “Message @…” prompt).' }
  return { ok: true, viewing: p.viewing }
}

/** Back to the main conversation (Enter on the `main` row). */
export function openMain(io: PanelIO): Promise<PanelResult> {
  return openAgent(io, { main: true })
}

/** Stop one agent: select its row, `x`. */
export async function stopAgent(io: PanelIO, target: PanelTarget): Promise<PanelResult> {
  const sel = await selectRow(io, target)
  if (!sel.ok) return sel
  await io.write(KEY.stop)
  await io.settle()
  // Leave the panel if the selection is still there.
  if (readPanel(renderScreen(await io.screen())).selected) await io.write(KEY.esc)
  return { ok: true }
}

/** Stop all background agents: Ctrl+X Ctrl+K, and again to confirm (within 3 s). */
export async function stopAllAgents(io: PanelIO): Promise<void> {
  await io.write(KEY.killAgents)
  await io.settle()
  await io.write(KEY.killAgents)
}

/** Send the running foreground task (agent or command) to the background: Ctrl+B. */
export function backgroundTask(io: Pick<PanelIO, 'write'>): Promise<void> {
  return io.write(KEY.background)
}

/** Is an agent being viewed right now (the prompt reads `Message @name…`)? Only reliable on an empty prompt. */
export async function viewingNow(io: PanelIO): Promise<string | null> {
  return readPanel(renderScreen(await io.screen())).viewing
}

/** One panel operation at a time per terminal. */
const locks = new Map<string, Promise<unknown>>()
export function serialize<T>(terminalId: string, f: () => Promise<T>): Promise<T> {
  const prev = locks.get(terminalId) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(f)
  locks.set(terminalId, next)
  void next.finally(() => {
    if (locks.get(terminalId) === next) locks.delete(terminalId)
  }).catch(() => undefined)
  return next
}
