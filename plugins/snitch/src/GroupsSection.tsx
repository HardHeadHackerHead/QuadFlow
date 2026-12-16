/**
 * The skill groups: one switch per group (this project / all projects), the skills inside each
 * with a one-line description, a Run button for every skill the agents have and — on hosts with
 * plugin API 1.10 — a switch per skill. Cloud skills only work fully for all projects (they use
 * paths under the user's own skills folder), so a Cloud group on for one project gets a warning.
 */
import { useEffect, useState } from 'react'
import type { PluginAgentContextState, PluginContext } from '@quadflow/plugin-api'
import { Button, Checkbox, Icon, Spinner, Switch } from '@quadflow/ui'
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

  return (
    <ul className="qf-snitch__groups">
      {GROUPS.map((g) => {
        const m = state?.modules.find((x) => x.id === g.module)
        const on = !!m && (m.enabled || m.global)
        const pending = busy?.startsWith(`${g.module}:`) ?? false
        const expanded = open[g.module] ?? on
        return (
          <li key={g.module} className="qf-snitch__group" data-group={g.module}>
            <div className="qf-snitch__group-row">
              <button
                type="button"
                className="qf-snitch__iconbtn"
                aria-label={expanded ? `Hide ${g.title} skills` : `Show ${g.title} skills`}
                title={expanded ? 'Hide skills' : 'Show skills'}
                onClick={() => setOpen({ ...open, [g.module]: !expanded })}
              >
                <Icon name={expanded ? 'chevron-down' : 'chevron-right'} />
              </button>
              <Switch
                checked={on}
                disabled={!m || !!busy || m.global}
                onChange={(v) => setGroup(g.module, v, false)}
                label={g.title}
                description={g.blurb}
              />
              <span className="qf-snitch__spacer" />
              {pending && <Spinner size="sm" />}
              <Checkbox checked={!!m?.global} disabled={!m || !!busy} onChange={(v) => setGroup(g.module, v, true)} label="All projects" />
            </div>
            {g.module === CLOUD_MODULE && groupOnForProjectOnly(state, CLOUD_MODULE) && (
              <div className="qf-snitch__warning" role="alert" data-testid="snitch-cloud-warning">
                <Icon name="warning" />
                <span>
                  The cloud skills look for their helper files under your user skills folder (~/.claude/skills), so they only work fully when
                  installed for all projects.
                </span>
                <Button size="xs" variant="primary" disabled={!!busy} onClick={moveCloudToAllProjects}>
                  Install for all projects instead
                </Button>
              </div>
            )}
            {expanded && (
              <ul className="qf-snitch__skills">
                {groupSkills(g.module).map((s) => {
                  const st = skillState(state, s.id)
                  const active = skillActive(state, s.id)
                  const off = skillOff(state, s.id)
                  const skillBusy = busy === `skill:${s.id}`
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
                      <span className="qf-snitch__skill-text">
                        <span className="qf-snitch__skill-name">
                          {s.label} <code>/{s.id}</code>
                        </span>
                        <span className="qf-snitch__skill-desc">{desc[s.id] ?? s.description}</span>
                      </span>
                      {skillBusy && <Spinner size="sm" />}
                      {active && (
                        <Button size="xs" variant={s.quick ? 'primary' : 'secondary'} leftIcon={<Icon name="play" />} onClick={() => run(s.id)} data-skill={s.id}>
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
