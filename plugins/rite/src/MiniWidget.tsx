/**
 * Toolbar mini widget: the Rite icon with a badge counting unread messages that mention you. A
 * click on the button opens the tile (the host does that); nothing inside it is clickable.
 */
import { useEffect } from 'react'
import type { MiniWidgetProps } from '@quadflow/plugin-api'
import { RiteIcon } from './RiteIcon'
import { start, useRite } from './store'

export default function RiteMiniWidget({ ctx }: MiniWidgetProps) {
  const count = useRite((s) => s.mentionsOfMe.length)
  useEffect(() => {
    void start(ctx)
  }, [ctx])
  return (
    <span className="qf-rite-mini" data-testid="rite-mini-widget" title={count ? `${count} unread mention${count === 1 ? '' : 's'} of you` : 'Rite'}>
      <RiteIcon size={14} />
      {count > 0 && (
        <span className="qf-rite-mini__badge" data-testid="rite-mini-count">
          {count > 9 ? '9+' : count}
        </span>
      )}
    </span>
  )
}
