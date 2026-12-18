/**
 * Pane behaviour a plugin declares in its manifest (`contributes.tiles[].pane`, API 1.15):
 * a minimum size in pixels and how the header bar shows.
 */
import type { MosaicNode } from 'react-mosaic-component'
import type { PaneHeader } from '../generated/bindings'
import type { TerminalState, ToolConfig, ToolInstance } from '../types'
import { getToolContribution } from '../plugins/tools'
import { findTerminalView, updateTerminalView } from '../plugins/terminalViews'
import { usePluginRegistry } from '../plugins/registry'
import { useToolStore } from '../stores/toolStore'
import { useAppSettingsStore } from '../stores/appSettingsStore'

/** A divider next to a pane that declares no minimum stops at this share of its split (the old behaviour). */
export const DEFAULT_MIN_PERCENT = 20

export type PaneHeaderMode = PaneHeader

const HEADER_MODES: readonly string[] = ['always', 'auto', 'overlay']

const asHeaderMode = (m: unknown): PaneHeaderMode | null =>
  typeof m === 'string' && HEADER_MODES.includes(m) ? (m as PaneHeaderMode) : null

/*
 * Which header mode a pane gets, first match wins:
 *   1. the user's choice for this pane (right-click its header → "This pane");
 *   2. the user's choice for every pane of its kind ("All Chat panes": one plugin tile, one
 *      terminal view, or plain terminals) — Settings key `appearance/paneHeaderByKind`;
 *   3. what the plugin declares for that tile (`pane.header` in its manifest);
 *   4. the app-wide default (Settings → Appearance → Pane Header Bars).
 */

/** The app-wide default (Settings → Appearance → Pane Header Bars). */
export function appHeaderMode(): PaneHeaderMode {
  return asHeaderMode(useAppSettingsStore.getState().theme.paneHeader) ?? 'always'
}

/** A kind of pane: one plugin tile, one terminal view, or plain terminals. */
export interface PaneKind {
  /** `<pluginId>/<tileId>`, `view:<pluginId>/<viewId>`, or `terminal`. */
  key: string
  /** For the menu: "All <label> panes". */
  label: string
  /** What the plugin declares, or null. */
  declared: PaneHeaderMode | null
}

/** The user's choice for every pane of a kind, or null. */
export function kindHeaderMode(kind: PaneKind): PaneHeaderMode | null {
  return asHeaderMode(useAppSettingsStore.getState().theme.paneHeaderByKind?.[kind.key])
}

/** What a pane of this kind gets when the user picked nothing for the kind: the plugin's, else the app-wide one. */
export function kindDefaultHeaderMode(kind: PaneKind): PaneHeaderMode {
  return kind.declared ?? appHeaderMode()
}

/** The mode a pane of this kind has when nothing is chosen for the pane itself. */
export function kindEffectiveHeaderMode(kind: PaneKind): PaneHeaderMode {
  return kindHeaderMode(kind) ?? kindDefaultHeaderMode(kind)
}

export function setKindHeaderMode(kind: PaneKind, mode: PaneHeaderMode | null): void {
  useAppSettingsStore.getState().setPaneHeaderForKind(kind.key, mode)
}

// ---- tool panes ----

export function toolPaneKind(config: ToolConfig | undefined): PaneKind {
  const c = getToolContribution(config)
  return {
    key: config ? `${config.pluginId}/${config.contributionId}` : 'unknown',
    label: c?.title ?? config?.name ?? 'Tool',
    declared: (c?.kind === 'tile' ? c.tile.pane?.header : null) ?? null,
  }
}

/** The user's choice for one pane (kept in the instance's metadata), or null. */
export function userHeaderMode(instance: ToolInstance): PaneHeaderMode | null {
  return asHeaderMode(instance.metadata?.headerMode)
}

export function paneHeaderMode(instance: ToolInstance, config: ToolConfig | undefined): PaneHeaderMode {
  return userHeaderMode(instance) ?? kindEffectiveHeaderMode(toolPaneKind(config))
}

/** Set (or with null, clear) the user's header choice for a pane. */
export function setUserHeaderMode(instance: ToolInstance, mode: PaneHeaderMode | null): void {
  const metadata = { ...(instance.metadata ?? {}) }
  if (mode) metadata.headerMode = mode
  else delete metadata.headerMode
  useToolStore.getState().updateTool(instance.id, { metadata })
}

// ---- terminals ----

