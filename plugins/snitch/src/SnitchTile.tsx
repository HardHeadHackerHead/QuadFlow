/**
 * The Snitch tile (pane and flyout): suggestions for a project with nothing on yet, the group
 * switches (and per-skill switches on API 1.10 hosts) with every skill's description and Run
 * button, run options (focus, agent), the audits running from here, "Send findings to Issues" /
 * "Verify fixes" with the counts of `snitch` issues, the Snitch update notice with its changelog,
 * and the reports Snitch wrote (listed by name, Markdown rendered, SARIF as findings).
 */
import { useEffect, useState } from 'react'
import type { ProviderInfo, TileProps } from '@quadflow/plugin-api'
import { Badge, Button, EmptyState, Icon, Input, Select } from '@quadflow/ui'
import {
  applyUpdate,
  askGitignore,
  checkForUpdate,
  dismissSuggestions,
  errorText,
  launch,
  scanProject,
  snitchIssueCounts,
  snitchSource,
  suggestionsDismissed,
  type IssueCounts,
} from './actions'
import { Changelog } from './Changelog'
import { Credit } from './Credit'
import { GroupsSection } from './GroupsSection'
import {
  CLOUD_MODULE,
  GROUPS,
  ROUTER_SKILL,
  TO_ISSUES_SKILL,
  VERIFY_SKILL,
  anyGroupOn,
  groupSkills,
  shortSha,
  skillActive,
  skillLabel,
  updateOffer,
  type UpdateCheck,
} from './model'
import { ReportsSection } from './ReportsSection'
import { RunsSection } from './RunsSection'
import { SnitchLogo } from './SnitchLogo'
import { suggestFor, type Suggestion } from './suggest'
import { useSnitchState, useSnitchStore } from './useSnitch'

