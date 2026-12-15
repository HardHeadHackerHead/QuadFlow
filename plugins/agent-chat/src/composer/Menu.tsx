/**
 * The composer's popover list (the `/` and `@` menus, the "+" menu, the pill menus): rows with an
 * icon, a title, a muted detail and a badge; keyboard selection is driven by the owner
 * (`active` + `onHover`), mouse by the rows. Rendered above the composer card.
 */
import { useEffect, useRef, type ReactNode } from 'react'

export interface MenuItem {
  key: string
  title: ReactNode
  detail?: ReactNode
  badge?: string
  icon?: ReactNode
  /** Checked state (pill menus). */
  checked?: boolean
  disabled?: boolean
}

export interface MenuProps {
  items: readonly MenuItem[]
  active: number
  onPick: (index: number) => void
  onHover?: (index: number) => void
  /** A heading above the rows. */
  heading?: ReactNode
  /** Shown when there are no rows. */
  empty?: ReactNode
  /** Shown under the rows (hints). */
  footer?: ReactNode
  className?: string
  testId?: string
}

export function Menu(p: MenuProps) {
  const list = useRef<HTMLDivElement>(null)
  // Keep the active row in view.
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>(`[data-index="${p.active}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [p.active])
  return (
    <div className={`qf-ac__menu${p.className ? ` ${p.className}` : ''}`} role="listbox" data-testid={p.testId} onMouseDown={(e) => e.preventDefault()}>
      {p.heading && <div className="qf-ac__menuhead">{p.heading}</div>}
      <div className="qf-ac__menulist" ref={list}>
        {p.items.length === 0 && p.empty && <div className="qf-ac__menuempty">{p.empty}</div>}
        {p.items.map((it, i) => (
          <button
            key={it.key}
            type="button"
            role="option"
            aria-selected={i === p.active}
            data-index={i}
            disabled={it.disabled}
            className={`qf-ac__menuitem${i === p.active ? ' qf-ac__menuitem--active' : ''}`}
            onMouseEnter={() => p.onHover?.(i)}
            onClick={() => p.onPick(i)}
          >
            {it.icon && <span className="qf-ac__menuicon">{it.icon}</span>}
            <span className="qf-ac__menutitle">{it.title}</span>
            {it.detail && <span className="qf-ac__menudetail">{it.detail}</span>}
            {it.badge && <span className="qf-ac__menubadge">{it.badge}</span>}
            {it.checked && <span className="qf-ac__menucheck" aria-label="current">✓</span>}
          </button>
        ))}
      </div>
      {p.footer && <div className="qf-ac__menufoot">{p.footer}</div>}
    </div>
  )
}

/** Close a popover on a mouse press outside `ref` or Esc. */
export function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close()
      }
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, ref, close])
}
