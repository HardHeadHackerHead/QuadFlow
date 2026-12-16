/**
 * Popping a shown page out of the chat: the `page` tile (PageTile.tsx) shows one page on its own,
 * in a pane next to the terminals (instance state `{ page: PageRef }`), or in a flyout. A flyout
 * keeps one instance whose state the host does not set on open, so the page a flyout should show
 * is handed over here (`flyoutPage`) and the flyout follows it.
 */
import type { JsonValue, PluginContext } from '@quadflow/plugin-api'
import { isRenderId } from './detect.ts'

export interface PageRef {
  id: string
  title: string
  /** The absolute path `quadflow show` printed (finds pages of worktrees), when known. */
  file: string | null
  /** The project the page belongs to. */
  projectRoot: string | null
}

export const PAGE_TILE = 'page'
export const GALLERY_TILE = 'gallery'

export function pageRefFrom(state: JsonValue | undefined): PageRef | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null
  const p = (state as Record<string, unknown>).page as Record<string, unknown> | undefined
  if (!p || typeof p.id !== 'string' || !isRenderId(p.id)) return null
  return {
    id: p.id,
    title: typeof p.title === 'string' ? p.title : p.id,
    file: typeof p.file === 'string' ? p.file : null,
    projectRoot: typeof p.projectRoot === 'string' ? p.projectRoot : null,
  }
}

export const pageState = (ref: PageRef): JsonValue => ({ page: { id: ref.id, title: ref.title, file: ref.file, projectRoot: ref.projectRoot } })

let flyout: PageRef | null = null
const flyoutListeners = new Set<() => void>()
export const flyoutPage = (): PageRef | null => flyout
export function setFlyoutPage(ref: PageRef | null) {
  flyout = ref
  for (const l of [...flyoutListeners]) l()
}
export function onFlyoutPage(l: () => void): () => void {
  flyoutListeners.add(l)
  return () => flyoutListeners.delete(l)
}

/** Open a page in its own tile: a pane next to the active one (default) or the flyout. */
export async function popOutPage(ctx: PluginContext, ref: PageRef, where: 'pane' | 'flyout' = 'pane'): Promise<string> {
  if (where === 'flyout') {
    setFlyoutPage(ref)
    return ctx.ui.openTile(PAGE_TILE, { placement: 'flyout' })
  }
  return ctx.ui.openTile(PAGE_TILE, { state: pageState(ref), placement: 'split-active' })
}

/** Open the project Gallery (all sessions' pages, images and published links). */
export function openGallery(ctx: PluginContext, where: 'pane' | 'flyout' = 'pane'): Promise<string> {
  return ctx.ui.openTile(GALLERY_TILE, where === 'flyout' ? { placement: 'flyout' } : { placement: 'split-active' })
}
