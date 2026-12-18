/** Railway: projects, services, deployments, logs, variables, domains and metrics of your Railway account. */
import { useEffect } from 'react'
import { definePlugin, type MiniWidgetProps, type PaletteItem, type PluginContext, type TileProps } from '@quadflow/plugin-api'
import { errorText, railway } from './api'
import { fixWithAgent } from './fix'
import { isActive, statusLabel, statusTone, type Tone } from './model'
import { pollNow, startMonitor } from './monitor'
import { isRoute, openAt, type Route } from './nav'
import { allProjects, checkToken, failedServices, linkedDashboardUrl, refreshListing, refreshStatuses, useRailway, watchDeploy } from './store'
import { buttons, deployToastId, openServiceAction } from './toasts'
import { RailwayMark, RailwayTile } from './views/Tile'
import './style.css'

let stopMonitor: (() => void) | null = null

function linkedRoute(): Route | null {
  const l = useRailway.getState().link
  return l ? { view: 'project', projectId: l.projectId, environmentId: l.environmentId } : null
}

/** First failing service: in the linked project, else in any project with a known status. */
function firstFailing() {
  const { link, statuses } = useRailway.getState()
  const order = link ? [link.projectId, ...Object.keys(statuses).filter((id) => id !== link.projectId)] : Object.keys(statuses)
  for (const projectId of order) {
    const f = failedServices(statuses[projectId], projectId === link?.projectId ? link.environmentId : undefined)[0]
    if (f) return { projectId, f }
  }
  return null
}

/**
 * Toolbar "mini dashboard": the linked project's status, or a count over all projects when the
 * open QuadFlow project is not linked.
 */
function MiniWidget({ ctx }: MiniWidgetProps) {
  const tokenState = useRailway((s) => s.tokenState)
  const listing = useRailway((s) => s.listing)
  const link = useRailway((s) => s.link)
  const statuses = useRailway((s) => s.statuses)

  useEffect(() => {
    void checkToken(ctx).then((t) => {
      if (t === 'ok' && !useRailway.getState().listing) void refreshListing(ctx)
    })
  }, [ctx])
  useEffect(() => {
    if (tokenState !== 'ok' || !listing) return
    const ids = link ? [link.projectId] : allProjects(listing).map((p) => p.id)
    const missing = ids.filter((id) => !useRailway.getState().statuses[id])
    if (missing.length) void refreshStatuses(ctx, missing)
  }, [ctx, tokenState, listing, link])

  let tone: Tone = 'neutral'
  let text: string
  let title: string
  if (tokenState !== 'ok') {
    text = tokenState === 'unknown' ? 'Railway' : 'Connect'
    title = tokenState === 'invalid' ? 'Railway: the token was rejected. Open the tile to replace it.' : 'Railway: not connected. Open the tile to add a token.'
    tone = tokenState === 'invalid' ? 'error' : 'neutral'
  } else if (link) {
    const st = statuses[link.projectId]
    const failed = failedServices(st, link.environmentId)
    tone = failed.length ? 'error' : statusTone(st?.rollup)
    text = failed.length ? `${link.projectName} · ${failed.length} failing` : `${link.projectName} · ${st ? statusLabel(st.rollup) : '…'}`
    title = failed.length ? `${link.projectName}: ${failed.map((f) => f.serviceName).join(', ')} failing` : `${link.projectName}: ${statusLabel(st?.rollup)}`
  } else {
    const projects = allProjects(listing)
    const known = projects.map((p) => statuses[p.id]).filter(Boolean)
    const failing = projects.filter((p) => failedServices(statuses[p.id]).length)
    const busy = known.filter((st) => isActive(st!.rollup)).length
    const online = known.filter((st) => st!.rollup === 'SUCCESS' || st!.rollup === 'SLEEPING').length
    tone = failing.length ? 'error' : busy ? 'primary' : known.length ? 'success' : 'neutral'
    text = !listing ? 'Railway …' : failing.length ? `${failing.length} failing` : busy ? `${busy} deploying` : `${online}/${projects.length} up`
    title = failing.length
      ? `Railway: failing in ${failing.map((p) => p.name).join(', ')}`
      : `Railway: ${online} of ${projects.length} projects online${busy ? `, ${busy} deploying` : ''}. Link this project to watch it here.`
  }
  return (
    <span className="qf-railway rw-mini" title={title}>
      <span className="rw-mini-icon">
        <RailwayMark />
        <span className={`rw-dot rw-tone-${tone}${tone === 'primary' ? ' rw-pulse' : ''}`} />
      </span>
      <span className={`rw-mini-text${tone === 'error' ? ' rw-text-error' : ''}`}>{text}</span>
    </span>
  )
}

