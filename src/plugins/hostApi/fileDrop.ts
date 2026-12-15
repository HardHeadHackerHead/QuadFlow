/**
 * `ui.onFileDrop` (API 1.5): listeners per plugin. The shell's native drop router
 * (`src/plugins/nativeFileDrop.ts`) asks {@link wantsFileDrops} while the user drags and
 * {@link dispatchFileDrop}s to the plugin whose tile is under the cursor. Sandboxed frames get the
 * same events: their host context's `ui.onFileDrop` is subscribed over RPC.
 */
import type { Disposable, FileDropEvent } from '@quadflow/plugin-api'

const listeners = new Map<string, Set<(e: FileDropEvent) => void>>()

export function onFileDrop(pluginId: string, cb: (e: FileDropEvent) => void): Disposable {
  let ls = listeners.get(pluginId)
  if (!ls) listeners.set(pluginId, (ls = new Set()))
  ls.add(cb)
  return () => {
    ls!.delete(cb)
    if (ls!.size === 0) listeners.delete(pluginId)
  }
}

/** Does `pluginId` listen for file drops (its tiles are drop targets)? */
export function wantsFileDrops(pluginId: string): boolean {
  return (listeners.get(pluginId)?.size ?? 0) > 0
}

export function dispatchFileDrop(pluginId: string, e: FileDropEvent): void {
  listeners.get(pluginId)?.forEach((cb) => {
    try {
      cb(e)
    } catch (err) {
      console.error(`[plugins] ${pluginId} onFileDrop:`, err)
    }
  })
}
