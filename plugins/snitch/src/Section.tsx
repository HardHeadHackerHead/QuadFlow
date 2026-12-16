/** A titled section of the Snitch tile; collapsible ones keep their open state while the tile lives. */
import { useState, type ReactNode } from 'react'
import { Icon } from '@quadflow/ui'

interface Props {
  title: string
  /** Shown next to the title (a count badge, a hint). */
  meta?: ReactNode
  /** Buttons on the right of the header (not part of the collapse toggle). */
  actions?: ReactNode
  collapsible?: boolean
  defaultOpen?: boolean
  className?: string
  children: ReactNode
  'data-testid'?: string
}

export function Section({ title, meta, actions, collapsible, defaultOpen = true, className, children, ...rest }: Props) {
  const [open, setOpen] = useState(defaultOpen)
  const shown = !collapsible || open
  return (
    <section className={`qf-snitch__section${className ? ` ${className}` : ''}`} data-testid={rest['data-testid']}>
      <div className="qf-snitch__section-head">
        {collapsible ? (
          <button type="button" className="qf-snitch__section-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name={open ? 'chevron-down' : 'chevron-right'} />
            <span className="qf-snitch__h">{title}</span>
            {meta}
          </button>
        ) : (
          <div className="qf-snitch__section-toggle qf-snitch__section-toggle--static">
            <span className="qf-snitch__h">{title}</span>
            {meta}
          </div>
        )}
        {actions && <div className="qf-snitch__section-actions">{actions}</div>}
      </div>
      {shown && children}
    </section>
  )
}

/** A small "nothing here yet" line with an icon, for empty lists inside a section. */
export function Empty({ icon = 'info', children }: { icon?: 'info' | 'file' | 'play' | 'folder'; children: ReactNode }) {
  return (
    <div className="qf-snitch__empty">
      <Icon name={icon} />
      <span>{children}</span>
    </div>
  )
}
