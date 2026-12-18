import { useCallback, useEffect, useState } from 'react'
import type { TileProps } from '@quadflow/plugin-api'
import { IconButton } from '@quadflow/ui'
import { registerTile } from '../monitor'
import { isRoute, useNavRequest, type Route } from '../nav'
import { allProjects, checkToken, loadLink, refreshListing, useRailway } from '../store'
import { Account, TokenSetup } from './Account'
import { Ic, Loading } from './common'
import { Overview } from './Overview'
import { ProjectView } from './ProjectView'
import { ServiceView } from './ServiceView'

export function RailwayTile(props: TileProps) {
  const { ctx, instance, setState, setTitle } = props
  const saved = (instance.state as { route?: unknown } | null)?.route
  const [route, setRoute] = useState<Route>(isRoute(saved) ? saved : { view: 'overview' })
  const tokenState = useRailway((s) => s.tokenState)
  const listing = useRailway((s) => s.listing)
  const statuses = useRailway((s) => s.statuses)

  const go = useCallback(
    (r: Route) => {
      setRoute(r)
      setState({ route: r } as never)
    },
    [setState],
  )

  useEffect(() => registerTile(ctx, instance.id), [ctx, instance.id])

  useEffect(() => {
    void checkToken(ctx).then((t) => {
      if (t === 'ok' && !useRailway.getState().listing) void refreshListing(ctx)
    })
    void loadLink(ctx)
  }, [ctx])

  // A command asked for a place (palette, toast, failing badge).
  const request = useNavRequest((s) => s.request)
  useEffect(() => {
    if (!request) return
    useNavRequest.setState({ request: null })
    go(request)
  }, [request, go])

  const project = 'projectId' in route ? allProjects(listing).find((p) => p.id === route.projectId) : undefined
  const serviceName =
    route.view === 'service' ? statuses[route.projectId]?.services.find((s) => s.serviceId === route.serviceId)?.serviceName : undefined

  useEffect(() => {
    setTitle(serviceName ? `Railway · ${serviceName}` : project ? `Railway · ${project.name}` : 'Railway')
  }, [project, serviceName, setTitle])

  let body
  if (tokenState === 'unknown') body = <Loading />
  else if (tokenState === 'missing' || tokenState === 'invalid') body = <TokenSetup ctx={ctx} invalid={tokenState === 'invalid'} />
  else if (route.view === 'account') body = <Account ctx={ctx} onDone={() => go({ view: 'overview' })} />
  else if (route.view === 'project') body = <ProjectView ctx={ctx} route={route} go={go} />
  else if (route.view === 'service') body = <ServiceView ctx={ctx} route={route} go={go} visible={props.visible} />
  else body = <Overview ctx={ctx} go={go} />

  const showChrome = tokenState === 'ok'
  return (
    <div className="qf-railway rw-root">
      {showChrome && (
        <header className="rw-top">
          <nav className="rw-crumbs" aria-label="Location">
            <button type="button" className="rw-crumb" onClick={() => go({ view: 'overview' })}>
              <RailwayMark /> Projects
            </button>
            {'projectId' in route && (
              <>
                <span className="rw-sep">/</span>
                <button type="button" className="rw-crumb" onClick={() => go({ view: 'project', projectId: route.projectId, environmentId: route.environmentId })}>
                  {project?.name ?? 'Project'}
                </button>
              </>
            )}
            {route.view === 'service' && (
              <>
                <span className="rw-sep">/</span>
                <span className="rw-crumb rw-crumb-current">{serviceName ?? 'Service'}</span>
              </>
            )}
          </nav>
          <div className="rw-row">
            <IconButton label="Refresh" onClick={() => void refreshListing(ctx)}>
              <Ic name="refresh" />
            </IconButton>
            <IconButton label="Railway account" onClick={() => go({ view: 'account' })}>
              <Ic name="settings" />
            </IconButton>
          </div>
        </header>
      )}
      <div className="rw-body">{body}</div>
    </div>
  )
}

/** A generic rails glyph (not Railway's logo). */
export function RailwayMark() {
  return (
    <svg className="rw-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3 6 21M16 3l2 18M7.5 7h9M7 12h10M6.5 17h11" />
    </svg>
  )
}
