/** Skills launched from this plugin in the project: running or finished; a click brings the terminal up. */
import { useEffect, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Badge, Button } from '@quadflow/ui'
import { errorText } from './actions'
import { relativeTime } from './model'
import { clearEnded, focusRun, refreshRuns, useRuns, type Run } from './runs'
import { Section } from './Section'

/** A stable empty list: a new `[]` per render would make the store selector loop. */
const NO_RUNS: Run[] = []

export function RunsSection({ ctx, root }: { ctx: PluginContext; root: string }) {
  const runs = useRuns((s) => (s.root === root ? s.runs : NO_RUNS))
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    void refreshRuns(ctx)
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [ctx, root])
  if (runs.length === 0) return null
  const open = (r: Run) =>
    void focusRun(ctx, r).catch((e) => ctx.notifications.toast({ title: 'Could not show the terminal', body: errorText(e), kind: 'error' }))
  const running = runs.filter((r) => !r.endedAt).length
  return (
    <Section
      title="Launched from here"
      data-testid="snitch-runs"
      meta={running > 0 ? <Badge tone="primary">{running} running</Badge> : undefined}
      actions={
        runs.some((r) => r.endedAt) ? (
          <Button size="xs" variant="ghost" onClick={() => void clearEnded(ctx, root)}>
            Clear finished
          </Button>
        ) : undefined
      }
    >
      <ul className="qf-snitch__list qf-snitch__card">
        {runs.map((r) => (
          <li key={r.terminalId}>
            <button
              type="button"
              className="qf-snitch__item"
              disabled={!!r.endedAt}
              title={r.endedAt ? 'The terminal is closed' : 'Show the terminal'}
              onClick={() => open(r)}
              data-run={r.skill}
            >
              <span className={`qf-snitch__status${r.endedAt ? '' : ' qf-snitch__status--live'}`} aria-hidden="true" />
              <span className="qf-snitch__item-text">
                <span className="qf-snitch__item-title qf-snitch__ellipsis">{r.label}</span>
                <span className="qf-snitch__item-meta">
                  {r.endedAt ? `finished ${relativeTime(r.endedAt, now)}` : `running · started ${relativeTime(r.startedAt, now)}`}
                  {r.focus ? (
                    <>
                      {' · '}
                      <span className="qf-snitch__mono" title={r.focus}>
                        {r.focus}
                      </span>
                    </>
                  ) : null}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  )
}
