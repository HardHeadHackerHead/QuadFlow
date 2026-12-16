/**
 * The skill groups: one switch per group (this project / all projects), the skills inside each
 * with a one-line description, a Run button for every skill the agents have and — on hosts with
 * plugin API 1.10 — a switch per skill. Cloud skills only work fully for all projects (they use
 * paths under the user's own skills folder), so a Cloud group on for one project gets a warning.
 */
import { useEffect, useState } from 'react'
import type { PluginAgentContextState, PluginContext } from '@quadflow/plugin-api'
import { Badge, Button, Checkbox, Icon, Skeleton, Spinner, Switch } from '@quadflow/ui'
import { installedDescription } from './actions'
import { CLOUD_MODULE, GROUPS, groupOnForProjectOnly, groupSkills, skillActive, skillOff, skillState } from './model'

interface Props {
  ctx: PluginContext
  state: PluginAgentContextState | null
  busy: string | null
  setGroup(module: string, on: boolean, allProjects: boolean): void
  setSkill(skill: string, on: boolean, allProjects: boolean): void
  moveCloudToAllProjects(): void
  run(skill: string): void
}

export function GroupsSection({ ctx, state, busy, setGroup, setSkill, moveCloudToAllProjects, run }: Props) {
  const perSkill = ctx.api.has('agentContext.setSkill')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  // Snitch's own one-line descriptions, from the installed copies when they can be read.
  const [desc, setDesc] = useState<Record<string, string>>({})
  const activeKey = state?.skills.filter((s) => s.active).map((s) => s.id).join(',') ?? ''
  useEffect(() => {
    let live = true
    const ids = activeKey ? activeKey.split(',') : []
    void (async () => {
      const found: Record<string, string> = {}
      for (const id of ids) {
        const d = await installedDescription(ctx, id)
        if (d) found[id] = d
      }
      if (live) setDesc(found)
    })()
    return () => {
      live = false
    }
  }, [ctx, activeKey])

  if (!state) {
    return (
      <ul className="qf-snitch__groups" aria-busy="true">
        {GROUPS.map((g) => (
          <li key={g.module} className="qf-snitch__group">
            <div className="qf-snitch__group-head">
              <Skeleton className="qf-snitch__sk qf-snitch__sk--switch" />
              <div className="qf-snitch__group-text">
                <Skeleton className="qf-snitch__sk qf-snitch__sk--title" />
                <Skeleton className="qf-snitch__sk qf-snitch__sk--line" />
              </div>
            </div>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <ul className="qf-snitch__groups">
      {GROUPS.map((g) => {
        const m = state.modules.find((x) => x.id === g.module)
        const on = !!m && (m.enabled || m.global)
        const pending = busy?.startsWith(`${g.module}:`) ?? false
        const expanded = open[g.module] ?? on
        const skills = groupSkills(g.module)
        const activeCount = skills.filter((s) => skillActive(state, s.id)).length
        const switchId = `qf-snitch-group-${g.module.replace(/\W/g, '-')}`
        return (
          <li key={g.module} className={`qf-snitch__group${on ? ' qf-snitch__group--on' : ''}`} data-group={g.module}>
            <div className="qf-snitch__group-head">
              <Switch id={switchId} checked={on} disabled={!m || !!busy || m.global} onChange={(v) => setGroup(g.module, v, false)} />
              <div className="qf-snitch__group-text">
                <label htmlFor={switchId} className="qf-snitch__group-title">
                  {g.title}
                </label>
                <div className="qf-snitch__group-blurb" title={g.blurb}>
                  {g.blurb}
                </div>
              </div>
              <div className="qf-snitch__group-side">
                {pending && <Spinner size="sm" />}
                <span className="qf-snitch__group-scope" title="Install this group for every project">
                  <Checkbox checked={!!m?.global} disabled={!m || !!busy} onChange={(v) => setGroup(g.module, v, true)} label="All projects" />
                </span>
                {on && (
                  <Badge tone="primary" className="qf-snitch__nowrap" title={`${activeCount} of ${skills.length} skills available to the agents`}>
                    {activeCount}/{skills.length}
                  </Badge>
                )}
                <button
                  type="button"
                  className="qf-snitch__iconbtn"
                  aria-expanded={expanded}
                  aria-label={expanded ? `Hide ${g.title} skills` : `Show ${g.title} skills`}
                  title={expanded ? 'Hide skills' : 'Show skills'}
                  onClick={() => setOpen({ ...open, [g.module]: !expanded })}
                >
                  <Icon name={expanded ? 'chevron-up' : 'chevron-down'} />
                </button>
              </div>
            </div>
            {g.module === CLOUD_MODULE && groupOnForProjectOnly(state, CLOUD_MODULE) && (
              <div className="qf-snitch__callout qf-snitch__callout--warning" role="alert" data-testid="snitch-cloud-warning">
                <Icon name="warning" />
                <div className="qf-snitch__callout-body">
                  <span>
                    The cloud skills look for their helper files under your user skills folder (<code>~/.claude/skills</code>), so they only
                    work fully when installed for all projects.
                  </span>
                  <div>
                    <Button size="xs" variant="primary" disabled={!!busy} onClick={moveCloudToAllProjects}>
                      Install for all projects instead
                    </Button>
                  </div>
                </div>
              </div>
            )}
            {expanded && (
              <ul className="qf-snitch__skills">
                {skills.map((s) => {
                  const st = skillState(state, s.id)
                  const active = skillActive(state, s.id)
                  const off = skillOff(state, s.id)
                  const skillBusy = busy === `skill:${s.id}`
                  const description = desc[s.id] ?? s.description
                  return (
                    <li key={s.id} className={`qf-snitch__skill${active ? '' : ' qf-snitch__skill--off'}`} data-skill-row={s.id}>
                      {perSkill && on && st && (
                        <Switch
                          checked={!off}
                          disabled={!!busy}
                          onChange={(v) => setSkill(s.id, v, !!m?.global)}
                          className="qf-snitch__skill-switch"
                        />
                      )}
                      <div className="qf-snitch__skill-text">
                        <div className="qf-snitch__skill-name">
                          <span className="qf-snitch__ellipsis">{s.label}</span>
                          <code className="qf-snitch__ellipsis" title={`/${s.id}`}>
                            /{s.id}
                          </code>
                        </div>
                        <div className="qf-snitch__skill-desc" title={description}>
                          {description}
                        </div>
                      </div>
                      {skillBusy && <Spinner size="sm" />}
                      {active && (
                        <Button
                          size="xs"
                          variant={s.quick ? 'primary' : 'outline'}
                          leftIcon={<Icon name="play" />}
                          onClick={() => run(s.id)}
                          data-skill={s.id}
                          title={`Run ${s.label} (/${s.id})`}
                          className="qf-snitch__run-btn"
                        >
                          Run
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}
