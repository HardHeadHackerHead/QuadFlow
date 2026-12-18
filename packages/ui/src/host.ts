import { useEffect, useId } from 'react'

/**
 * Host bridge. `@quadflow/ui` never imports shell code; the shell (or the
 * sandbox runtime, which forwards over RPC) wires these in once at startup:
 *
 *   configureUi({ overlay: { register, unregister }, toast: (t) => … })
 *
 * Until configured, overlays are tracked only locally and toasts render through
 * the kit's own <Toaster/> (if mounted).
 */
export interface OverlayBridge {
  register(id: string): void
  unregister(id: string): void
}

export type ToastKind = 'info' | 'success' | 'warning' | 'error'

/** A button on a toast. */
export interface ToastAction {
  label: string
  onClick: () => void
  /** An icon name of this kit (`ICONS`); with `iconOnly` the label becomes the tooltip. */
  icon?: string
  iconOnly?: boolean
  /** The filled, accented button (at most one). */
  primary?: boolean
  /** Keep the toast open after the click (default: it closes). */
  keepOpen?: boolean
}

export interface ToastOptions {
  /** The body line. */
  message?: string
  title?: string
  kind?: ToastKind
  /** ms; 0 = sticky. Default 4000 (6000 with actions). */
  duration?: number
  /** One button (the original form; `actions` takes several). */
  action?: { label: string; onClick: () => void }
  /**
   * Same `id` = the same toast: showing it again updates it in place (no new card, timer
   * restarted), e.g. a now-playing card or a progress toast. `dismissToast(id)` closes it.
   */
  id?: string
  /** A small all-caps line above the title ("NOW PLAYING"). */
  label?: string
  /** A second line under the title, before the message. */
  subtitle?: string
  /** An image (cover art, avatar) shown instead of the icon; any `<img>` URL. */
  image?: string
  /** `square` (rounded corners, default) or `round`. */
  imageShape?: 'square' | 'round'
  /** An icon name of this kit shown instead of the kind's icon. */
  icon?: string
  /** CSS color for the stripe, label, buttons and bars (default: the kind's color). */
  accent?: string
  /** A second color: the media variant blends from `accent` to it. */
  accent2?: string
  actions?: ToastAction[]
  /** Clicking the card itself (then it closes). */
  onClick?: () => void
  /** 0…1 shows a progress bar; `null`/absent none. */
  progress?: number | null
  /** Show the time left as a shrinking bar (needs a duration). */
  countdown?: boolean
  /** Show the close button (default true). */
  dismissible?: boolean
  /** `media`: a large image, colors from `accent`/`accent2` (music, video, photos). */
  variant?: 'default' | 'media'
}

export interface UiHostBridge {
  overlay?: OverlayBridge
  toast?: (t: ToastOptions) => void
  /** Close a toast shown with an `id` (routed like `toast`). */
  dismissToast?: (id: string) => void
}

const bridge: UiHostBridge = {}
const localOverlays = new Set<string>()

export function configureUi(b: UiHostBridge) {
  Object.assign(bridge, b)
  // Replay overlays opened before the bridge was installed.
  if (b.overlay) localOverlays.forEach((id) => b.overlay!.register(id))
}

export function getUiBridge(): Readonly<UiHostBridge> {
  return bridge
}

export function registerOverlay(id: string) {
  localOverlays.add(id)
  bridge.overlay?.register(id)
}

export function unregisterOverlay(id: string) {
  localOverlays.delete(id)
  bridge.overlay?.unregister(id)
}

/** True while any kit overlay is open (local view; the host has the global one). */
export function isAnyUiOverlayOpen() {
  return localOverlays.size > 0
}

/**
 * Register a floating surface with the host overlay system while `open`, so
 * native child windows/webviews hide underneath it (plugin-system.md §6.7).
 * `id` is optional; a stable unique id is generated when omitted.
 */
export function useOverlay(id: string | undefined, open: boolean) {
  const auto = useId()
  const key = id ?? `qf-ui${auto}`
  useEffect(() => {
    if (!open) return
    registerOverlay(key)
    return () => unregisterOverlay(key)
  }, [key, open])
}
