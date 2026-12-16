/**
 * Skills launched from this plugin, per project: which terminal each runs in and whether it is
 * still running. Kept in project storage (so a reload of the plugin still knows them) and in a
 * store the tile and the widget read. A run ends when its terminal exits or is gone.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { create } from 'zustand'

export interface Run {
  terminalId: string
  skill: string
  label: string
  focus: string | null
  startedAt: number
  /** Set when the terminal exited (or was gone when checked). */
  endedAt?: number
}

/** At most this many runs are kept per project (newest first). */
export const MAX_RUNS = 8
const KEY = 'runs'

/** Add `run` in front, replacing an older run of the same terminal, and keep the newest {@link MAX_RUNS}. */
export function addRun(list: Run[], run: Run): Run[] {
  return [run, ...list.filter((r) => r.terminalId !== run.terminalId)].slice(0, MAX_RUNS)
}

/** Mark the runs whose terminal is not in `alive` as ended (at `now`). */
export function reconcileRuns(list: Run[], alive: Set<string>, now: number): Run[] {
  return list.map((r) => (r.endedAt || alive.has(r.terminalId) ? r : { ...r, endedAt: now }))
}

export function endRun(list: Run[], terminalId: string, now: number): Run[] {
  return list.map((r) => (r.terminalId === terminalId && !r.endedAt ? { ...r, endedAt: now } : r))
}

interface RunsStore {
  root: string | null
  runs: Run[]
  set(root: string, runs: Run[]): void
}

export const useRuns = create<RunsStore>((set) => ({
  root: null,
  runs: [],
  set: (root, runs) => set({ root, runs }),
}))

const watched = new Map<string, () => void>()

/** Store `runs` of `root` (project storage follows the active project: only while it is `root`). */
async function save(ctx: PluginContext, root: string, runs: Run[]): Promise<void> {
  if (useRuns.getState().root === root) useRuns.getState().set(root, runs)
  if (ctx.project.current()?.root !== root) return
  await ctx.storage.set(KEY, runs as never, 'project').catch(() => {})
}

async function load(ctx: PluginContext): Promise<Run[]> {
  return ((await ctx.storage.get<Run[]>(KEY, 'project').catch(() => undefined)) ?? []) as Run[]
}

/** Follow the exit of a running run's terminal (once per terminal). */
function watch(ctx: PluginContext, root: string, run: Run): void {
  if (run.endedAt || watched.has(run.terminalId)) return
  try {
    const off = ctx.terminals.onExit(run.terminalId, () => {
      off()
      watched.delete(run.terminalId)
      const cur = useRuns.getState()
      const list = cur.root === root ? cur.runs : []
      void save(ctx, root, endRun(list, run.terminalId, Date.now()))
    })
    watched.set(run.terminalId, off)
  } catch (e) {
    ctx.log.debug('terminals.onExit:', e)
  }
}

/** Load the runs of the active project, end those whose terminal is gone and follow the rest. */
export async function refreshRuns(ctx: PluginContext): Promise<void> {
  const root = ctx.project.current()?.root
  if (!root) return
  let runs = await load(ctx)
  if (runs.some((r) => !r.endedAt)) {
    try {
      const alive = new Set((await ctx.terminals.list()).map((t) => t.id))
      runs = reconcileRuns(runs, alive, Date.now())
    } catch (e) {
      ctx.log.debug('terminals.list:', e)
    }
  }
  if (ctx.project.current()?.root !== root) return
  useRuns.getState().set(root, runs)
  for (const r of runs) watch(ctx, root, r)
}

/** Record a launched run in `root`. */
export async function recordRun(ctx: PluginContext, root: string, run: Run): Promise<void> {
  const cur = useRuns.getState()
  const list = cur.root === root ? cur.runs : await load(ctx)
  const next = addRun(list, run)
  useRuns.getState().set(root, next)
  await save(ctx, root, next)
  watch(ctx, root, run)
}

/** Forget the runs that ended. */
export async function clearEnded(ctx: PluginContext, root: string): Promise<void> {
  const next = useRuns.getState().runs.filter((r) => !r.endedAt)
  await save(ctx, root, next)
}

/** Bring the run's terminal to the front. */
export async function focusRun(ctx: PluginContext, run: Run): Promise<void> {
  await ctx.terminals.focus(run.terminalId)
}
