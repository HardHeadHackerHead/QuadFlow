/**
 * Native file drops: files / folders dragged from the OS (Explorer, Finder, the desktop) onto a
 * QuadFlow window.
 *
 * Tauri's native drag-drop handler stays on (`dragDropEnabled`, the default): on Windows the
 * webview then never sees OS drops as HTML5 events, but Tauri reports them with absolute paths —
 * which HTML5 drops cannot give a webview at all. In-app HTML5 drags (layout, file tree, issue
 * cards) are unaffected. This module listens to those events (`getCurrentWebview().onDragDropEvent`),
 * hit-tests the tile under the cursor (`resolveDropTarget`), highlights it, and routes the drop:
 *
 * - a plugin tile / terminal view whose plugin listens (`ui.onFileDrop`, API 1.5): `enter` /
 *   `over` / `leave` / `drop` events; on `drop` the paths join that plugin's fs `absolute`
 *   allowlist first (`plugins_allow_dropped_paths`, which only grants paths of the last real
 *   native drop);
 * - a terminal: the paths are typed into the PTY, quoted when needed, space-separated.
 *
 * Installed once per window (main and floating windows).
 */
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { FileDropEvent } from '@quadflow/plugin-api'
import { commands } from '../generated/bindings'
import { terminalApi } from '../lib/tauri-api'
import { getTerminal } from '../lib/terminalRegistry'
import { physicalToCss, resolveDropTarget, sameDropTarget, terminalTextForPaths, type DropTarget } from '../lib/fileDrop'
import { dispatchFileDrop, wantsFileDrops } from './hostApi/fileDrop'

type Target = DropTarget<Element>

/** A native drag as the router sees it (also what the GUI harness feeds `__qfNativeFileDrop`). */
export type NativeDragEvent =
  | { type: 'enter'; paths: string[]; position: { x: number; y: number } }
  | { type: 'over'; position: { x: number; y: number } }
  | { type: 'drop'; paths: string[]; position: { x: number; y: number } }
  | { type: 'leave' }

let installed = false
let paths: string[] = []
let current: Target | null = null
let highlight: HTMLDivElement | null = null

function targetAt(css: { x: number; y: number }): Target | null {
  return resolveDropTarget<Element>(document.elementFromPoint(css.x, css.y), wantsFileDrops)
}

function showHighlight(t: Target | null) {
  if (!t) {
    highlight?.remove()
    highlight = null
    return
  }
  if (!highlight) {
    highlight = document.createElement('div')
    highlight.setAttribute('data-qf-file-drop-highlight', '')
    highlight.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483000;border:2px dashed rgb(var(--qf-primary, 99 102 241));' +
      'background:rgb(var(--qf-primary, 99 102 241) / 0.08);border-radius:8px;box-sizing:border-box;transition:all 60ms ease-out'
    document.body.appendChild(highlight)
  }
  const box = (t.kind === 'terminal' ? t.el.closest('.mosaic-window') : null) ?? t.el
  const r = box.getBoundingClientRect()
  highlight.style.left = `${r.left}px`
  highlight.style.top = `${r.top}px`
  highlight.style.width = `${r.width}px`
  highlight.style.height = `${r.height}px`
  highlight.setAttribute('data-target', t.kind === 'terminal' ? `terminal:${t.terminalId}` : `plugin:${t.pluginId}:${t.instanceId}`)
}

function send(t: Target | null, kind: FileDropEvent['kind'], css?: { x: number; y: number }, ps = paths) {
  if (!t || t.kind !== 'plugin') return
  const e: FileDropEvent = { kind, paths: ps, instanceId: t.instanceId }
  if (t.terminalId) e.terminalId = t.terminalId
  if (css) {
    e.x = css.x
    e.y = css.y
  }
  dispatchFileDrop(t.pluginId, e)
}

/** Move the drag to `next`: `leave` the old target, `enter` the new one. */
function retarget(next: Target | null, css: { x: number; y: number }) {
  if (sameDropTarget(current, next)) {
    send(current, 'over', css)
  } else {
    send(current, 'leave')
    current = next
    send(current, 'enter', css)
  }
  showHighlight(current)
}

async function dropOn(t: Target | null, dropped: string[], css: { x: number; y: number }) {
  if (!t || dropped.length === 0) return
  if (t.kind === 'terminal') {
    const text = terminalTextForPaths(dropped)
    if (!text) return
    await terminalApi.write(t.terminalId, text)
    getTerminal(t.terminalId)?.focus()
    return
  }
  let granted = dropped
  try {
    const r = await commands.pluginsAllowDroppedPaths(t.pluginId, dropped)
    if (r.status === 'ok') granted = r.data
    else console.warn('[file-drop] allow paths:', r.error)
  } catch (e) {
    console.warn('[file-drop] allow paths:', e)
  }
  // Paths the host did not grant (not part of a real native drop) are still reported, but are
  // not readable through the `absolute` scope.
  if (granted.length < dropped.length) console.warn('[file-drop] some paths were not granted', { dropped, granted })
  send(t, 'drop', css, dropped)
}

/** Handle one native drag event (exported for the GUI harness, which cannot fake an OS drag). */
export async function handleNativeDrag(ev: NativeDragEvent): Promise<void> {
  const scale = window.devicePixelRatio || 1
  switch (ev.type) {
    case 'enter': {
      paths = ev.paths
      // No paths: not a file drag (e.g. text from another app) — nothing to route.
      if (paths.length === 0) return
      const css = physicalToCss(ev.position, scale)
      retarget(targetAt(css), css)
      return
    }
    case 'over': {
      if (paths.length === 0) return
      const css = physicalToCss(ev.position, scale)
      retarget(targetAt(css), css)
      return
    }
    case 'drop': {
      const css = physicalToCss(ev.position, scale)
      const t = targetAt(css)
      if (!sameDropTarget(current, t)) send(current, 'leave')
      const dropped = ev.paths.length > 0 ? ev.paths : paths
      current = null
      paths = []
      showHighlight(null)
      await dropOn(t, dropped, css)
      return
    }
    case 'leave':
      send(current, 'leave')
      current = null
      paths = []
      showHighlight(null)
      return
  }
}

export function installNativeFileDrop(): void {
  if (installed) return
  installed = true
  ;(window as unknown as { __qfNativeFileDrop?: typeof handleNativeDrag }).__qfNativeFileDrop = handleNativeDrag
  try {
    void getCurrentWebview()
      .onDragDropEvent((e) => void handleNativeDrag(e.payload as NativeDragEvent).catch((err) => console.error('[file-drop]', err)))
      .catch((err) => console.warn('[file-drop] listener:', err))
  } catch (err) {
    // Not in a Tauri webview (plain Vite dev server).
    console.warn('[file-drop] unavailable:', err)
  }
}
