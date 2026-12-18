/**
 * Background watch: polls the watched projects' statuses, tells the user when a deployment fails
 * or crashes, and keeps badges on open Railway tiles and the linked project in the sidebar.
 */
import type { Disposable, PluginContext } from '@quadflow/plugin-api'
import { isActive, isFailed, statusLabel, statusTone } from './model'
import { buttons, deployToastId, fixAction, openServiceAction } from './toasts'
import { allProjects, checkToken, failedServices, hookRate, loadLink, loadPrefs, paced, refreshListing, refreshStatus, refreshStatuses, useRailway } from './store'

/** deploymentId → status seen on the last poll (only failures after the first poll are reported). */
const seen = new Map<string, string>()
let primed = false
const tiles = new Set<string>()
let ctxRef: PluginContext | null = null

export function registerTile(ctx: PluginContext, instanceId: string): () => void {
  tiles.add(instanceId)
  decorateTiles(ctx)
  return () => {
    tiles.delete(instanceId)
  }
}

function watchedProjectIds(ctx: PluginContext): string[] {
  const { link } = useRailway.getState()
  const watch = ctx.settings.get<string>('watch')
  if (watch === 'off') return []
  if (watch === 'all') return allProjects().map((p) => p.id)
  return link ? [link.projectId] : []
}

function decorateTiles(ctx: PluginContext) {
  if (!ctx.api.has('ui.decorate')) return
  const { link, statuses } = useRailway.getState()
  const st = link ? statuses[link.projectId] : undefined
  const failed = failedServices(st, link?.environmentId)
  for (const id of tiles) {
    if (!link || !st) {
      ctx.ui.decorate(id, null, 'status')
      continue
    }
    const tone = failed.length ? 'error' : statusTone(st.rollup)
    ctx.ui.decorate(
      id,
      {
        dot: tone === 'neutral' ? 'muted' : tone,
        label: failed.length ? `${failed.length} failing` : undefined,
        tooltip: failed.length ? `${link.projectName}: ${failed.map((f) => f.serviceName).join(', ')} failing` : `${link.projectName}: ${statusLabel(st.rollup)}`,
      },
      'status',
    )
  }
}

async function poll(ctx: PluginContext) {
  if ((await checkToken(ctx)) !== 'ok') return
  if (!useRailway.getState().listing) await refreshListing(ctx)
  const ids = watchedProjectIds(ctx)
  if (!ids.length) {
    decorateTiles(ctx)
    return
  }
  await refreshStatuses(ctx, ids)
  const { statuses, link } = useRailway.getState()
  const names = new Map(allProjects().map((p) => [p.id, p.name]))
  const notify = ctx.settings.get<boolean>('notifyOnFailure') !== false
  for (const id of ids) {
    for (const s of statuses[id]?.services ?? []) {
      const d = s.deployment
      if (!d) continue
      const before = seen.get(d.id)
      seen.set(d.id, d.status)
      if (primed && notify && isFailed(d.status) && before !== d.status && !useRailway.getState().pending.some((p) => p.serviceId === s.serviceId)) {
        const ref = { projectId: id, environmentId: s.environmentId, serviceId: s.serviceId }
        const crashed = d.status === 'CRASHED'
        ctx.notifications.toast({
          id: deployToastId(s.serviceId, s.environmentId),
          kind: 'error',
          label: crashed ? 'Crashed' : 'Deploy failed',
          title: `Railway: ${s.serviceName} ${crashed ? 'crashed' : 'failed to deploy'}`,
          subtitle: `${names.get(id) ?? 'Project'} · ${s.environmentName}`,
          // Older hosts show no subtitle: the body carries the same line there.
          body: ctx.api.has('notifications.dismissToast') ? undefined : `${names.get(id) ?? 'Project'} · ${s.environmentName}`,
          duration: 8000,
          ...buttons(ctx, [
            openServiceAction('View logs', ref, { tab: 'logs', logKind: crashed ? 'deploy' : 'build', deploymentId: d.id, icon: 'terminal', primary: true }),
            fixAction(ref),
          ]),
        })
      }
    }
  }
  primed = true
  // The linked project's failures also show on the project in the sidebar.
  if (link && ctx.api.has('notifications.projectAttention')) {
    const failed = failedServices(statuses[link.projectId], link.environmentId)
    await ctx.notifications
      .projectAttention(
        'railway-failing',
        failed.length
          ? { title: `Railway: ${failed.map((f) => f.serviceName).join(', ')} failing in {project}`, action: { command: 'railway/open-failing' }, expiresInMs: 24 * 3600_000 }
          : null,
      )
      .catch(() => undefined)
  }
  decorateTiles(ctx)
}