export default function SnitchTile({ ctx, visible }: TileProps) {
  const { project, state, error, reload } = useSnitchState(ctx)
  const source = snitchSource(state)
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const root = project?.root ?? null

  const change = async (key: string, f: () => Promise<void>) => {
    setBusy(key)
    setActionError(null)
    try {
      await f()
    } catch (e) {
      setActionError(errorText(e))
      void reload()
    } finally {
      setBusy(null)
    }
  }
  const put = (next: Awaited<ReturnType<typeof ctx.agentContext.state>>) => useSnitchStore.getState().set({ state: next, root, error: null })

  // ---- group and skill switches ----
  const setGroup = (module: string, enabled: boolean, allProjects: boolean) =>
    void change(`${module}:${allProjects}`, async () => {
      put(await ctx.agentContext.setModule(module, enabled, { allProjects, projectRoot: root ?? undefined }))
      if (enabled && !allProjects) await askGitignore(ctx)
    })
  const setSkill = (skill: string, enabled: boolean, allProjects: boolean) =>
    void change(`skill:${skill}`, async () => {
      put(await ctx.agentContext.setSkill(skill, enabled, { allProjects, projectRoot: root ?? undefined }))
    })
  const moveCloudToAllProjects = () =>
    void change(`${CLOUD_MODULE}:true`, async () => {
      await ctx.agentContext.setModule(CLOUD_MODULE, true, { allProjects: true, projectRoot: root ?? undefined })
      put(await ctx.agentContext.setModule(CLOUD_MODULE, false, { projectRoot: root ?? undefined }))
    })

  // ---- run options ----
  const [focus, setFocus] = useState('')
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null)
  const [providerId, setProviderId] = useState('default')
  useEffect(() => {
    if (!visible || providers) return
    ctx.agents
      .providers()
      .then(setProviders)
      .catch(() => setProviders([]))
  }, [ctx, visible, providers])
  const run = (skill: string) => root && launch(ctx, skill, { projectRoot: root, focus, providerId })

  // ---- update check (on open, at most daily) ----
  const [check, setCheck] = useState<UpdateCheck | null>(null)
  const [updating, setUpdating] = useState(false)
  const [showChanges, setShowChanges] = useState(false)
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
      put(await applyUpdate(ctx, offer.sha))
      ctx.notifications.toast({ title: `Snitch updated to ${shortSha(offer.sha)}`, body: 'Unchanged Snitch skills in this project were updated; edited ones were kept. Other projects follow when they are opened.', kind: 'success' })
    } catch (e) {
      setActionError(errorText(e))
      void reload()
    } finally {
      setUpdating(false)
    }
  }

  // ---- suggestions (a project with nothing on) ----
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null)
  const nothingOn = !!state && !anyGroupOn(state)
  useEffect(() => {
    setSuggestions(null)
    if (!visible || !root || !nothingOn) return
    let live = true
    void (async () => {
      if (await suggestionsDismissed(ctx)) return
      const s = suggestFor(await scanProject(ctx))
      if (live && ctx.project.current()?.root === root) setSuggestions(s)
    })()
    return () => {
      live = false
    }
  }, [ctx, root, visible, nothingOn])
  const dismiss = () => {
    setSuggestions(null)
    void dismissSuggestions(ctx)
  }
  const acceptSuggestions = (list: Suggestion[]) =>
    void change('suggest', async () => {
      let next = state
      for (const s of list) {
        next = await ctx.agentContext.setModule(s.module, true, { projectRoot: root ?? undefined })
        // Cloud: only the providers the project uses, where skills can be switched one by one.
        if (s.module === CLOUD_MODULE && ctx.api.has('agentContext.setSkill')) {
          for (const k of groupSkills(CLOUD_MODULE)) {
            if (!s.skills.includes(k.id)) next = await ctx.agentContext.setSkill(k.id, false, { projectRoot: root ?? undefined })
          }
        }
      }
      if (next) put(next)
      setSuggestions(null)
      await dismissSuggestions(ctx)
      await askGitignore(ctx)
    })

  // ---- snitch issues ----
  const toIssues = skillActive(state, TO_ISSUES_SKILL)
  const verify = skillActive(state, VERIFY_SKILL)
  const [counts, setCounts] = useState<IssueCounts | null>(null)
  useEffect(() => {
    setCounts(null)
    if (!visible || !root || !(toIssues || verify)) return
    let live = true
    const refresh = () => void snitchIssueCounts(ctx, root).then((c) => live && setCounts(c))
    refresh()
    let off: (() => void) | null = null
    try {
      off = ctx.data.onDidChange({ domain: 'issues', projectRoot: root }, refresh)
    } catch {
      /* no change events: counts refresh on open */
    }
    return () => {
      live = false
      off?.()
    }
  }, [ctx, root, visible, toIssues, verify])

  if (!project || !root) return <EmptyState title="No project open" description="Open a project to use Snitch in it." />

  const groupTitle = (module: string) => GROUPS.find((g) => g.module === module)?.title ?? module
  const providerOptions = [
    { value: 'default', label: 'Default agent' },
    ...(providers ?? []).map((p) => ({ value: p.id, label: p.displayName + (p.isDefault ? ' (default)' : '') })),
  ]

  return (
    <div className="qf-snitch" data-testid="snitch-tile">
      <div className="qf-snitch__header">
        <SnitchLogo size={18} />
        <h2 className="qf-snitch__title">Snitch</h2>
        <span className="qf-snitch__spacer" />
        <button type="button" className="qf-snitch__iconbtn" title="Refresh" aria-label="Refresh" onClick={() => void reload()}>
          <Icon name="refresh" />
        </button>
        <button type="button" className="qf-snitch__iconbtn" title="Snitch settings" aria-label="Snitch settings" onClick={() => void ctx.ui.openSettings('snitch').catch(() => {})}>
          <Icon name="settings" />
        </button>
      </div>
      <div className="qf-snitch__body">
        {offer && source && (
          <div className="qf-snitch__notice qf-snitch__notice--col" data-testid="snitch-update">
            <div className="qf-snitch__row">
              <span>
                Snitch update available ({shortSha(offer.sha)}
                {offer.message ? `: ${offer.message}` : ''}).
              </span>
              <span className="qf-snitch__spacer" />
              <Button size="xs" variant="ghost" onClick={() => setShowChanges(!showChanges)}>
                {showChanges ? 'Hide changes' : 'What changed'}
              </Button>
              <Button size="xs" variant="primary" loading={updating} onClick={() => void update()}>
                Update
              </Button>
            </div>
            {showChanges && <Changelog ctx={ctx} source={source} to={offer.sha} />}
          </div>
        )}
        {(actionError || error) && (
          <div className="qf-snitch__error" role="alert">
            {actionError ?? error}
          </div>
        )}

        {suggestions && suggestions.length > 0 && (
          <div className="qf-snitch__notice qf-snitch__notice--col" data-testid="snitch-suggestions">
            <div className="qf-snitch__row">
              <Icon name="info" />
              <strong>Suggested for this project</strong>
              <span className="qf-snitch__spacer" />
              <button type="button" className="qf-snitch__iconbtn" aria-label="Dismiss" title="Dismiss" onClick={dismiss}>
                <Icon name="close" />
              </button>
            </div>
            <ul className="qf-snitch__suggestions">
              {suggestions.map((s) => (
                <li key={s.module}>
                  <strong>{groupTitle(s.module)}</strong>: {s.skills.map(skillLabel).join(', ')}{' '}
                  <span className="qf-snitch__muted">({s.reasons.join(', ')})</span>{' '}
                  <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => acceptSuggestions([s])}>
                    Turn on
                  </Button>
                </li>
              ))}
            </ul>
            {suggestions.length > 1 && (
              <div>
                <Button size="xs" variant="primary" disabled={!!busy} onClick={() => acceptSuggestions(suggestions)}>
                  Turn all on
                </Button>
              </div>
            )}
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
          <GroupsSection
            ctx={ctx}
            state={state}
            busy={busy}
            setGroup={setGroup}
            setSkill={setSkill}
            moveCloudToAllProjects={moveCloudToAllProjects}
            run={run}
          />
        </section>

        {anyGroupOn(state) && (
          <section data-testid="snitch-run">
            <h3 className="qf-snitch__h">Run</h3>
            <div className="qf-snitch__run-options">
              <Input
                size="sm"
                value={focus}
                onChange={(e) => setFocus(e.target.value)}
                placeholder="Focus on… (a path or an area, optional)"
                aria-label="Focus on"
                className="qf-snitch__focus"
              />
              {providers && providers.length > 1 && (
                <Select size="sm" value={providerId} onChange={setProviderId} options={providerOptions} aria-label="Agent" />
              )}
            </div>
            <div className="qf-snitch__launches">
              {skillActive(state, ROUTER_SKILL) && (
                <Button size="sm" variant="primary" onClick={() => run(ROUTER_SKILL)} data-skill={ROUTER_SKILL}>
                  {skillLabel(ROUTER_SKILL)}
                </Button>
              )}
              {toIssues && (
                <Button size="sm" variant="outline" leftIcon={<Icon name="issues" />} onClick={() => run(TO_ISSUES_SKILL)} data-testid="snitch-to-issues">
                  Send findings to Issues
                </Button>
              )}
              {verify && (
                <Button size="sm" variant="outline" leftIcon={<Icon name="check" />} onClick={() => run(VERIFY_SKILL)} data-testid="snitch-verify-fixes">
                  Verify fixes
                </Button>
              )}
              {counts && (
                <span className="qf-snitch__counts" data-testid="snitch-issue-counts" title="QuadFlow issues labelled snitch">
                  <Badge tone={counts.open ? 'warning' : 'neutral'}>{counts.open} open</Badge> <Badge tone="success">{counts.done} done</Badge>
                </span>
              )}
            </div>
            <p className="qf-snitch__muted">The other skills have a Run button in their group above. The focus is added to the skill's prompt.</p>
          </section>
        )}

        <RunsSection ctx={ctx} root={root} />

        <ReportsSection ctx={ctx} root={root} visible={visible} state={state} run={run} />

        <Credit ctx={ctx} source={source} />
      </div>
    </div>
  )
}
