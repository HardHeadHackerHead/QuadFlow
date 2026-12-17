/**
 * Pins of a project (pins.ts), shared by every view: read from `renders/pins.json` in the
 * plugin's `projectPluginLocal` scope, followed on disk (the CLI pins with `--pin`), written on
 * pin / unpin. Hosts with plugin API 1.11 address the project explicitly, so pins of a project
 * stay its own across project switches.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { RENDERS_DIR } from './detect.ts'
import { parsePins, PINS_FILE, pinsText, setPinned, type Pin, type PinOptions } from './pins.ts'
import { supportsProjectRoot } from './answers.ts'
import { watchRenders } from './renderWatch.ts'

interface Slot {
  pins: Pin[]
  ready: boolean
  listeners: Set<() => void>
  users: number
  off: () => void
  loading: Promise<void> | null
}
const slots = new Map<string, Slot>()
const NONE: Pin[] = []

const key = (root: string | null) => (root ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const opts = (ctx: PluginContext, root: string | null) => (root && supportsProjectRoot(ctx) ? { projectRoot: root } : undefined)

function slot(root: string | null): Slot {
  const k = key(root)
  let s = slots.get(k)
  if (!s) slots.set(k, (s = { pins: NONE, ready: false, listeners: new Set(), users: 0, off: () => {}, loading: null }))
  return s
}
const notify = (s: Slot) => {
  for (const l of [...s.listeners]) l()
}

async function load(ctx: PluginContext, root: string | null, s: Slot) {
  let text: string | null = null
  try {
    const st = await ctx.fs.stat(PINS_FILE, 'projectPluginLocal', opts(ctx, root))
    if (st?.kind === 'file') text = await ctx.fs.readText(PINS_FILE, 'projectPluginLocal', opts(ctx, root))
  } catch {
    /* none yet */
  }
  const pins = parsePins(text)
  if (!s.ready || JSON.stringify(pins) !== JSON.stringify(s.pins)) {
    s.pins = pins
    s.ready = true
    notify(s)
  }
}

/** Follow the pins of `root` while subscribed. */
function follow(ctx: PluginContext, root: string | null, l: () => void): () => void {
  const s = slot(root)
  s.listeners.add(l)
  if (s.users++ === 0) {
    s.loading = load(ctx, root, s)
    const o = opts(ctx, root)
    s.off = watchRenders(ctx, { scope: 'projectPluginLocal', projectRoot: o?.projectRoot ?? null, dir: RENDERS_DIR }, (name) => {
      if (name === 'pins.json') void load(ctx, root, s)
    })
  }
  return () => {
    s.listeners.delete(l)
    if (--s.users === 0) {
      s.off()
      s.off = () => {}
    }
  }
}

/** The pins of the project at `root` (null: the active project). */
export function usePins(ctx: PluginContext | undefined, root: string | null): Pin[] {
  const sub = useCallback((l: () => void) => (ctx ? follow(ctx, root, l) : () => {}), [ctx, root])
  const get = useCallback(() => (ctx ? slot(root).pins : NONE), [ctx, root])
  return useSyncExternalStore(sub, get)
}

/**
 * Pin or unpin a page of the project at `root` (a pin made here is the user's unless `o.by` says
 * otherwise; `o.allChats` shows it in every chat of the project).
 */
export async function setPin(ctx: PluginContext, root: string | null, id: string, title: string, on: boolean, o: PinOptions = { by: 'user' }): Promise<void> {
  const s = slot(root)
  if (!s.ready) await (s.loading ?? load(ctx, root, s))
  if (!on && !s.pins.some((p) => p.id === id)) return
  s.pins = setPinned(s.pins, id, on, title, new Date(), o)
  notify(s)
  const dir = opts(ctx, root)
  await ctx.fs.writeText(PINS_FILE, pinsText(s.pins), 'projectPluginLocal', dir)
}

/** Keeps the pins of a project loaded while mounted (e.g. a tile that only writes). */
export function useFollowPins(ctx: PluginContext | undefined, root: string | null) {
  useEffect(() => (ctx ? follow(ctx, root, () => {}) : undefined), [ctx, root])
}