/** Deploys started from QuadFlow: checked every 10 s until they finish, then a notice. */
async function checkPending(ctx: PluginContext) {
  const { pending } = useRailway.getState()
  if (!pending.length) return
  const now = Date.now()
  for (const projectId of new Set(pending.map((p) => p.projectId))) await refreshStatus(ctx, projectId)
  const { statuses } = useRailway.getState()
  const left = pending.filter((p) => {
    if (now - p.since > 45 * 60_000) return false
    const s = statuses[p.projectId]?.services.find((x) => x.serviceId === p.serviceId && x.environmentId === p.environmentId)
    const d = s?.deployment
    // Only a deployment created after the click (a minute of clock slack) is ours.
    if (!d || Date.parse(d.createdAt) < p.since - 60_000 || isActive(d.status) || d.status === 'NEEDS_APPROVAL') return true
    seen.set(d.id, d.status)
    const ok = d.status === 'SUCCESS' || d.status === 'SLEEPING'
    const failed = isFailed(d.status)
    const ref = { projectId: p.projectId, environmentId: p.environmentId, serviceId: p.serviceId }
    const where = [allProjects().find((x) => x.id === p.projectId)?.name, s?.environmentName].filter(Boolean).join(' · ')
    ctx.notifications.toast({
      id: deployToastId(p.serviceId, p.environmentId),
      kind: ok ? 'success' : failed ? 'error' : 'info',
      label: 'Deploy',
      title: ok ? `${p.serviceName} is live` : `${p.serviceName}: deploy ${statusLabel(d.status).toLowerCase()}`,
      subtitle: where || undefined,
      body: ok ? undefined : 'Open Railway for the logs.',
      duration: failed ? 8000 : undefined,
      ...buttons(
        ctx,
        ok
          ? [openServiceAction('Open', ref, { tab: 'deployments', deploymentId: d.id, icon: 'external' })]
          : [
              openServiceAction('View logs', ref, { tab: 'logs', logKind: d.status === 'CRASHED' ? 'deploy' : 'build', deploymentId: d.id, icon: 'terminal', primary: true }),
              ...(failed ? [fixAction(ref)] : []),
            ],
      ),
    })
    return false
  })
  useRailway.setState({ pending: left })
}

export function startMonitor(ctx: PluginContext): Disposable {
  ctxRef = ctx
  hookRate(ctx)
  const syncSettings = () => useRailway.setState({ staleDays: Math.max(0, Number(ctx.settings.get('staleDays') ?? 7) || 0) })
  syncSettings()
  const settingsSub = ctx.settings.onDidChange(syncSettings)
  void loadPrefs(ctx)
  let fastTimer: ReturnType<typeof setTimeout> | null = null
  const fast = async () => {
    fastTimer = null
    try {
      await checkPending(ctx)
    } catch (e) {
      ctx.log.warn('Railway deploy check failed', e)
    }
    if (useRailway.getState().pending.length) fastTimer = setTimeout(fast, paced(10_000))
  }
  const pendingSub = useRailway.subscribe((s, prev) => {
    if (s.pending.length > prev.pending.length && !fastTimer) fastTimer = setTimeout(fast, 8_000)
  })
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  const loop = async () => {
    try {
      await poll(ctx)
    } catch (e) {
      ctx.log.warn('Railway poll failed', e)
    }
    if (stopped) return
    let secs = Math.max(15, Number(ctx.settings.get('pollSeconds') ?? 60) || 60)
    // Watching every project costs one request per project: never more often than every 5 minutes.
    if (ctx.settings.get('watch') === 'all') secs = Math.max(300, secs)
    timer = setTimeout(loop, paced(secs * 1000))
  }
  const unsub = useRailway.subscribe((s, prev) => {
    if (s.statuses !== prev.statuses || s.link !== prev.link) decorateTiles(ctx)
  })
  const projSub = ctx.project.onDidChange(() => {
    seen.clear()
    primed = false
    void loadLink(ctx).then(() => poll(ctx))
  })
  void loadLink(ctx).then(loop)
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    unsub()
    projSub()
    settingsSub()
    pendingSub()
    if (fastTimer) clearTimeout(fastTimer)
    for (const id of tiles) ctx.ui.decorate?.(id, null, 'status')
  }
}

/** Poll now (after a redeploy, a token change, …). */
export function pollNow(): void {
  if (ctxRef) void poll(ctxRef).catch(() => undefined)
}

