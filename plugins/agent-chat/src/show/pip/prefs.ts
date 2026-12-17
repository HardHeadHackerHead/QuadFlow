/**
 * Picture-in-picture prefs per chat (model.ts `PipStore`), kept in the plugin's global storage so
 * they survive project switches and restarts. Read once, written 400 ms after the last change.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { EMPTY_STORE, parseStore, rememberPrefs, STORE_KEY, type PipPrefs, type PipStore } from './model.ts'

let store: PipStore | null = null
let loading: Promise<PipStore> | null = null
let timer = 0

export function loadPipStore(ctx: PluginContext): Promise<PipStore> {
  if (store) return Promise.resolve(store)
  if (!loading)
    loading = (async () => {
      try {
        store = parseStore(await ctx.storage.get(STORE_KEY, 'global'))
      } catch {
        store = EMPTY_STORE
      }
      return store
    })()
  return loading
}

/** The store as read (null until {@link loadPipStore} resolved). */
export const pipStore = (): PipStore | null => store

export function savePipPrefs(ctx: PluginContext, key: string, prefs: PipPrefs) {
  store = rememberPrefs(store ?? EMPTY_STORE, key, prefs)
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    if (store) void ctx.storage.set(STORE_KEY, store as unknown as Parameters<PluginContext['storage']['set']>[1], 'global').catch(() => undefined)
  }, 400)
}
