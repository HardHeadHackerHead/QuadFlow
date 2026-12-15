/**
 * Native file drops (files / folders dragged from the OS onto a QuadFlow window): the pure parts —
 * where the drop lands and what a terminal gets typed. The listener lives in
 * `src/plugins/nativeFileDrop.ts`; plugins receive drops through `ui.onFileDrop` (API 1.5).
 *
 * No DOM or Tauri imports, so `scripts/unit/fileDrop.test.ts` runs it under plain Node.
 */

/** The bits of `Element` the hit test needs (fakes in unit tests). */
export interface DropElement {
  closest(selector: string): DropElement | null
  getAttribute(name: string): string | null
}

/** Where a native drop lands. `el` is the element to highlight. */
export type DropTarget<E extends DropElement = DropElement> =
  | { kind: 'plugin'; pluginId: string; instanceId: string; terminalId?: string; el: E }
  | { kind: 'terminal'; terminalId: string; el: E }

/** Markup the hit test reads (set by TileHost, TerminalView and TerminalTileContent). */
export const DROP_ATTRS = {
  /** TileHost root: `data-plugin-id` + `data-plugin-instance`. */
  pluginInstance: 'data-plugin-instance',
  pluginId: 'data-plugin-id',
  /** The wrapper of a plugin terminal view inside a terminal tile. */
  terminalView: 'data-terminal-view',
  /** A terminal tile (pane + views) — its terminal id. */
  terminalTile: 'data-qf-terminal-tile',
  /** The xterm pane of a terminal (also in floating windows) — its terminal id. */
  terminal: 'data-qf-terminal',
} as const

/**
 * Resolve the drop target under the cursor from the hit element (`document.elementFromPoint`).
 *
 * - inside a plugin tile (a tool tile, flyout or terminal view) whose plugin listens
 *   (`wantsDrops(pluginId)`) → that plugin (with `terminalId` for a terminal view);
 * - inside a terminal (its pane, or a view of a plugin that does not listen) → the terminal,
 *   which gets the paths typed in;
 * - anything else → `null` (no highlight, the drop is ignored).
 */
export function resolveDropTarget<E extends DropElement>(hit: E | null, wantsDrops: (pluginId: string) => boolean): DropTarget<E> | null {
  if (!hit) return null
  // Both attributes: a sandboxed tile's iframe carries `data-plugin-instance` alone.
  const tileEl = hit.closest(`[${DROP_ATTRS.pluginId}][${DROP_ATTRS.pluginInstance}]`) as E | null
  const terminalTile = hit.closest(`[${DROP_ATTRS.terminalTile}]`) as E | null
  if (tileEl) {
    const pluginId = tileEl.getAttribute(DROP_ATTRS.pluginId)
    const instanceId = tileEl.getAttribute(DROP_ATTRS.pluginInstance)
    const inView = !!tileEl.closest(`[${DROP_ATTRS.terminalView}]`)
    const terminalId = inView ? terminalTile?.getAttribute(DROP_ATTRS.terminalTile) ?? undefined : undefined
    if (pluginId && instanceId && wantsDrops(pluginId)) {
      return terminalId ? { kind: 'plugin', pluginId, instanceId, terminalId, el: tileEl } : { kind: 'plugin', pluginId, instanceId, el: tileEl }
    }
    // A terminal view that does not take drops: the terminal behind it does.
    if (terminalId && terminalTile) return { kind: 'terminal', terminalId, el: terminalTile }
    // A tool tile nested in a terminal tile is not a thing; any other plugin tile ignores drops.
    return null
  }
  const termEl = hit.closest(`[${DROP_ATTRS.terminal}]`) as E | null
  const terminalId = termEl?.getAttribute(DROP_ATTRS.terminal) ?? terminalTile?.getAttribute(DROP_ATTRS.terminalTile)
  if (!terminalId) return null
  return { kind: 'terminal', terminalId, el: terminalTile ?? (termEl as E) }
}

/** Same target (for enter/leave bookkeeping while the cursor moves). */
export function sameDropTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  if (!a || !b) return a === b
  if (a.kind === 'terminal' || b.kind === 'terminal') {
    return a.kind === b.kind && a.terminalId === b.terminalId && a.el === b.el
  }
  return a.pluginId === b.pluginId && a.instanceId === b.instanceId && a.el === b.el
}

/** Characters that make a shell split or interpret a path (quotes needed). */
const NEEDS_QUOTES = /[\s"'`$&|;<>()^%!,=\[\]{}*?#~]/

/**
 * One path as typed into a terminal: unchanged when it is safe, else double-quoted (like Windows
 * Terminal / VS Code). Embedded `"` (not valid in Windows names) are backslash-escaped.
 */
export function quoteTerminalPath(path: string): string {
  if (path === '' || !NEEDS_QUOTES.test(path)) return path
  return `"${path.replace(/"/g, '\\"')}"`
}

/**
 * What a terminal gets typed for dropped paths: each quoted when needed, space-separated, with a
 * trailing space so the user can keep typing. Agent-agnostic on purpose: agent CLIs that support
 * pasted paths (e.g. images as attachments) recognize plain paths themselves.
 */
export function terminalTextForPaths(paths: string[]): string {
  const ps = paths.filter((p) => p.length > 0)
  return ps.length === 0 ? '' : `${ps.map(quoteTerminalPath).join(' ')} `
}

/** Tauri reports drag positions in physical px of the webview; the DOM wants CSS px. */
export function physicalToCss(pos: { x: number; y: number }, scaleFactor: number): { x: number; y: number } {
  const s = scaleFactor > 0 ? scaleFactor : 1
  return { x: pos.x / s, y: pos.y / s }
}