async function searchPalette(query: string, ctx: PluginContext): Promise<PaletteItem[]> {
  const st = useRailway.getState()
  if (st.tokenState !== 'ok') return []
  if (!st.listing) await refreshListing(ctx)
  const q = query.trim().toLowerCase()
  const items: PaletteItem[] = []
  for (const p of allProjects()) {
    const projectHit = !q || p.name.toLowerCase().includes(q)
    if (projectHit) {
      items.push({ id: `project:${p.id}`, title: `Railway: ${p.name}`, subtitle: 'Open project', keywords: ['railway', 'deploy'], run: () => openAt(ctx, { view: 'project', projectId: p.id }) })
    }
    for (const s of useRailway.getState().statuses[p.id]?.services ?? []) {
      if (q && !s.serviceName.toLowerCase().includes(q) && !projectHit) continue
      const base = { projectId: p.id, environmentId: s.environmentId, serviceId: s.serviceId }
      items.push({
        id: `logs:${s.serviceId}:${s.environmentId}`,
        title: `Railway: ${s.serviceName} logs`,
        subtitle: `${p.name} · ${s.environmentName} · ${statusLabel(s.deployment?.status)}`,
        keywords: ['railway', 'logs'],
        run: () => openAt(ctx, { view: 'service', ...base, tab: 'logs' }),
      })
      items.push({
        id: `deploy:${s.serviceId}:${s.environmentId}`,
        title: `Railway: Deploy ${s.serviceName}`,
        subtitle: `${p.name} · ${s.environmentName} · latest commit`,
        keywords: ['railway', 'deploy', 'redeploy'],
        run: async () => {
          if (!(await ctx.ui.confirm({ title: `Deploy ${s.serviceName}?`, message: `Builds and deploys the latest commit to ${s.environmentName}.`, confirmLabel: 'Deploy' }))) return
          const toast = { id: deployToastId(s.serviceId, s.environmentId), label: 'Deploy', subtitle: `${s.serviceName} · ${p.name} · ${s.environmentName}` }
          try {
            await railway(ctx).deployLatest(s.serviceId, s.environmentId)
            watchDeploy({ projectId: p.id, environmentId: s.environmentId, serviceId: s.serviceId, serviceName: s.serviceName })
            ctx.notifications.toast({
              ...toast,
              kind: 'info',
              icon: 'ship',
              title: `Deploying ${s.serviceName}`,
              body: 'You will be told when it is live.',
              ...buttons(ctx, [openServiceAction('Build logs', base, { tab: 'logs', logKind: 'build', icon: 'terminal', primary: true })]),
            })
            pollNow()
          } catch (e) {
            ctx.notifications.toast({
              ...toast,
              kind: 'error',
              title: 'Deploy failed to start',
              body: errorText(e),
              duration: 8000,
              ...buttons(ctx, [openServiceAction('Open', base, { tab: 'deployments', icon: 'external', primary: true })]),
            })
          }
        },
      })
    }
  }
  return items.slice(0, 60)
}

export default definePlugin({
  activate(ctx) {
    stopMonitor = startMonitor(ctx)
  },
  deactivate() {
    stopMonitor?.()
    stopMonitor = null
  },
  tiles: { railway: (props: TileProps) => <RailwayTile {...props} /> },
  miniWidgets: { railway: MiniWidget },
  commands: {
    open: (ctx) => ctx.ui.openTile('railway'),
    'open-linked': (ctx) => openAt(ctx, linkedRoute() ?? { view: 'overview' }),
    'open-failing': (ctx) => {
      const hit = firstFailing()
      if (!hit) return openAt(ctx, linkedRoute() ?? { view: 'overview' })
      return openAt(ctx, { view: 'service', projectId: hit.projectId, environmentId: hit.f.environmentId, serviceId: hit.f.serviceId, tab: 'deployments' })
    },
    'fix-failing': async (ctx, args) => {
      // A toast's "Fix with agent" names its service; the palette command takes the first failing one.
      const want = args as { projectId?: unknown; environmentId?: unknown; serviceId?: unknown } | null
      const named =
        want && typeof want.serviceId === 'string'
          ? failedServices(useRailway.getState().statuses[String(want.projectId)], String(want.environmentId)).find((f) => f.serviceId === want.serviceId)
          : undefined
      const hit = named ? { projectId: String(want!.projectId), f: named } : firstFailing()
      if (!hit?.f.deployment) {
        ctx.notifications.toast({ kind: 'info', icon: 'check', title: 'No failing Railway deploys', body: 'Nothing to fix right now.' })
        return
      }
      const name = allProjects().find((p) => p.id === hit.projectId)?.name ?? 'Project'
      try {
        const deployment = await railway(ctx).deployments(hit.projectId, hit.f.environmentId, hit.f.serviceId, 1)
        await fixWithAgent(ctx, { projectName: name, serviceName: hit.f.serviceName, environmentName: hit.f.environmentName, deployment: deployment[0] ?? { ...hit.f.deployment } })
      } catch (e) {
        ctx.notifications.toast({
          id: deployToastId(hit.f.serviceId, hit.f.environmentId),
          kind: 'error',
          title: 'Could not start the agent',
          subtitle: `${hit.f.serviceName} · ${name}`,
          body: errorText(e),
          duration: 8000,
          ...buttons(ctx, [
            openServiceAction('Build logs', { projectId: hit.projectId, environmentId: hit.f.environmentId, serviceId: hit.f.serviceId }, { tab: 'logs', logKind: 'build', deploymentId: hit.f.deployment.id, icon: 'terminal', primary: true }),
          ]),
        })
      }
    },
    'open-dashboard': async (ctx) => {
      const url = linkedDashboardUrl()
      await ctx.shell.openExternal(url ?? 'https://railway.com/dashboard')
    },
    refresh: async (ctx) => {
      await refreshListing(ctx)
      pollNow()
    },
    'open-at': (ctx, args) => {
      const route = (args as { route?: unknown } | null)?.route ?? args
      return openAt(ctx, isRoute(route) ? route : { view: 'overview' })
    },
  },
  paletteProviders: { railway: { search: searchPalette } },
})
