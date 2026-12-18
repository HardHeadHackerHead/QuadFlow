/**
 * Menus, popovers and dialogs opened from inside a pane must be drawn at the top of the app, not
 * inside the pane: every pane (and its header) is its own stacking layer and clips what overflows
 * it, so a menu rendered there hides behind the pane below it or is cut off when the pane is
 * short. Render such things through `TopLayer` (a portal to `document.body`), and anchored menus
 * through `AnchoredMenu`, which places itself next to its button and stays on screen.
 *
 * Portaled elements carry `data-qf-menu`, so "click outside closes it" handlers can ignore clicks
 * inside them (React events still bubble through the portal, DOM `contains()` does not).
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export function TopLayer({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null
  return createPortal(children, document.body)
}

/** True when a DOM event target is inside something rendered in the top layer. */
export function isInTopLayerMenu(target: EventTarget | null): boolean {
  return !!(target as Element | null)?.closest?.('[data-qf-menu]')
}

interface AnchoredMenuProps {
  /** The button (or other element) the menu belongs to. */
  anchor: RefObject<HTMLElement | null>
  /** Align the menu's right edge (`end`, default) or left edge (`start`) with the anchor. */
  align?: 'start' | 'end'
  className?: string
  style?: CSSProperties
  /** Click outside the menu and its anchor, or Escape. */
  onClose?: () => void
  children: ReactNode
}

const GAP = 4
const MARGIN = 8

/** A menu below (or, without room, above) its anchor, drawn in the top layer and kept inside the window. */
export function AnchoredMenu({ anchor, align = 'end', className, style, onClose, children }: AnchoredMenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect()
      const m = ref.current
      if (!a || !m) return
      const w = m.offsetWidth
      const h = m.offsetHeight
      let left = align === 'end' ? a.right - w : a.left
      left = Math.max(MARGIN, Math.min(left, window.innerWidth - w - MARGIN))
      let top = a.bottom + GAP
      if (top + h > window.innerHeight - MARGIN && a.top - GAP - h >= MARGIN) top = a.top - GAP - h
      top = Math.max(MARGIN, Math.min(top, window.innerHeight - h - MARGIN))
      setPos({ left, top })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor, align])

  useLayoutEffect(() => {
    if (!onClose) return
    const down = (e: MouseEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [anchor, onClose])

  return (
    <TopLayer>
      <div
        ref={ref}
        data-qf-menu
        className={className}
        style={{ position: 'fixed', zIndex: 1000, left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? 'visible' : 'hidden', ...style }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </TopLayer>
  )
}
