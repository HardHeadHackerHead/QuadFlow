/**
 * Plugin state shared by the Token Spend tile and the mini widget (module
 * state = plugin state; trusted plugins share the host's zustand).
 *
 * The only data source is the external `reckon` CLI, run through
 * `ctx.shell.exec` (permission `shell:exec:reckon`). One run reads every
 * month; the tile filters and groups in memory. Activated at startup so the
 * background refresh (setting `refreshMinutes`) keeps the mini widget current.
 */
import { create } from 'zustand'
import type { Disposable, PluginContext } from '@quadflow/plugin-api'
import {
  DEFAULT_SETTINGS,
  currentMonth,
  errorMessage,
  isMissingBinary,
  monthsOf,
  normalizeSettings,
  parseReckonJson,
  reckonArgs,
  type ReckonReport,
  type TokenSpendSettings,
} from './model'
import { gitReckonArgs, parseGitReckonJson, type GitMonth } from './output'

export type SpendStatus = 'idle' | 'loading' | 'ok' | 'missing' | 'error'

/** git-reckon results for the Output view, fetched only once that view is opened. */
interface OutputState {
  status: SpendStatus
  /** Per month (`YYYY-MM`); past months stay cached for the session. */
  months: Record<string, GitMonth>
  error: string | null
  /** The month being read right now, for the progress line. */
  reading: string | null
  checkedAt: number | null
  /** How many QuadFlow projects were handed to git-reckon. */
  projectCount: number
}

const EMPTY_OUTPUT: OutputState = { status: 'idle', months: {}, error: null, reading: null, checkedAt: null, projectCount: 0 }

interface SpendState {
  output: OutputState
  status: SpendStatus
  report: ReckonReport | null
  error: string | null
  /** stderr of the last successful run (reckon's warnings, e.g. unpriced models). */
  warnings: string | null
  checkedAt: number | null
  refreshing: boolean
  settings: TokenSpendSettings
}

export const useSpendStore = create<SpendState>(() => ({
  output: EMPTY_OUTPUT,
  status: 'idle',
  report: null,
  error: null,
  warnings: null,
  checkedAt: null,
  refreshing: false,
  settings: DEFAULT_SETTINGS,
}))

const RUN_TIMEOUT_MS = 180_000
const GIT_TIMEOUT_MS = 120_000
/** Months the Output view reads, newest first (each is one git-reckon run). */
const OUTPUT_MONTHS = 12

let ctxRef: PluginContext | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let settingsSub: Disposable | null = null
let inflight: Promise<void> | null = null
let outputInflight: Promise<void> | null = null
/** Set once the Output view was opened: refreshes then keep git stats current too. */
let outputWanted = false

function restartPoll() {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  const mins = useSpendStore.getState().settings.refreshMinutes
  if (mins > 0) pollTimer = setInterval(() => void refresh(), mins * 60_000)
}

/** First call wins: keeps the context, follows settings, starts the poll and a first run. */
export function bind(ctx: PluginContext): void {
  if (ctxRef) return
  ctxRef = ctx
  useSpendStore.setState({ settings: normalizeSettings(ctx.settings.getAll()) })
  settingsSub = ctx.settings.onDidChange(() => {
    const before = useSpendStore.getState().settings
    const next = normalizeSettings(ctx.settings.getAll())
    useSpendStore.setState({ settings: next })
    if (next.refreshMinutes !== before.refreshMinutes) restartPoll()
    if (next.offline !== before.offline || next.timezone !== before.timezone) void refresh()
    if (
      next.outputAllAuthors !== before.outputAllAuthors ||
      next.outputExcludeExtensions.join(',') !== before.outputExcludeExtensions.join(',')
    ) {
      // Cached months were counted with the old filters.
      useSpendStore.setState((s) => ({ output: { ...s.output, months: {} } }))
      if (outputWanted) void refreshOutput()
    }
  })
  restartPoll()
  void refresh()
}

export function unbind(): void {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  settingsSub?.()
  settingsSub = null
  ctxRef = null
}

export function getCtx(): PluginContext | null {
  return ctxRef
}

