/**
 * The Snitch tile (pane and flyout): the group switches for this project (and for all projects),
 * launch buttons for the groups that are on, "Send findings to Issues" when our
 * `snitch-to-issues` skill is in place, the Snitch update notice, and the reports Snitch wrote in
 * the project (listed by name, Markdown rendered; their format is not parsed).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TileProps } from '@quadflow/plugin-api'
import { Button, Checkbox, EmptyState, Icon, Markdown, Spinner, Switch } from '@quadflow/ui'
import { applyUpdate, checkForUpdate, errorText, launch, listReports, snitchSource } from './actions'
import { Credit, openUrl } from './Credit'
import {
  GROUPS,
  TO_ISSUES_SKILL,
  anyGroupOn,
  availableLaunches,
  compareUrl,
  shortSha,
  skillActive,
  touchesReports,
  updateOffer,
  type ReportFile,
  type UpdateCheck,
} from './model'
import { SnitchLogo } from './SnitchLogo'
import { useSnitchState, useSnitchStore } from './useSnitch'

export default function SnitchTile({ ctx, visible }: TileProps) {
  const { project, state, error, reload } = useSnitchState(ctx)
  const source = snitchSource(state)
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  // ---- group switches ----
  const setGroup = async (module: string, enabled: boolean, allProjects: boolean) => {
    setBusy(`${module}:${allProjects}`)
    setActionError(null)
    try {
      const next = await ctx.agentContext.setModule(module, enabled, { allProjects, projectRoot: project?.root })
      useSnitchStore.getState().set({ state: next, root: project?.root ?? null, error: null })
    } catch (e) {
      setActionError(errorText(e))
      void reload()
    } finally {
      setBusy(null)
    }
  }

  // ---- update check (on open, at most daily) ----
  const [check, setCheck] = useState<UpdateCheck | null>(null)
  const [updating, setUpdating] = useState(false)
  const wantsCheck = ctx.settings.get<boolean>('checkForUpdates') !== false
  useEffect(() => {
    if (!visible || !source || !wantsCheck) return
    let live = true
    void checkForUpdate(ctx, source).then((c) => live && setCheck(c))
    return () => {
      live = false
    }
  }, [ctx, visible, source?.ref, source?.repo, wantsCheck]) // eslint-disable-line react-hooks/exhaustive-deps
  const offer = source ? updateOffer(check, source.ref) : null
  const update = async () => {
    if (!offer) return
    setUpdating(true)
    setActionError(null)
    try {
      const next = await applyUpdate(ctx, offer.sha)
      useSnitchStore.getState().set({ state: next, root: project?.root ?? null, error: null })
      ctx.notifications.toast({ title: `Snitch updated to ${shortSha(offer.sha)}`, body: 'Unchanged Snitch skills in this project were updated; edited ones were kept. Other projects follow when they are opened.', kind: 'success' })
    } catch (e) {
      setActionError(errorText(e))
      void reload()
    } finally {
      setUpdating(false)
    }
  }

  // ---- reports ----
  const [reports, setReports] = useState<ReportFile[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [content, setContent] = useState<string | null>(null)
  const loadReports = useCallback(() => {
    if (!project) return
    listReports(ctx)
      .then(setReports)
      .catch((e) => {
        ctx.log.warn('listing reports:', e)
        setReports([])
      })
  }, [ctx, project])
  useEffect(() => {
    setReports(null)
    setSelected(null)
    if (visible) loadReports()
  }, [loadReports, visible])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!project || !visible) return
    const root = project.root
    const off = ctx.fs.watch('', 'project', (e) => {
      if (!e.paths.some((p) => touchesReports(p, root))) return
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(loadReports, 800)
    })
    return () => {
      off()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [ctx, project, visible, loadReports])
  useEffect(() => {
    setContent(null)
    if (!selected || !selected.toLowerCase().endsWith('.md')) return
    let live = true
    ctx.fs
      .readText(selected, 'project')
      .then((t) => live && setContent(t))
      .catch((e) => live && setContent(`Could not read ${selected}: ${errorText(e)}`))
    return () => {
      live = false
    }
  }, [ctx, selected, reports])

  if (!project) return <EmptyState title="No project open" description="Open a project to use Snitch in it." />

  const launches = availableLaunches(state)
  const toIssues = skillActive(state, TO_ISSUES_SKILL)
  const run = (skill: string) => launch(ctx, skill, project.root)

  return (
    <div className="qf-snitch" data-testid="snitch-tile">
      <div className="qf-snitch__header">
        <SnitchLogo size={18} />
        <h2 className="qf-snitch__title">Snitch</h2>
        <span className="qf-snitch__spacer" />
        <button type="button" className="qf-snitch__iconbtn" title="Refresh" aria-label="Refresh" onClick={() => (void reload(), loadReports())}>
          <Icon name="refresh" />
        </button>
        <button type="button" className="qf-snitch__iconbtn" title="Snitch settings" aria-label="Snitch settings" onClick={() => void ctx.ui.openSettings('snitch').catch(() => {})}>
          <Icon name="settings" />
        </button>
      </div>
      <div className="qf-snitch__body">
        {offer && source && (
          <div className="qf-snitch__notice" data-testid="snitch-update">
            <span>
              Snitch update available ({shortSha(offer.sha)}
              {offer.message ? `: ${offer.message}` : ''}).
            </span>
            <span className="qf-snitch__spacer" />
            <Button size="xs" variant="ghost" onClick={() => openUrl(ctx, compareUrl(source.repo, source.ref, offer.sha))}>
              What changed
            </Button>
            <Button size="xs" variant="primary" loading={updating} onClick={() => void update()}>
              Update
            </Button>
          </div>
        )}
        {(actionError || error) && (
          <div className="qf-snitch__error" role="alert">
            {actionError ?? error}
          </div>
        )}

        <section>
          <h3 className="qf-snitch__h">Skill groups</h3>
          {!anyGroupOn(state) && (
            <p className="qf-snitch__muted">
              Turn a group on to put its Snitch skills into this project's agent skills. They are downloaded from Snitch's repository the first
              time a group is turned on; nothing is written before.
            </p>
          )}
          <ul className="qf-snitch__groups">
            {GROUPS.map((g) => {
              const m = state?.modules.find((x) => x.id === g.module)
              const pending = busy?.startsWith(`${g.module}:`) ?? false
              return (
                <li key={g.module} className="qf-snitch__group" data-group={g.module}>
                  <Switch
                    checked={!!m && (m.enabled || m.global)}
                    disabled={!m || !!busy || m.global}
                    onChange={(on) => void setGroup(g.module, on, false)}
                    label={g.title}
                    description={g.blurb}
                  />
                  <span className="qf-snitch__spacer" />
                  {pending && <Spinner size="sm" />}
                  <Checkbox
                    checked={!!m?.global}
                    disabled={!m || !!busy}
                    onChange={(on) => void setGroup(g.module, on, true)}
                    label="All projects"
                  />
                </li>
              )
            })}
          </ul>
        </section>

        {(launches.length > 0 || toIssues) && (
          <section>
            <h3 className="qf-snitch__h">Run</h3>
            <div className="qf-snitch__launches">
              {launches.map((l) => (
                <Button key={l.id} size="sm" variant={l.quick ? 'primary' : 'secondary'} onClick={() => run(l.skill)} data-skill={l.skill}>
                  {l.label}
                </Button>
              ))}
              {toIssues && (
                <Button size="sm" variant="outline" leftIcon={<Icon name="issues" />} onClick={() => run(TO_ISSUES_SKILL)} data-testid="snitch-to-issues">
                  Send findings to Issues
                </Button>
              )}
            </div>
          </section>
        )}

        <section className="qf-snitch__reports">
          <h3 className="qf-snitch__h">Reports</h3>
          {reports === null ? (
            <Spinner size="sm" />
          ) : reports.length === 0 ? (
            <p className="qf-snitch__muted">No Snitch reports in this project yet.</p>
          ) : (
            <ul className="qf-snitch__list">
              {reports.map((r) => (
                <li key={r.path}>
                  <button
                    type="button"
                    className={`qf-snitch__report${selected === r.path ? ' qf-snitch__report--on' : ''}`}
                    onClick={() => setSelected(selected === r.path ? null : r.path)}
                    title={r.path}
                  >
                    <Icon name="file" />
                    <span className="qf-snitch__path">{r.path}</span>
                    <span className="qf-snitch__date">{new Date(r.modifiedAt).toLocaleString()}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {selected && (
            <div className="qf-snitch__viewer" data-testid="snitch-report">
              <div className="qf-snitch__viewer-bar">
                <span className="qf-snitch__path">{selected}</span>
                <span className="qf-snitch__spacer" />
                <Button size="xs" variant="ghost" onClick={() => void ctx.shell.revealInFileManager(selected, 'project').catch(() => {})}>
                  Show in folder
                </Button>
              </div>
              {selected.toLowerCase().endsWith('.md') ? (
                content === null ? <Spinner size="sm" /> : <Markdown>{content}</Markdown>
              ) : (
                <p className="qf-snitch__muted">Open this file in the editor or a viewer of your choice.</p>
              )}
            </div>
          )}
        </section>

        <Credit ctx={ctx} source={source} />
      </div>
    </div>
  )
}
