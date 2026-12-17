/**
 * One `fs.watch` per renders folder (scope, project, dir), shared by everything that follows a
 * render's files: answers and waiting markers (answers.ts), live updates and data (liveStore.ts),
 * pins (pinStore.ts). Subscribers get the changed file names.
 */
import type { Disposable, PluginContext } from '@quadflow/plugin-api'

export interface WatchLoc {
  scope: 'pluginData' | 'projectPluginLocal' | 'home'
  projectRoot: string | null
  dir: string
}

const watchers = new Map<string, { off: Disposable; subs: Set<(name: string) => void> }>()

export const watchKey = (loc: WatchLoc): string => `${loc.scope}|${loc.projectRoot ?? ''}|${loc.dir}`

/** Call `cb(fileName)` when a file in the folder changes. Returns the unsubscribe. */
export function watchRenders(ctx: PluginContext, loc: WatchLoc, cb: (name: string) => void): () => void {
  const key = watchKey(loc)
  let w = watchers.get(key)
  if (!w) {
    const subs = new Set<(name: string) => void>()
    const onChange = (ev: { paths: string[] }) => {
      const names = new Set(ev.paths.map((p) => p.split(/[\\/]/).pop() ?? ''))
      for (const n of names) if (n) for (const s of [...subs]) s(n)
    }
    const entry: { off: Disposable; subs: Set<(name: string) => void> } = { off: () => {}, subs }
    const start = () => {
      try {
        entry.off = loc.projectRoot ? ctx.fs.watch(loc.dir, loc.scope, { projectRoot: loc.projectRoot }, onChange) : ctx.fs.watch(loc.dir, loc.scope, onChange)
      } catch {
        // No watcher (the folder may not exist yet): periodic re-checks and saves still work.
      }
    }
    if (loc.scope === 'pluginData') {
      // The plugin's own app-wide folders may not exist yet (a fresh install): make them first, so
      // the watch sees what the CLI writes there later.
      let stopped = false
      entry.off = () => void (stopped = true)
      void ctx.fs
        .mkdir(loc.dir, 'pluginData')
        .catch(() => undefined)
        .then(() => {
          if (!stopped) start()
        })
    } else start()
    w = entry
    watchers.set(key, w)
  }
  w.subs.add(cb)
  return () => {
    const cur = watchers.get(key)
    if (!cur) return
    cur.subs.delete(cb)
    if (cur.subs.size === 0) {
      try {
        cur.off()
      } catch {
        /* already gone */
      }
      watchers.delete(key)
    }
  }
}
