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
import type { Disposable, JsonValue, PluginContext } from '@quadflow/plugin-api'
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
import { cacheKey, cachedMonths, coverMonths, filtersSig, loadCache, mergeMonth, planFetch, pruneCache, type GitCache } from './gitCache'

export type SpendStatus = 'idle' | 'loading' | 'ok' | 'missing' | 'error'

/** git-reckon results for the Output view, fetched only once that view is opened. */
interface OutputState {
  status: SpendStatus
  /** Per month (`YYYY-MM`), from the saved cache (./gitCache.ts). */
  months: Record<string, GitMonth>
  /** When the oldest shown month was read (the saved history goes back to then). */
  cachedAt: number | null
  /** git-reckon runs of the current refresh, while it runs. */
  progress: { done: number; total: number } | null
  error: string | null
  /** The month being read right now, for the progress line. */
  reading: string | null
  checkedAt: number | null
  /** How many QuadFlow projects were handed to git-reckon. */
  projectCount: number
}

const EMPTY_OUTPUT: OutputState = { status: 'idle', months: {}, cachedAt: null, progress: null, error: null, reading: null, checkedAt: null, projectCount: 0 }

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
      // Another filter set has its own saved history.
      useSpendStore.setState((s) => ({ output: { ...s.output, months: {}, cachedAt: null } }))
      // A run in flight notices the dropped cache and stops; then read with the new filters.
      cache = null
      if (outputWanted) void (outputInflight ?? Promise.resolve()).then(() => refreshOutput())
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

let cache: GitCache | null = null

function outputFilters() {
  const { settings } = useSpendStore.getState()
  return { allAuthors: settings.outputAllAuthors, excludeExtensions: settings.outputExcludeExtensions }
}

/** The saved cache for the current filter set (loaded once per filter set). */
async function loadOutputCache(ctx: PluginContext): Promise<GitCache> {
  const sig = filtersSig(outputFilters())
  if (cache?.filters === sig) return cache
  cache = loadCache(await ctx.storage.get(cacheKey(sig)).catch(() => undefined), sig)
  return cache
}

async function saveOutputCache(ctx: PluginContext, c: GitCache) {
  try {
    await ctx.storage.set(cacheKey(c.filters), pruneCache(c) as unknown as JsonValue)
  } catch (e) {
    ctx.log.warn('could not save the git-reckon cache:', errorMessage(e))
  }
}

/**
 * Bring the Output view up to date: show the saved history at once, then read
 * only what it lacks with git-reckon — the open month(s), months never read,
 * and projects added since. Newest first. Concurrent callers share the run.
 */
export function refreshOutput(): Promise<void> {
  const ctx = ctxRef
  if (!ctx) return Promise.resolve()
  outputWanted = true
  if (outputInflight) return outputInflight
  outputInflight = (async () => {
    const set = (patch: Partial<OutputState>) => useSpendStore.setState((s) => ({ output: { ...s.output, ...patch } }))
    const show = (c: GitCache, repos: string[]) =>
      set({ months: Object.fromEntries(cachedMonths(c, repos).map((m) => [m.month, m])), cachedAt: oldestFetch(c) })
    try {
      const repos = [...new Set((await ctx.project.list()).map((p) => p.root).filter(Boolean))]
      let c = await loadOutputCache(ctx)
      const covered = coverMonths(currentMonth(), monthsOf(useSpendStore.getState().report?.rows ?? []))
      show(c, repos)
      const jobs = planFetch(c, covered, repos)
      set({
        projectCount: repos.length,
        status: Object.keys(c.months).length ? 'ok' : 'loading',
        error: null,
        progress: { done: 0, total: jobs.length },
      })
      const filters = outputFilters()
      for (const [i, job] of jobs.entries()) {
        set({ reading: job.month, progress: { done: i, total: jobs.length } })
        const res = await ctx.shell.exec({ program: 'git-reckon', args: gitReckonArgs(job.month, job.repos, filters), timeoutMs: GIT_TIMEOUT_MS })
        // Exit 1 just means some repository failed (e.g. not a git repository); the JSON still has the rest.
        let parsed: GitMonth
        try {
          parsed = parseGitReckonJson(res.stdout, job.month)
        } catch {
          throw new Error(res.stderr.trim() || res.stdout.trim() || `git-reckon exited with code ${res.code ?? 'unknown (timed out?)'}`)
        }
        // A filter changed mid-run: the next refresh starts over with the right cache.
        if (cache?.filters !== c.filters) return
        c = mergeMonth(c, job.month, job.repos, parsed)
        cache = c
        show(c, repos)
        // Save as it goes: a long first read survives a restart halfway.
        if (i % 4 === 3 || i === jobs.length - 1) await saveOutputCache(ctx, c)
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
      set({ reading: null, progress: null })
      outputInflight = null
    }
  })()
  return outputInflight
}

/** When the oldest month on screen was read (for "history saved since …"). */
function oldestFetch(c: GitCache): number | null {
  const times = Object.values(c.months).map((m) => m.fetchedAt)
  return times.length ? Math.min(...times) : null
}

/** Forget the saved git history for every filter set; the next refresh reads it all again. */
export async function clearOutputCache(): Promise<void> {
  const ctx = ctxRef
  if (!ctx) return
  cache = null
  for (const k of await ctx.storage.keys('git-cache-v1:').catch(() => [] as string[])) await ctx.storage.delete(k).catch(() => undefined)
  useSpendStore.setState((s) => ({ output: { ...s.output, months: {}, cachedAt: null } }))
  await refreshOutput()
}
