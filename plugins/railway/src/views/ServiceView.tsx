import { useMemo } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Button, Tabs } from '@quadflow/ui'
import { railway } from '../api'
import { fixWithAgent } from '../fix'
import { dashboardUrl, deploymentTitle, isActive, isFailed, relativeTime, shortSha, statusLabel } from '../model'
import { pollNow } from '../monitor'
import { dismissFailure, stillFailing, useRailway, watchDeploy } from '../store'
import { buttons, openServiceAction } from '../toasts'
import type { Route, ServiceTab } from '../nav'
import type { Deployment, Project, ServiceInstance, VolumeInstance } from '../types'
import { Dot, ErrorLine, Ic, Loading, StatusPill, useAction, useInterval, useLoad } from './common'
import { Domains } from './Domains'
import { Logs } from './Logs'
import { Metrics } from './Metrics'
import { Variables } from './Variables'

export type ServiceRoute = Extract<Route, { view: 'service' }>

export interface ServiceCtx {
  ctx: PluginContext
  project: Project
  instance: ServiceInstance
  environmentName: string
  route: ServiceRoute
  go: (r: Route) => void
  visible: boolean
}

const TABS: { value: ServiceTab; label: string }[] = [
  { value: 'deployments', label: 'Deployments' },
  { value: 'logs', label: 'Logs' },
  { value: 'variables', label: 'Variables' },
  { value: 'domains', label: 'Domains' },
  { value: 'metrics', label: 'Metrics' },
  { value: 'settings', label: 'Settings' },
]

