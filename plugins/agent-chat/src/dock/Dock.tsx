/**
 * The dock: thin rows fused onto the top of the composer card (one surface, the message column's
 * width). Rows are its children — the agents strip, an approval or question, the queued messages,
 * the status line. A row renders ONE root element, or `null` to stay out; the dock hides itself
 * when no row rendered anything (CSS `:empty`), and the card then has its own rounded top.
 *
 * Row authors: style the content only. The dock draws the separators, the side padding comes from
 * `.qf-ac__dock > *` (override with your own class when a row needs to bleed to the edges).
 */
import type { ReactNode } from 'react'

export function Dock({ children }: { children?: ReactNode }) {
  return (
    <div className="qf-ac__dock" data-testid="agent-chat-dock">
      {children}
    </div>
  )
}
