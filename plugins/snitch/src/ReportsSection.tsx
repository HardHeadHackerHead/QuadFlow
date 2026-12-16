/**
 * The reports Snitch wrote in the project: when each was written and how many commits landed
 * since (git), a Re-run button for the skill that wrote it, the Markdown ones rendered and SARIF
 * exports as a findings list. Snitch's Markdown format is not parsed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginAgentContextState, PluginContext } from '@quadflow/plugin-api'
import { Button, Icon, Markdown, Spinner } from '@quadflow/ui'
import { commitsSince, errorText, listReports } from './actions'
import { rerunSkill, skillLabel, staleness, touchesReports, type ReportFile } from './model'
import { SarifView } from './SarifView'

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
    <section className="qf-snitch__reports">
      <h3 className="qf-snitch__h">Reports</h3>
      {reports === null ? (
        <Spinner size="sm" />
      ) : reports.length === 0 ? (
        <p className="qf-snitch__muted">No Snitch reports in this project yet.</p>
      ) : (
        <ul className="qf-snitch__list">
          {reports.map((r) => {
            const rerun = rerunSkill(state, r.path)
            return (
              <li key={r.path} className="qf-snitch__report-row">
                <button
                  type="button"
                  className={`qf-snitch__report${selected === r.path ? ' qf-snitch__report--on' : ''}`}
                  onClick={() => setSelected(selected === r.path ? null : r.path)}
                  title={`${r.path}\nWritten ${new Date(r.modifiedAt).toLocaleString()}`}
                >
                  <Icon name="file" />
                  <span className="qf-snitch__path">{r.path}</span>
                  <span className="qf-snitch__date" data-testid="snitch-staleness">
                    {staleness(r.modifiedAt, now, commits[r.path] ?? null)}
                  </span>
                </button>
                {rerun && (
                  <Button size="xs" variant="ghost" title={`Run ${skillLabel(rerun)} again (/${rerun})`} onClick={() => run(rerun)} data-rerun={rerun}>
                    Re-run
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
            <span className="qf-snitch__path">{selectedReport.path}</span>
            <span className="qf-snitch__spacer" />
            <Button size="xs" variant="ghost" onClick={() => void ctx.shell.revealInFileManager(selectedReport.path, 'project').catch(() => {})}>
              Show in folder
            </Button>
          </div>
          {selectedReport.kind === 'other' ? (
            <p className="qf-snitch__muted">Open this file in the editor or a viewer of your choice.</p>
          ) : content === null ? (
            <Spinner size="sm" />
          ) : selectedReport.kind === 'sarif' ? (
            <SarifView ctx={ctx} text={content} projectRoot={root} />
          ) : (
            <Markdown>{content}</Markdown>
          )}
        </div>
      )}
    </section>
  )
}
