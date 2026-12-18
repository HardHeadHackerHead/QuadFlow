import { useEffect, useMemo } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Button, EmptyState, Select } from '@quadflow/ui'
import { railway } from '../api'
import { dashboardUrl, deploymentTitle, formatUsd, isActive, relativeTime, shortSha, statusTone } from '../model'
import type { Route, ServiceTab } from '../nav'
import { refreshStatus, setLink, useRailway } from '../store'
import { ErrorLine, Ic, Loading, Section, StatusPill, useInterval, useLoad } from './common'

type ProjectRoute = Extract<Route, { view: 'project' }>

export function ProjectView({ ctx, route, go }: { ctx: PluginContext; route: ProjectRoute; go: (r: Route) => void }) {
  const api = railway(ctx)
  const link = useRailway((s) => s.link)
  const cost = useRailway((s) => s.costs?.byProject[route.projectId])
  const linkRoot = useRailway((s) => s.linkRoot)
  const { data: project, error, loading, reload } = useLoad(() => api.project(route.projectId), [route.projectId])

  const envs = useMemo(() => (project?.environments.edges ?? []).map((e) => e.node), [project])
  const envId =
    route.environmentId && envs.some((e) => e.id === route.environmentId)
      ? route.environmentId
      : (link?.projectId === route.projectId && link.environmentId) || project?.primaryEnvironmentId || envs[0]?.id
  const env = envs.find((e) => e.id === envId)
  const instances = (env?.serviceInstances.edges ?? []).map((e) => e.node).sort((a, b) => a.serviceName.localeCompare(b.serviceName))
  const volumes = (env?.volumeInstances.edges ?? []).map((e) => e.node)
  const busy = instances.some((i) => isActive(i.latestDeployment?.status))

  useInterval(() => void reload(), 8000, busy)
  useEffect(() => {
    void refreshStatus(ctx, route.projectId)
  }, [ctx, route.projectId, project])

  if (!project) return error ? <ErrorLine error={error} onRetry={() => void reload()} /> : <Loading label="Loading project…" />

  const linked = link?.projectId === project.id
  return (
    <div className="rw-page">
      <div className="rw-head">
        <div>
          <h2>{project.name}</h2>
          <p className="rw-muted">
            {project.description ? `${project.description} · ` : ''}
            {envs.length} environment{envs.length === 1 ? '' : 's'}
            {envs.some((e) => e.isEphemeral) ? ` (${envs.filter((e) => e.isEphemeral).length} from pull requests)` : ''}
            {cost !== undefined ? ` · ≈ ${formatUsd(cost)} this month` : ''}
          </p>
        </div>
        <div className="rw-row">
          {envs.length > 1 && (
            <Select
              size="sm"
              aria-label="Environment"
              value={envId ?? null}
              onChange={(id) => go({ view: 'project', projectId: project.id, environmentId: id })}
              options={envs.map((e) => ({ value: e.id, label: e.isEphemeral ? `${e.name} (PR)` : e.name }))}
            />
          )}
          {linkRoot &&
            (linked ? (
              <Button size="sm" onClick={() => void setLink(ctx, null)} title="Stop using this Railway project for the current QuadFlow project">
                Unlink
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => void setLink(ctx, { projectId: project.id, projectName: project.name, environmentId: envId })}
                title="Use this Railway project for the current QuadFlow project"
              >
                Link to this project
              </Button>
            ))}
          <Button size="sm" variant="ghost" rightIcon={<Ic name="external" />} onClick={() => void ctx.shell.openExternal(dashboardUrl(project.id, undefined, envId))}>
            Dashboard
          </Button>
        </div>
      </div>
      <ErrorLine error={error} onRetry={() => void reload()} />

      <Section title="Services" actions={loading ? <Loading label="" /> : undefined}>
        {instances.length === 0 && <EmptyState title="No services in this environment" />}
        <div className="rw-cards">
          {instances.map((si) => {
            const d = si.latestDeployment
            const domain = si.domains.customDomains[0]?.domain ?? si.domains.serviceDomains[0]?.domain
            const open = (tab?: ServiceTab) => go({ view: 'service', projectId: project.id, environmentId: si.environmentId, serviceId: si.serviceId, tab })
            const sha = shortSha(d?.meta?.commitHash)
            return (
              <div
                role="button"
                tabIndex={0}
                key={si.id}
                className={`rw-card rw-accent-${statusTone(d?.status)}`}
                onClick={() => open()}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    open()
                  }
                }}
              >
                <div className="rw-card-head">
                  <strong className="rw-name">{si.serviceName}</strong>
                  <StatusPill status={d?.status} />
                </div>
                <div className="rw-card-sub">
                  <Ic name={si.source?.image ? 'file' : 'folder'} /> {si.source?.repo ?? si.source?.image ?? (si.serviceName.toLowerCase().includes('postgres') || si.serviceName.toLowerCase().includes('redis') ? 'Database' : 'No source')}
                </div>
                {d && (
                  <div className="rw-card-sub" title={deploymentTitle(d)}>
                    {sha && <code className="rw-sha">{sha}</code>}
                    <span className="rw-ellipsis">{deploymentTitle(d)}</span>
                    <span className="rw-muted rw-nowrap">{relativeTime(d.createdAt)}</span>
                  </div>
                )}
                <div className="rw-card-foot">
                  {domain ? (
                    <button
                      type="button"
                      className="rw-link rw-ellipsis"
                      title={`Open https://${domain}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        void ctx.shell.openExternal(`https://${domain}`)
                      }}
                    >
                      {domain}
                    </button>
                  ) : (
                    <span className="rw-muted">{si.cronSchedule ? `Cron ${si.cronSchedule}` : si.sleepApplication ? 'Sleeps when idle' : 'No public domain'}</span>
                  )}
                  <span className="rw-card-actions">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation()
                        open('logs')
                      }}
                    >
                      Logs
                    </Button>
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      </Section>

      {volumes.length > 0 && (
        <Section title="Volumes">
          <ul className="rw-list">
            {volumes.map((v) => {
              const svc = instances.find((i) => i.serviceId === v.serviceId)
              const pct = v.sizeMB ? Math.min(100, Math.round((v.currentSizeMB / v.sizeMB) * 100)) : 0
              return (
                <li key={v.id} className="rw-item rw-static">
                  <span className="rw-item-main">
                    <span className="rw-item-title">{v.volume.name}</span>
                    <span className="rw-item-sub">
                      {svc?.serviceName ?? 'Unattached'} · {v.mountPath}
                      {v.state ? ` · ${v.state.toLowerCase()}` : ''}
                    </span>
                  </span>
                  <span className="rw-item-meta">
                    <span className="rw-meter" title={`${pct}%`}>
                      <span className={pct > 85 ? 'rw-tone-error' : 'rw-tone-primary'} style={{ width: `${pct}%` }} />
                    </span>
                    <span className="rw-muted">
                      {(v.currentSizeMB / 1024).toFixed(2)} / {(v.sizeMB / 1024).toFixed(0)} GB
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
        </Section>
      )}
    </div>
  )
}
