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
  /** Tooltip of the title (e.g. a long path). */
  titleTitle?: string
  /** The title as written (a file path) instead of a small upper-case label. */
  plain?: boolean
  children: ReactNode
  'data-testid'?: string
}

export function Section({ title, meta, actions, collapsible, defaultOpen = true, className, titleTitle, plain, children, ...rest }: Props) {
  const [open, setOpen] = useState(defaultOpen)
  const heading = (
    <span className={plain ? 'qf-snitch__h qf-snitch__h--plain' : 'qf-snitch__h'} title={titleTitle}>
      {title}
    </span>
  )
  const shown = !collapsible || open
  return (
    <section className={`qf-snitch__section${className ? ` ${className}` : ''}`} data-testid={rest['data-testid']}>
      <div className="qf-snitch__section-head">
        {collapsible ? (
          <button type="button" className="qf-snitch__section-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name={open ? 'chevron-down' : 'chevron-right'} />
            {heading}
            {meta}
          </button>
        ) : (
          <div className="qf-snitch__section-toggle qf-snitch__section-toggle--static">
            {heading}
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