export function ServiceView({ ctx, route, go, visible }: { ctx: PluginContext; route: ServiceRoute; go: (r: Route) => void; visible: boolean }) {
  const api = railway(ctx)
  const headAct = useAction()
  useRailway((st) => st.prefs.dismissed) // re-render when a failure is dismissed
  const { data: project, error, reload } = useLoad(() => api.project(route.projectId), [route.projectId])
  const env = project?.environments.edges.map((e) => e.node).find((e) => e.id === route.environmentId)
  const instance = env?.serviceInstances.edges.map((e) => e.node).find((s) => s.serviceId === route.serviceId)
  const tab = route.tab ?? 'deployments'

  if (!project) return error ? <ErrorLine error={error} onRetry={() => void reload()} /> : <Loading label="Loading service…" />
  if (!env || !instance) return <ErrorLine error="This service is not in that environment any more." />

  const s: ServiceCtx = { ctx, project, instance, environmentName: env.name, route, go, visible }
  const latest = instance.latestDeployment
  const failing = stillFailing(latest)
  const volume = env.volumeInstances.edges.map((e) => e.node).find((v) => v.serviceId === instance.serviceId)
  const domain = instance.domains.customDomains[0]?.domain ?? instance.domains.serviceDomains[0]?.domain
  return (
    <div className="rw-page rw-page-fill">
      <div className="rw-head">
        <div className="rw-min0">
          <h2 className="rw-title-row">
            <span className="rw-name">{instance.serviceName}</span>
            <StatusPill status={latest?.status} />
          </h2>
          <p className="rw-muted rw-ellipsis">
            {env.name}
            {instance.source?.repo || instance.source?.image ? ` · ${instance.source?.repo ?? instance.source?.image}` : ''}
            {latest ? ` · deployed ${relativeTime(latest.createdAt)}` : ''}
          </p>
        </div>
        <div className="rw-row">
          {instance.cronSchedule && (
            <Button
              size="sm"
              variant="ghost"
              loading={headAct.busy === 'cron'}
              title={`Runs on ${instance.cronSchedule}${instance.nextCronRunAt ? `; next run ${new Date(instance.nextCronRunAt).toLocaleString()}` : ''}`}
              onClick={async () => {
                if (!latest) return
                if (!(await ctx.ui.confirm({ title: `Run ${instance.serviceName} now?`, message: 'Starts the cron job once, outside its schedule.', confirmLabel: 'Run now' }))) return
                if (await headAct.run('cron', () => railway(ctx).runCron(instance.id)))
                  ctx.notifications.toast({
                    kind: 'success',
                    title: `${instance.serviceName} started`,
                    subtitle: `Cron · ${env.name}`,
                    ...buttons(ctx, [
                      openServiceAction('View logs', { projectId: project.id, environmentId: instance.environmentId, serviceId: instance.serviceId }, { tab: 'logs', logKind: 'deploy', icon: 'terminal', primary: true }),
                    ]),
                  })
              }}
            >
              Run now
            </Button>
          )}
          {domain && (
            <Button size="sm" variant="ghost" rightIcon={<Ic name="external" />} onClick={() => void ctx.shell.openExternal(`https://${domain}`)} title={`https://${domain}`}>
              Open site
            </Button>
          )}
          <Button size="sm" variant="ghost" rightIcon={<Ic name="external" />} onClick={() => void ctx.shell.openExternal(dashboardUrl(project.id, instance.serviceId, env.id))}>
            Dashboard
          </Button>
        </div>
      </div>
      <ErrorLine error={headAct.error} />
      {(instance.cronSchedule || volume || isDatabase(instance)) && (
        <div className="rw-facts">
          {instance.cronSchedule && (
            <span>
              <Ic name="refresh" /> Cron <code>{instance.cronSchedule}</code>
              {instance.nextCronRunAt && <span className="rw-muted"> · next {relativeTime(instance.nextCronRunAt).replace(' ago', '').replace('just now', 'now')}{Date.parse(instance.nextCronRunAt) > Date.now() ? ` (${new Date(instance.nextCronRunAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : ''}</span>}
              {latest && <span className="rw-muted"> · last run {statusLabel(latest.status).toLowerCase()}</span>}
            </span>
          )}
          {volume && <VolumeMeter v={volume} />}
          {isDatabase(instance) && <ConnectButtons s={s} />}
        </div>
      )}
      {latest && failing && tab !== 'deployments' && (
        <div className="rw-callout rw-callout-error rw-row">
          <Dot tone="error" />
          <span className="rw-grow-1">
            The latest deploy {latest.status === 'CRASHED' ? 'crashed' : 'failed'} ({relativeTime(latest.createdAt)}).
          </span>
          <Button size="xs" variant="ghost" onClick={() => go({ ...route, tab: 'logs', deploymentId: latest.id, logKind: latest.status === 'FAILED' ? 'build' : 'deploy' })}>
            See logs
          </Button>
          <Button size="xs" variant="ghost" onClick={() => go({ ...route, tab: 'deployments' })}>
            Deployments
          </Button>
          <Button size="xs" variant="ghost" title="Stop counting this failure" onClick={() => void dismissFailure(ctx, latest.id)}>
            Dismiss
          </Button>
        </div>
      )}
      <Tabs size="sm" value={tab} onChange={(t) => go({ ...route, tab: t })} items={TABS} />
      <div className="rw-tab">
        {tab === 'deployments' && <Deployments s={s} onChanged={() => void reload()} />}
        {tab === 'logs' && <Logs s={s} />}
        {tab === 'variables' && <Variables s={s} />}
        {tab === 'domains' && <Domains s={s} />}
        {tab === 'metrics' && <Metrics s={s} />}
        {tab === 'settings' && <Settings s={s} />}
      </div>
    </div>
  )
}

function Deployments({ s, onChanged }: { s: ServiceCtx; onChanged: () => void }) {
  const { ctx, project, instance, route, go } = s
  const api = railway(ctx)
  const { data, error, loading, reload } = useLoad(() => api.deployments(project.id, instance.environmentId, instance.serviceId, 25), [instance.id])
  const act = useAction()
  const list = useMemo(() => data ?? [], [data])
  const active = list.some((d) => isActive(d.status))
  useInterval(() => void reload(), 5000, active && s.visible)

  const run = async (key: string, fn: () => Promise<unknown>, confirm?: { title: string; message: string; danger?: boolean; label: string }) => {
    if (confirm && !(await ctx.ui.confirm({ title: confirm.title, message: confirm.message, confirmLabel: confirm.label, danger: confirm.danger }))) return
    if (await act.run(key, fn)) {
      // Deploy-like actions: tell the user when the new deployment is live (or failed).
      if (/^(deploy|redeploy|rollback|restart)/.test(key)) {
        watchDeploy({ projectId: project.id, environmentId: instance.environmentId, serviceId: instance.serviceId, serviceName: instance.serviceName })
      }
      await reload()
      onChanged()
      pollNow()
    }
  }
  const latestLive = list.find((d) => d.status === 'SUCCESS' || d.status === 'SLEEPING')

  return (
    <div className="rw-stack">
      <div className="rw-row">
        <Button
          size="sm"
          variant="primary"
          loading={act.busy === 'deploy'}
          disabled={!instance.source?.repo && !instance.source?.image}
          title={instance.source?.repo ? 'Build and deploy the latest commit of the connected branch' : 'Pull and deploy the image again'}
          onClick={() => void run('deploy', () => api.deployLatest(instance.serviceId, instance.environmentId))}
        >
          Deploy latest
        </Button>
        {latestLive && (
          <Button
            size="sm"
            loading={act.busy === `restart:${latestLive.id}`}
            onClick={() =>
              void run(`restart:${latestLive.id}`, () => api.restart(latestLive.id), {
                title: `Restart ${instance.serviceName}?`,
                message: 'The running deployment is restarted without a new build.',
                label: 'Restart',
              })
            }
          >
            Restart
          </Button>
        )}
        {loading && <Loading label="" />}
      </div>
      <ErrorLine error={act.error ?? error} onRetry={act.error ? undefined : () => void reload()} />
      <ul className="rw-list">
        {list.map((d, i) => (
          <DeploymentRow
            key={d.id}
            d={d}
            current={i === 0 || d.id === instance.latestDeployment?.id}
            busy={act.busy}
            onLogs={(kind) => go({ ...route, tab: 'logs', deploymentId: d.id, logKind: kind })}
            onRedeploy={() => void run(`redeploy:${d.id}`, () => api.redeploy(d.id), { title: 'Redeploy?', message: `Build and deploy “${deploymentTitle(d)}” again.`, label: 'Redeploy' })}
            onRollback={() =>
              void run(`rollback:${d.id}`, () => api.rollback(d.id), {
                title: 'Roll back to this deployment?',
                message: `Railway redeploys the image of “${deploymentTitle(d)}” (no new build).`,
                label: 'Roll back',
              })
            }
            onCancel={() => void run(`cancel:${d.id}`, () => api.cancel(d.id))}
            onRemove={() =>
              void run(`remove:${d.id}`, () => api.remove(d.id), {
                title: 'Remove this deployment?',
                message: d.status === 'SUCCESS' ? 'It stops serving traffic. The service has nothing running until you deploy again.' : 'It is removed from the service.',
                label: 'Remove',
                danger: true,
              })
            }
            onFix={() =>
              void act.run(`fix:${d.id}`, () => fixWithAgent(ctx, { projectName: project.name, serviceName: instance.serviceName, environmentName: s.environmentName, deployment: d }))
            }
          />
        ))}
        {!loading && !list.length && <li className="rw-muted rw-pad">No deployments yet.</li>}
      </ul>
    </div>
  )
}

function DeploymentRow(p: {
  d: Deployment
  current: boolean
  busy: string | null
  onLogs: (kind: 'deploy' | 'build') => void
  onRedeploy: () => void
  onRollback: () => void
  onCancel: () => void
  onRemove: () => void
  onFix: () => void
}) {
  const { d } = p
  const sha = shortSha(d.meta?.commitHash)
  const failed = isFailed(d.status)
  const busy = (k: string) => p.busy === `${k}:${d.id}`
  return (
    <li className={`rw-item rw-static${p.current ? ' rw-current' : ''}`}>
      <span className="rw-item-main">
        <span className="rw-item-title">
          <StatusPill status={d.status} /> <span title={deploymentTitle(d)}>{deploymentTitle(d)}</span>
        </span>
        <span className="rw-item-sub">
          {sha && <code>{sha}</code>}
          {typeof d.meta?.branch === 'string' && <span>{d.meta.branch}</span>}
          <span>{relativeTime(d.createdAt)}</span>
          {d.creator?.name && <span>by {d.creator.name}</span>}
        </span>
      </span>
      <span className="rw-item-actions">
        {failed && (
          <Button className="rw-keep" size="xs" variant="primary" loading={busy('fix')} onClick={p.onFix} title="Start a coding agent in this project with the logs of this deployment">
            Fix with agent
          </Button>
        )}
        <Button size="xs" variant="ghost" onClick={() => p.onLogs(failed && d.status === 'FAILED' ? 'build' : 'deploy')}>
          Logs
        </Button>
        {isActive(d.status) ? (
          <Button size="xs" variant="ghost" loading={busy('cancel')} onClick={p.onCancel}>
            Cancel
          </Button>
        ) : (
          <>
            {d.canRedeploy && (
              <Button size="xs" variant="ghost" loading={busy('redeploy')} onClick={p.onRedeploy}>
                Redeploy
              </Button>
            )}
            {!p.current && d.canRollback && (
              <Button size="xs" variant="ghost" loading={busy('rollback')} onClick={p.onRollback}>
                Roll back
              </Button>
            )}
            {d.status !== 'REMOVED' && (
              <Button size="xs" variant="ghost" loading={busy('remove')} onClick={p.onRemove} title="Remove this deployment">
                <Ic name="trash" />
              </Button>
            )}
          </>
        )}
      </span>
    </li>
  )
}

function Settings({ s }: { s: ServiceCtx }) {
  const i = s.instance
  const rows: [string, string | number | null | undefined][] = [
    ['Source', i.source?.repo ? `GitHub · ${i.source.repo}` : i.source?.image ? `Image · ${i.source.image}` : 'None'],
    ['Builder', i.builder],
    ['Root directory', i.rootDirectory],
    ['Build command', i.buildCommand],
    ['Start command', i.startCommand],
    ['Healthcheck', i.healthcheckPath],
    ['Restart policy', i.restartPolicyType?.toLowerCase().replace(/_/g, ' ')],
    ['Region', i.region],
    ['Replicas', i.numReplicas],
    ['Sleep when idle', i.sleepApplication ? 'On' : 'Off'],
    ['Cron schedule', i.cronSchedule ? `${i.cronSchedule}${i.nextCronRunAt ? ` (next ${new Date(i.nextCronRunAt).toLocaleString()})` : ''}` : null],
    ['Upstream', i.upstreamUrl],
  ]
  return (
    <div className="rw-stack">
      <dl className="rw-dl">
        {rows
          .filter(([, v]) => v !== null && v !== undefined && v !== '')
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>
                <code>{String(v)}</code>
              </dd>
            </div>
          ))}
      </dl>
      <p className="rw-muted">
        Change these in the Railway dashboard, in <code>railway.toml</code>, or ask an agent (the Railway MCP server can update service settings).
      </p>
    </div>
  )
}

const DB_IMAGE = /postgres|mysql|mariadb|redis|mongo|valkey|clickhouse/i

function isDatabase(i: ServiceInstance): boolean {
  return DB_IMAGE.test(i.source?.image ?? '') || (!i.source?.repo && DB_IMAGE.test(i.serviceName))
}

function VolumeMeter({ v }: { v: VolumeInstance }) {
  const pct = v.sizeMB ? Math.min(100, Math.round((v.currentSizeMB / v.sizeMB) * 100)) : 0
  return (
    <span title={`${v.volume.name} at ${v.mountPath}`}>
      <Ic name="folder" /> Volume{' '}
      <span className="rw-meter">
        <span className={pct > 85 ? 'rw-tone-error' : 'rw-tone-primary'} style={{ width: `${pct}%` }} />
      </span>{' '}
      <span className={pct > 85 ? 'rw-text-error' : 'rw-muted'}>
        {(v.currentSizeMB / 1024).toFixed(2)} / {(v.sizeMB / 1024).toFixed(0)} GB ({pct}%)
      </span>
    </span>
  )
}

/** Copy a database's connection URLs (read from its variables only when clicked). */
function ConnectButtons({ s }: { s: ServiceCtx }) {
  const { ctx, project, instance } = s
  const act = useAction()
  const copy = (key: 'private' | 'public') =>
    act.run(key, async () => {
      const vars = await railway(ctx).variables(project.id, instance.environmentId, instance.serviceId)
      const names = Object.keys(vars)
      const pick =
        key === 'public'
          ? names.find((n) => /_PUBLIC_URL$/.test(n))
          : names.find((n) => /^(DATABASE_URL|REDIS_URL|MONGO_URL|MYSQL_URL)$/.test(n)) ?? names.find((n) => /_URL$/.test(n) && !/PUBLIC/.test(n))
      if (!pick) throw new Error(key === 'public' ? 'This database has no public URL (no TCP proxy).' : 'No connection URL variable found.')
      await ctx.clipboard.writeText(vars[pick])
      ctx.notifications.toast({ kind: 'success', title: `${pick} copied`, body: key === 'private' ? 'Works from other services in this project.' : 'Works from your machine.' })
    })
  return (
    <span className="rw-row">
      <Button size="xs" variant="ghost" loading={act.busy === 'private'} onClick={() => void copy('private')} title="Copy the internal connection URL (other services in this project)">
        <Ic name="copy" /> Internal URL
      </Button>
      <Button size="xs" variant="ghost" loading={act.busy === 'public'} onClick={() => void copy('public')} title="Copy the public connection URL (from your machine)">
        <Ic name="copy" /> Public URL
      </Button>
      {act.error && <span className="rw-text-error rw-small">{act.error}</span>}
    </span>
  )
}
