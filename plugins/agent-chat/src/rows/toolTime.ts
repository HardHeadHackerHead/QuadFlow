/**
 * A shell tool call's timeout (Claude Code's `timeout` in ms on Bash / PowerShell) and how long it
 * has run, for the timer on the tool row.
 */

/** Claude Code's default Bash timeout when the call sets none. */
export const DEFAULT_SHELL_TIMEOUT_MS = 120_000
/** After this long past its limit a call with no result is not running any more (interrupted). */
const GRACE_MS = 30_000

const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])

export interface ShellTiming {
  /** The timeout the call set, in ms; `null` when it set none (the default applies). */
  timeoutMs: number | null
  /** When the call started (epoch ms), `null` when unknown. */
  startedAt: number | null
}

/** Timing of a shell tool call; `null` for other tools and background commands. */
export function shellTiming(item: { name: string; at: string | null; input: Record<string, unknown> }): ShellTiming | null {
  if (!SHELL_TOOLS.has(item.name) || item.input.run_in_background === true) return null
  const t = item.input.timeout
  const timeoutMs = typeof t === 'number' && Number.isFinite(t) && t > 0 ? t : null
  const started = item.at ? Date.parse(item.at) : NaN
  return { timeoutMs, startedAt: Number.isFinite(started) ? started : null }
}

/** Should a running call's clock still tick at `now`? Not long after its limit (it was interrupted). */
export function stillTicking(t: ShellTiming, now: number): boolean {
  if (t.startedAt === null) return false
  return now - t.startedAt < (t.timeoutMs ?? DEFAULT_SHELL_TIMEOUT_MS) + GRACE_MS
}

/** "10m", "90s", "1m 30s", "2h". */
export function formatLimit(ms: number): string {
  const sec = Math.round(ms / 1000)
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  if (m < 60) return s ? `${m}m ${s}s` : `${m}m`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
}
