/**
 * Toolbar mini widget: the Snitch shield and quick launch (router, security scan) when the
 * Audits group is on for the project. No counts. A click elsewhere on the button opens the tile.
 */
import type { MouseEvent, PointerEvent } from 'react'
import type { MiniWidgetProps } from '@quadflow/plugin-api'
import { launch } from './actions'
import { availableLaunches } from './model'
import { SnitchLogo } from './SnitchLogo'
import { useSnitchState } from './useSnitch'

export default function SnitchMiniWidget({ ctx }: MiniWidgetProps) {
  const { project, state } = useSnitchState(ctx)
  const quick = availableLaunches(state, true)
  // Inside the toolbar button: keep its click (open the tile) and drag handle off the buttons.
  const stop = (e: MouseEvent | PointerEvent) => e.stopPropagation()
  return (
    <span className="qf-snitch-mini" data-testid="snitch-mini-widget" title="Snitch">
      <SnitchLogo size={14} />
      {project &&
        quick.map((l) => (
          <span
            key={l.id}
            role="button"
            tabIndex={0}
            className="qf-snitch-mini__btn"
            title={`${l.label} (/${l.skill})`}
            data-skill={l.skill}
            onPointerDown={stop}
            onMouseDown={stop}
            onClick={(e) => {
              e.stopPropagation()
              e.preventDefault()
              launch(ctx, l.skill, project.root)
            }}
          >
            {l.id === 'router' ? 'Ask' : 'Scan'}
          </span>
        ))}
    </span>
  )
}
