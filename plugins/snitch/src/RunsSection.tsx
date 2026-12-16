/** Skills launched from this plugin in the project: running or finished; a click brings the terminal up. */
import { useEffect, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Badge, Button } from '@quadflow/ui'
import { errorText } from './actions'
import { relativeTime } from './model'
import { clearEnded, focusRun, refreshRuns, useRuns, type Run } from './runs'

export function RunsSection({ ctx, root }: { ctx: PluginContext; root: string }) {
  const runs = useRuns((s) => (s.root === root ? s.runs : []))
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    void refreshRuns(ctx)
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [ctx, root])
  if (runs.length === 0) return null
  const open = (r: Run) =>
    void focusRun(ctx, r).catch((e) => ctx.notifications.toast({ title: 'Could not show the terminal', body: errorText(e), kind: 'error' }))
  return (
    <section data-testid="snitch-runs">
      <h3 className="qf-snitch__h">
        Launched from here
        {runs.some((r) => r.endedAt) && (
          <Button size="xs" variant="ghost" className="qf-snitch__h-action" onClick={() => void clearEnded(ctx, root)}>
            Clear finished
          </Button>
        )}
      </h3>
      <ul className="qf-snitch__list">
        {runs.map((r) => (
          <li key={r.terminalId}>
            <button
              type="button"
              className="qf-snitch__report"
              disabled={!!r.endedAt}
              title={r.endedAt ? 'The terminal is closed' : 'Show the terminal'}
              onClick={() => open(r)}
              data-run={r.skill}
            >
              <Badge tone={r.endedAt ? 'neutral' : 'primary'} dot />
              <span className="qf-snitch__path">
                {r.label}
                {r.focus ? ` · ${r.focus}` : ''}
              </span>
              <span className="qf-snitch__date">
                {r.endedAt ? `finished ${relativeTime(r.endedAt, now)}` : `running · started ${relativeTime(r.startedAt, now)}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
