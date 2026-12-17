/**
 * `ui.decorate` (API 1.13): small badges plugins put in tile headers — terminals, agents, other
 * plugins' tiles. Data only: the shell draws them in a fixed slot after the title
 * (`TileDecorations`), so a plugin cannot change or cover another tile. At most
 * {@link MAX_PER_PLUGIN} per plugin and tile; text is clamped. The user can hide one plugin's
 * badges everywhere (app setting `shell/toolbar.hiddenDecorations`); they are cleared when the plugin unloads.
 */
import { create } from 'zustand'
import type { TileDecoration } from '@quadflow/plugin-api'

export const MAX_PER_PLUGIN = 2


const DOTS = new Set(['success', 'warning', 'error', 'info', 'muted', 'primary'])

export interface ShownDecoration extends TileDecoration {
  pluginId: string
  key: string
}

interface DecorationState {
  /** tileId → `${pluginId}\u0000${key}` → decoration */
  byTile: Record<string, Record<string, ShownDecoration>>
}

export const useDecorations = create<DecorationState>(() => ({ byTile: {} }))

function clean(d: TileDecoration): TileDecoration {
  const text = (s: unknown, n: number) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, n) : undefined)
  return {
    label: text(d.label, 32),
    tooltip: text(d.tooltip, 300),
    dot: typeof d.dot === 'string' && DOTS.has(d.dot) ? d.dot : undefined,
    // Only the plugin's own commands: a badge never runs another plugin's.
    command: text(d.command, 64)?.includes('/') ? undefined : text(d.command, 64),
  }
}

/** Set (or with `d === null` remove) `pluginId`'s decoration `key` on `tileId`. */
export function decorate(pluginId: string, tileId: string, d: TileDecoration | null, key = 'default'): void {
  if (typeof tileId !== 'string' || !tileId) return
  useDecorations.setState((s) => {
    const tile = { ...(s.byTile[tileId] ?? {}) }
    const k = `${pluginId}\u0000${key}`
    if (d === null) {
      if (!(k in tile)) return s
      delete tile[k]
    } else {
      const mine = Object.keys(tile).filter((x) => x.startsWith(`${pluginId}\u0000`) && x !== k)
      if (mine.length >= MAX_PER_PLUGIN) return s
      const c = clean(d)
      if (!c.label && !c.dot) return s
      tile[k] = { ...c, pluginId, key }
    }
    const byTile = { ...s.byTile }
    if (Object.keys(tile).length) byTile[tileId] = tile
    else delete byTile[tileId]
    return { byTile }
  })
}

/** Remove every decoration of `pluginId` (it unloaded), or only those on `tileId`. */
export function clearDecorations(pluginId: string, tileId?: string): void {
  useDecorations.setState((s) => {
    const byTile: DecorationState['byTile'] = {}
    for (const [t, ds] of Object.entries(s.byTile)) {
      const keep = Object.fromEntries(Object.entries(ds).filter(([, d]) => d.pluginId !== pluginId || (tileId !== undefined && t !== tileId)))
      if (Object.keys(keep).length) byTile[t] = keep
    }
    return { byTile }
  })
}