/** A terminal showing a plugin view (e.g. Chat) is that view's kind; otherwise a plain terminal. */
export function terminalPaneKind(t: TerminalState): PaneKind {
  const key = t.view?.view
  const entry = key ? findTerminalView(key) : null
  if (!entry) return { key: 'terminal', label: 'Terminal', declared: null }
  const tile = usePluginRegistry.getState().contributions?.tiles.find((c) => c.pluginId === entry.pluginId && c.contribution.id === entry.view.tile)
  return { key: `view:${entry.key}`, label: entry.view.title, declared: tile?.contribution.pane?.header ?? null }
}

export function terminalUserHeaderMode(t: TerminalState): PaneHeaderMode | null {
  return asHeaderMode(t.view?.header)
}

export function terminalHeaderMode(t: TerminalState): PaneHeaderMode {
  return terminalUserHeaderMode(t) ?? kindEffectiveHeaderMode(terminalPaneKind(t))
}

/** Set (or with null, clear) the user's header choice for a terminal pane. */
export function setTerminalHeaderMode(t: TerminalState, mode: PaneHeaderMode | null): void {
  updateTerminalView(t.id, { header: mode ?? undefined })
}

/** Window classes for the header mode (`is-focused` lets `auto` show the bar while focused). */
export function paneHeaderClasses(mode: PaneHeaderMode, focused: boolean): string {
  if (mode === 'always') return ''
  return `header-${mode}${focused ? ' is-focused' : ''}`
}

/** `[width, height]` the leaf may shrink to, or null when it declares none. */
export function leafMinSize(id: string): [number, number] | null {
  const { toolInstances, toolConfigs } = useToolStore.getState()
  const inst = toolInstances.get(id)
  if (!inst) return null
  const c = getToolContribution(toolConfigs.get(inst.configId))
  const m = c?.kind === 'tile' ? c.tile.pane?.minSize : null
  return m ? [m[0], m[1]] : null
}

type MinOf = (id: string) => [number, number] | null

/** Pixels a subtree needs along an axis (0 = width), or null when a leaf in it declares nothing. */
function minAlong(node: MosaicNode<string>, axis: 0 | 1, minOf: MinOf): number | null {
  if (typeof node === 'string') return minOf(node)?.[axis] ?? null
  const a = minAlong(node.first, axis, minOf)
  const b = minAlong(node.second, axis, minOf)
  if (a === null || b === null) return null
  const stacked = (node.direction === 'row') === (axis === 0)
  return stacked ? a + b : Math.max(a, b)
}

function clampSplit(node: Exclude<MosaicNode<string>, string>, w: number, h: number, minOf: MinOf): number {
  const p = node.splitPercentage ?? 50
  const axis = node.direction === 'row' ? 0 : 1
  const total = axis === 0 ? w : h
  if (total <= 0) return p
  const a = minAlong(node.first, axis, minOf)
  const b = minAlong(node.second, axis, minOf)
  const lo = a === null ? DEFAULT_MIN_PERCENT : Math.min(100, (a / total) * 100)
  const hi = b === null ? 100 - DEFAULT_MIN_PERCENT : Math.max(0, 100 - (b / total) * 100)
  if (lo > hi) return (lo + hi) / 2
  return Math.min(hi, Math.max(lo, p))
}

/**
 * Keep the dividers the user moved (those whose percentage differs from `prev`) within each
 * side's minimum: the pixels its panes declare, else {@link DEFAULT_MIN_PERCENT}. Splits that did
 * not move are left as they are. `w`/`h` are the layout's size in pixels.
 */
export function clampPaneSizes(
  prev: MosaicNode<string> | null,
  next: MosaicNode<string> | null,
  w: number,
  h: number,
  minOf: MinOf = leafMinSize,
): MosaicNode<string> | null {
  if (next === null || typeof next === 'string') return next
  const old = prev !== null && typeof prev !== 'string' && prev.direction === next.direction ? prev : null
  const moved = !old || (old.splitPercentage ?? 50) !== (next.splitPercentage ?? 50)
  const p = moved ? clampSplit(next, w, h, minOf) : next.splitPercentage ?? 50
  const fw = next.direction === 'row' ? (w * p) / 100 : w
  const fh = next.direction === 'row' ? h : (h * p) / 100
  const first = clampPaneSizes(old?.first ?? null, next.first, fw, fh, minOf)
  const second = clampPaneSizes(old?.second ?? null, next.second, next.direction === 'row' ? w - fw : w, next.direction === 'row' ? h : h - fh, minOf)
  if (first === next.first && second === next.second && p === (next.splitPercentage ?? 50)) return next
  return { ...next, first: first!, second: second!, splitPercentage: p }
}