/** Run reckon once (concurrent callers share the run). */
export function refresh(): Promise<void> {
  const ctx = ctxRef
  if (!ctx) return Promise.resolve()
  if (inflight) return inflight
  inflight = (async () => {
    const { settings, report } = useSpendStore.getState()
    useSpendStore.setState({ refreshing: true, status: report ? 'ok' : 'loading' })
    try {
      const res = await ctx.shell.exec({ program: 'reckon', args: reckonArgs(settings), timeoutMs: RUN_TIMEOUT_MS })
      if (res.code !== 0) {
        const detail = res.stderr.trim() || res.stdout.trim() || `exit code ${res.code ?? 'unknown (timed out?)'}`
        throw new Error(detail)
      }
      const parsed = parseReckonJson(res.stdout)
      useSpendStore.setState({ status: 'ok', report: parsed, error: null, warnings: res.stderr.trim() || null, checkedAt: Date.now() })
    } catch (e) {
      const msg = errorMessage(e)
      const missing = isMissingBinary(msg)
      if (!missing) ctx.log.warn('reckon failed:', msg)
      // Keep the last good report on a transient failure; say so in the footer.
      useSpendStore.setState((s) => ({
        status: missing ? 'missing' : s.report ? 'ok' : 'error',
        error: msg,
        checkedAt: Date.now(),
        report: missing ? null : s.report,
      }))
    } finally {
      useSpendStore.setState({ refreshing: false })
      inflight = null
    }
    if (outputWanted) await refreshOutput()
  })()
  return inflight
}

/** The months the Output view covers: every month with spend plus this one, newest first. */
function outputMonths(): string[] {
  const rows = useSpendStore.getState().report?.rows ?? []
  return [...new Set([currentMonth(), ...monthsOf(rows)])].sort().reverse().slice(0, OUTPUT_MONTHS)
}

/**
 * Run git-reckon once per month over every QuadFlow project. Past months are
 * read once per session (or after an Output setting changes); the current
 * month is read again on every call. Concurrent callers share the run.
 */
export function refreshOutput(): Promise<void> {
  const ctx = ctxRef
  if (!ctx) return Promise.resolve()
  outputWanted = true
  if (outputInflight) return outputInflight
  outputInflight = (async () => {
    const set = (patch: Partial<OutputState>) => useSpendStore.setState((s) => ({ output: { ...s.output, ...patch } }))
    const { settings, output } = useSpendStore.getState()
    set({ status: Object.keys(output.months).length ? 'ok' : 'loading', error: null })
    try {
      const repos = [...new Set((await ctx.project.list()).map((p) => p.root).filter(Boolean))]
      set({ projectCount: repos.length })
      const now = currentMonth()
      for (const month of outputMonths()) {
        if (month !== now && useSpendStore.getState().output.months[month]) continue
        set({ reading: month })
        const res = await ctx.shell.exec({
          program: 'git-reckon',
          args: gitReckonArgs(month, repos, { allAuthors: settings.outputAllAuthors, excludeExtensions: settings.outputExcludeExtensions }),
          timeoutMs: GIT_TIMEOUT_MS,
        })
        // Exit 1 just means some repository failed (e.g. not a git repository); the JSON still has the rest.
        let parsed: GitMonth
        try {
          parsed = parseGitReckonJson(res.stdout, month)
        } catch {
          throw new Error(res.stderr.trim() || res.stdout.trim() || `git-reckon exited with code ${res.code ?? 'unknown (timed out?)'}`)
        }
        useSpendStore.setState((s) => ({ output: { ...s.output, months: { ...s.output.months, [month]: parsed } } }))
      }
      set({ status: 'ok', checkedAt: Date.now() })
    } catch (e) {
      const msg = errorMessage(e)
      const missing = isMissingBinary(msg)
      if (!missing) ctx.log.warn('git-reckon failed:', msg)
      useSpendStore.setState((s) => ({
        output: {
          ...s.output,
          status: missing ? 'missing' : Object.keys(s.output.months).length ? 'ok' : 'error',
          error: msg,
          checkedAt: Date.now(),
        },
      }))
    } finally {
      set({ reading: null })
      outputInflight = null
    }
  })()
  return outputInflight
}
