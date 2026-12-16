/**
 * The reports Snitch wrote in the project: when each was written and how many commits landed
 * since (git), a Re-run button for the skill that wrote it, the Markdown ones rendered and SARIF
 * exports as a findings list. Snitch's Markdown format is not parsed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginAgentContextState, PluginContext } from '@quadflow/plugin-api'
import { Badge, Button, Icon, Markdown, Skeleton, Spinner } from '@quadflow/ui'
import { commitsSince, errorText, listReports } from './actions'
import { rerunSkill, skillLabel, staleness, touchesReports, type ReportFile } from './model'
import { SarifView } from './SarifView'
import { Empty, Section } from './Section'

const STALENESS_FOR = 40

export function ReportsSection({
  ctx,
  root,
  visible,
  state,
  run,
}: {
  ctx: PluginContext
  root: string
  visible: boolean
  state: PluginAgentContextState | null
  run(skill: string): void
}) {
  const [reports, setReports] = useState<ReportFile[] | null>(null)
  const [commits, setCommits] = useState<Record<string, number | null>>({})
  const [selected, setSelected] = useState<string | null>(null)
  const [content, setContent] = useState<string | null>(null)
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
    setSelected(null)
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

  const selectedReport = reports?.find((r) => r.path === selected) ?? null
  useEffect(() => {
    setContent(null)
    if (!selectedReport || selectedReport.kind === 'other') return
    let live = true
    ctx.fs
      .readText(selectedReport.path, 'project')
      .then((t) => live && setContent(t))
      .catch((e) => live && setContent(`Could not read ${selectedReport.path}: ${errorText(e)}`))
    return () => {
      live = false
    }
  }, [ctx, selectedReport?.path, selectedReport?.modifiedAt]) // eslint-disable-line react-hooks/exhaustive-deps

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
                  className={`qf-snitch__item${selected === r.path ? ' qf-snitch__item--on' : ''}`}
                  aria-expanded={selected === r.path}
                  onClick={() => setSelected(selected === r.path ? null : r.path)}
                  title={`${r.path}
Written ${new Date(r.modifiedAt).toLocaleString()}`}
                >
                  <Icon name="file" />
                  <span className="qf-snitch__item-text">
                    <span className="qf-snitch__item-title">
                      <span className="qf-snitch__ellipsis qf-snitch__mono">{name}</span>
                      {r.kind === 'sarif' && <Badge tone="neutral">SARIF</Badge>}
                    </span>
                    {dir && <span className="qf-snitch__item-path qf-snitch__mono">{dir}</span>}
                    <span className="qf-snitch__item-meta" data-testid="snitch-staleness">
                      {staleness(r.modifiedAt, now, commits[r.path] ?? null)}
                    </span>
                  </span>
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
      {selectedReport && (
        <div className="qf-snitch__viewer" data-testid="snitch-report">
          <div className="qf-snitch__viewer-bar">
            <span className="qf-snitch__viewer-path qf-snitch__mono" title={selectedReport.path}>
              {selectedReport.path}
            </span>
            <div className="qf-snitch__viewer-actions">
              <Button size="xs" variant="ghost" leftIcon={<Icon name="folder" />} onClick={() => void ctx.shell.revealInFileManager(selectedReport.path, 'project').catch(() => {})}>
                Show in folder
              </Button>
              <button type="button" className="qf-snitch__iconbtn" aria-label="Close the report" title="Close" onClick={() => setSelected(null)}>
                <Icon name="close" />
              </button>
            </div>
          </div>
          <div className="qf-snitch__viewer-body">
            {selectedReport.kind === 'other' ? (
              <Empty icon="file">Open this file in the editor or a viewer of your choice.</Empty>
            ) : content === null ? (
              <Spinner size="sm" />
            ) : selectedReport.kind === 'sarif' ? (
              <SarifView ctx={ctx} text={content} projectRoot={root} />
            ) : (
              <div className="qf-snitch__md">
                <Markdown>{content}</Markdown>
              </div>
            )}
          </div>
        </div>
      )}
    </Section>
  )
}

/** `a/b/c.md` → name `c.md`, dir `a/b/`. */
function splitPath(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf('/')
  return i < 0 ? { name: path, dir: '' } : { name: path.slice(i + 1), dir: path.slice(0, i + 1) }
}
