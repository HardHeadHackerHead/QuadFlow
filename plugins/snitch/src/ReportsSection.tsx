/**
 * The reports Snitch wrote in the project: when each was written and how many commits landed
 * since (git) and a Re-run button for the skill that wrote it. Clicking one opens it on its own
 * screen (ReportScreen). Snitch's Markdown format is not parsed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginAgentContextState, PluginContext } from '@quadflow/plugin-api'
import { Badge, Button, Icon, Skeleton } from '@quadflow/ui'
import { commitsSince, listReports } from './actions'
import { rerunSkill, skillLabel, splitPath, staleness, touchesReports, type ReportFile } from './model'
import { Empty, Section } from './Section'

const STALENESS_FOR = 40

export function ReportsSection({
  ctx,
  root,
  visible,
  state,
  run,
  openReport,
  current,
}: {
  ctx: PluginContext
  root: string
  visible: boolean
  state: PluginAgentContextState | null
  run(skill: string): void
  openReport(path: string): void
  /** The report last opened (highlighted in the list). */
  current: string | null
}) {
  const [reports, setReports] = useState<ReportFile[] | null>(null)
  const [commits, setCommits] = useState<Record<string, number | null>>({})
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(() => {
    listReports(ctx)
      .then(async (list) => {
        setReports(list)
        setNow(Date.now())
        const c: Record<string, number | null> = {}
        for (const r of list.slice(0, STALENESS_FOR)) c[r.path] = await commitsSince(ctx, r.modifiedAt, root)
        setCommits(c)
      })
      .catch((e) => {
        ctx.log.warn('listing reports:', e)
        setReports([])
      })
  }, [ctx, root])

  useEffect(() => {
    setReports(null)
    if (visible) load()
  }, [load, visible])

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!visible) return
    const off = ctx.fs.watch('', 'project', (e) => {
      if (!e.paths.some((p) => touchesReports(p, root))) return
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(load, 800)
    })
    return () => {
      off()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [ctx, root, visible, load])

  return (
    <Section
      title="Reports"
      collapsible
      className="qf-snitch__reports"
      meta={reports && reports.length > 0 ? <Badge tone="neutral">{reports.length}</Badge> : undefined}
    >
      {reports === null ? (
        <div className="qf-snitch__card qf-snitch__card--pad" aria-busy="true">
          <Skeleton className="qf-snitch__sk qf-snitch__sk--row" />
          <Skeleton className="qf-snitch__sk qf-snitch__sk--row" />
        </div>
      ) : reports.length === 0 ? (
        <Empty icon="file">No Snitch reports in this project yet. Run an audit and its report shows up here.</Empty>
      ) : (
        <ul className="qf-snitch__list qf-snitch__card">
          {reports.map((r) => {
            const rerun = rerunSkill(state, r.path)
            const { name, dir } = splitPath(r.path)
            return (
              <li key={r.path} className="qf-snitch__item-row">
                <button
                  type="button"
                  className={`qf-snitch__item${current === r.path ? ' qf-snitch__item--on' : ''}`}
                  onClick={() => openReport(r.path)}
                  data-report={r.path}
                  title={`${r.path}${r.html ? `
${r.html}` : ''}
Written ${new Date(r.modifiedAt).toLocaleString()}`}
                >
                  <Icon name="file" />
                  <span className="qf-snitch__item-text">
                    <span className="qf-snitch__item-title">
                      <span className="qf-snitch__ellipsis qf-snitch__mono">{name}</span>
                      {r.kind === 'sarif' && <Badge tone="neutral">SARIF</Badge>}
                      {(r.kind === 'html' || r.html) && <Badge tone="neutral">HTML</Badge>}
                    </span>
                    {dir && <span className="qf-snitch__item-path qf-snitch__mono">{dir}</span>}
                    <span className="qf-snitch__item-meta" data-testid="snitch-staleness">
                      {staleness(r.modifiedAt, now, commits[r.path] ?? null)}
                    </span>
                  </span>
                  <Icon name="chevron-right" className="qf-snitch__item-go" />
                </button>
                {rerun && (
                  <Button
                    size="xs"
                    variant="ghost"
                    leftIcon={<Icon name="refresh" />}
                    title={`Run ${skillLabel(rerun)} again (/${rerun})`}
                    aria-label={`Re-run ${skillLabel(rerun)}`}
                    onClick={() => run(rerun)}
                    data-rerun={rerun}
                    className="qf-snitch__item-action"
                  >
                    <span className="qf-snitch__btn-label">Re-run</span>
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}
