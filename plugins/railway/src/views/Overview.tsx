import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Button, DropdownMenu, EmptyState, IconButton, SearchInput, SortableList } from '@quadflow/ui'
import {
  arrangeProjects,
  dashboardUrl,
  filterCounts,
  formatUsd,
  relativeTime,
  statusLabel,
  statusTone,
  type ProjectFilter,
  type ProjectRowInfo,
  type ProjectSort,
} from '../model'
import type { Route } from '../nav'
import {
  allProjects,
  dismissFailure,
  failedServices,
  loadPrefs,
  projectRows,
  quietFailures,
  refreshCosts,
  refreshListing,
  refreshStatuses,
  setLink,
  stillFailing,
  updatePrefs,
  useRailway,
  type ProjectStatus,
} from '../store'
import { Dot, ErrorLine, Ic, Loading, StatusPill } from './common'

const STALE_MS = 5 * 60_000

const SORTS: { id: ProjectSort; label: string }[] = [
  { id: 'custom', label: 'My order' },
  { id: 'recent', label: 'Last deploy' },
  { id: 'status', label: 'Status (failing first)' },
  { id: 'name', label: 'Name' },
  { id: 'cost', label: 'Cost this month' },
]

const FILTERS: { id: ProjectFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'failing', label: 'Failing' },
  { id: 'building', label: 'Deploying' },
  { id: 'online', label: 'Online' },
  { id: 'sleeping', label: 'Sleeping' },
]

/** Enter / Space on a focusable row acts like a click. */
const activate = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.target !== e.currentTarget) return
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    fn()
  }
}

export function Overview({ ctx, go }: { ctx: PluginContext; go: (r: Route) => void }) {
  const listing = useRailway((s) => s.listing)
  const loading = useRailway((s) => s.loadingListing)
  const error = useRailway((s) => s.listingError)
  const statuses = useRailway((s) => s.statuses)
  const link = useRailway((s) => s.link)
  const suggestion = useRailway((s) => s.suggestion)
  const prefs = useRailway((s) => s.prefs)
  const staleDays = useRailway((s) => s.staleDays)
  const costs = useRailway((s) => s.costs)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<ProjectFilter>('all')
  const [showHidden, setShowHidden] = useState(false)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    void loadPrefs(ctx)
  }, [ctx])

  useEffect(() => {
    if (!listing) return
    const now = Date.now()
    const stale = allProjects(listing)
      .map((p) => p.id)
      .filter((id) => !statuses[id] || now - statuses[id].at > STALE_MS)
    if (stale.length) void refreshStatuses(ctx, stale)
    // Only when the list changes; the monitor keeps watched projects fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing, ctx])

  useEffect(() => {
    if (listing) void refreshCosts(ctx)
  }, [ctx, listing])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => projectRows(listing, statuses, costs), [listing, statuses, costs, prefs.dismissed, staleDays])
  const counts = useMemo(() => filterCounts(rows, prefs), [rows, prefs])
  const workspaceOf = useMemo(() => {
    const m = new Map<string, string>()
    const named = (listing?.groups ?? []).filter((g) => g.workspace)
    if (named.length > 1) for (const g of named) for (const p of g.projects) m.set(p.id, g.workspace!.name)
    return m
  }, [listing])

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return arrangeProjects(rows, prefs, { filter, showHidden }).filter(
      (r) => !needle || r.name.toLowerCase().includes(needle) || statuses[r.id]?.services.some((s) => s.serviceName.toLowerCase().includes(needle)),
    )
  }, [rows, prefs, filter, showHidden, q, statuses])

  // A filter that no longer matches anything falls back to All.
  useEffect(() => {
    if (filter !== 'all' && counts[filter] === 0) setFilter('all')
  }, [counts, filter])

  if (!listing) return error ? <ErrorLine error={error} onRetry={() => void refreshListing(ctx)} /> : <Loading label="Loading projects…" />

  const hiddenCount = prefs.hidden.filter((id) => rows.some((r) => r.id === id)).length
  const failing = allProjects(listing).flatMap((p) => failedServices(statuses[p.id]).map((f) => ({ project: p, f })))
  const quiet = allProjects(listing).reduce((n, p) => n + quietFailures(statuses[p.id]).length, 0)
  const projected = costs ? Object.values(costs.byProject).reduce((a, b) => a + b, 0) : null
  const toggleHidden = (id: string) =>
    void updatePrefs(ctx, { hidden: prefs.hidden.includes(id) ? prefs.hidden.filter((h) => h !== id) : [...prefs.hidden, id] })

  if (editing) return <EditList ctx={ctx} rows={rows} onDone={() => setEditing(false)} />

  return (
    <div className="rw-page">
      {link ? (
        <div className="rw-strip">
          <Ic name="folder" />
          <span>
            This project deploys to <strong>{link.projectName}</strong>
          </span>
          <Button size="xs" variant="ghost" onClick={() => go({ view: 'project', projectId: link.projectId, environmentId: link.environmentId })}>
            Open
          </Button>
        </div>
      ) : suggestion ? (
        <div className="rw-strip">
          <Ic name="folder" />
          <span>
            Does this project deploy to <strong>{suggestion.name}</strong>?
          </span>
          <Button size="xs" variant="primary" onClick={() => void setLink(ctx, { projectId: suggestion.id, projectName: suggestion.name })}>
            Link
          </Button>
        </div>
      ) : null}

      {failing.length > 0 && (
        <div className="rw-callout rw-callout-error" role="status">
          <div className="rw-callout-head">
            <Dot tone="error" />
            <strong>
              {failing.length} service{failing.length === 1 ? '' : 's'} failing
            </strong>
          </div>
          <ul>
            {failing.map(({ project, f }) => (
              <li key={`${project.id}:${f.serviceId}`}>
                <button
                  type="button"
                  className="rw-link"
                  onClick={() => go({ view: 'service', projectId: project.id, environmentId: f.environmentId, serviceId: f.serviceId, tab: 'deployments' })}
                >
                  {project.name} <span className="rw-muted">/</span> {f.serviceName}
                </button>
                <span className="rw-muted">
                  {statusLabel(f.deployment?.status).toLowerCase()} · {relativeTime(f.deployment?.createdAt)}
                </span>
                {f.deployment && (
                  <button
                    type="button"
                    className="rw-link rw-dismiss"
                    title="Stop counting this failure. It counts again if the next deploy fails."
                    onClick={() => void dismissFailure(ctx, f.deployment!.id)}
                  >
                    Dismiss
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {costs ? (
        <div className="rw-summary">
          {costs?.billed.map((b) => (
            <span key={b.workspaceId} title={b.periodEnd ? `Billing period ends ${new Date(b.periodEnd).toLocaleDateString()}` : undefined}>
              <strong>{formatUsd(b.currentUsage)}</strong> billed so far{costs.billed.length > 1 ? ` · ${b.name}` : ''}
            </span>
          ))}
          {projected ? (
            <span title="Railway's usage estimate for this billing period × list prices (CPU, memory, egress, volumes). Plan fees and credits are not included.">
              ≈ <strong>{formatUsd(projected)}</strong> usage projected this month
            </span>
          ) : null}
          {!projected && !costs.billed.length && (
            <span title={costs.error ?? undefined}>
              Costs unavailable{costs.error ? ': ' + costs.error.split(' · ')[0] : ''}{' '}
              <button type="button" className="rw-link" onClick={() => void refreshCosts(ctx, true)}>
                Retry
              </button>
            </span>
          )}
          {quiet > 0 && (
            <span title={`Failures older than ${staleDays} days, or dismissed. They no longer count as failing.`}>
              {quiet} old failure{quiet === 1 ? '' : 's'} not counted
            </span>
          )}
        </div>
      ) : null}

      <div className="rw-toolbar">
        <SearchInput value={q} onChange={setQ} placeholder={`Search ${counts.all} projects and services`} aria-label="Search projects" size="sm" />
        <DropdownMenu
          trigger={
            <Button size="sm" variant="ghost" rightIcon={<Ic name="chevron-down" />}>
              {SORTS.find((s) => s.id === prefs.sort)?.label}
            </Button>
          }
          items={SORTS.map((s) => ({ id: s.id, label: s.label, checked: prefs.sort === s.id, onSelect: () => void updatePrefs(ctx, { sort: s.id }) }))}
        />
        <Button size="sm" variant="ghost" leftIcon={<Ic name="grip" />} onClick={() => setEditing(true)} title="Reorder and hide projects">
          Edit
        </Button>
      </div>

      <div className="rw-filters" role="tablist" aria-label="Filter by status">
        {FILTERS.filter((f) => f.id === 'all' || counts[f.id] > 0).map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            className={`rw-filter${filter === f.id ? ' rw-on' : ''}${f.id === 'failing' ? ' rw-filter-error' : ''}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label} <span>{counts[f.id]}</span>
          </button>
        ))}
        {loading && <Loading label="" />}
      </div>

      <ErrorLine error={error} onRetry={() => void refreshListing(ctx)} />

      {visible.length === 0 ? (
        <EmptyState
          title={q ? `Nothing matches “${q}”` : counts.all ? 'No projects here' : 'No projects yet'}
          description={q || counts.all ? undefined : 'Create one on railway.com, then refresh.'}
        />
      ) : (
        <ul className="rw-list" aria-label="Railway projects">
          {visible.map((r) => (
            <ProjectRow
              key={r.id}
              row={r}
              st={statuses[r.id]}
              linked={link?.projectId === r.id}
              hidden={prefs.hidden.includes(r.id)}
              workspace={workspaceOf.get(r.id)}
              onOpen={() => go({ view: 'project', projectId: r.id })}
              onService={(environmentId, serviceId) => go({ view: 'service', projectId: r.id, environmentId, serviceId })}
              onDashboard={() => void ctx.shell.openExternal(dashboardUrl(r.id))}
              onToggleHidden={() => toggleHidden(r.id)}
            />
          ))}
        </ul>
      )}

      {hiddenCount > 0 && (
        <button type="button" className="rw-link rw-center" onClick={() => setShowHidden((v) => !v)}>
          {showHidden ? 'Hide the hidden projects' : `Show ${hiddenCount} hidden project${hiddenCount === 1 ? '' : 's'}`}
        </button>
      )}
    </div>
  )
}

const MAX_CHIPS = 7

function ProjectRow(p: {
  row: ProjectRowInfo
  st: ProjectStatus | undefined
  linked: boolean
  hidden: boolean
  workspace?: string
  onOpen: () => void
  onService: (environmentId: string, serviceId: string) => void
  onDashboard: () => void
  onToggleHidden: () => void
}) {
  const { row, st } = p
  const services = (st?.services.filter((s) => s.environmentId === st.primaryEnvironmentId) ?? []).sort(
    (a, b) => Number(stillFailing(b.deployment)) - Number(stillFailing(a.deployment)) || a.serviceName.localeCompare(b.serviceName),
  )
  const tone = statusTone(row.status)
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        className={`rw-item rw-row-item rw-accent-${tone}${p.hidden ? ' rw-dim' : ''}`}
        onClick={p.onOpen}
        onKeyDown={activate(p.onOpen)}
      >
        <span className="rw-item-main">
          <span className="rw-item-title">
            <span className="rw-name">{row.name}</span>
            {p.linked && <span className="rw-chip">this project</span>}
            {p.workspace && <span className="rw-chip rw-chip-muted">{p.workspace}</span>}
            {p.hidden && <span className="rw-chip rw-chip-muted">hidden</span>}
          </span>
          <span className="rw-svcs">
            {!st && <span className="rw-muted">…</span>}
            {st && services.length === 0 && <span className="rw-muted">No services</span>}
            {services.slice(0, MAX_CHIPS).map((s) => (
              <button
                type="button"
                key={s.serviceId}
                className={`rw-svc${stillFailing(s.deployment) ? ' rw-svc-error' : ''}`}
                title={`${s.serviceName}: ${statusLabel(s.deployment?.status)}`}
                onClick={(e) => {
                  e.stopPropagation()
                  p.onService(s.environmentId, s.serviceId)
                }}
              >
                <Dot tone={statusTone(s.deployment?.status)} />
                {s.serviceName}
              </button>
            ))}
            {services.length > MAX_CHIPS && <span className="rw-muted">+{services.length - MAX_CHIPS}</span>}
          </span>
        </span>
        <span className="rw-item-meta">
          <span className="rw-hover-actions">
            <IconButton
              label="Open in the Railway dashboard"
              onClick={(e) => {
                e.stopPropagation()
                p.onDashboard()
              }}
            >
              <Ic name="external" />
            </IconButton>
            <IconButton
              label={p.hidden ? 'Show in the list' : 'Hide from the list'}
              onClick={(e) => {
                e.stopPropagation()
                p.onToggleHidden()
              }}
            >
              <Ic name="eye" />
            </IconButton>
          </span>
          <span className="rw-meta-stack">
            {row.status ? <StatusPill status={row.status} /> : <span className="rw-muted">—</span>}
            <span className="rw-muted rw-small" title={row.lastDeployAt ? `Last deploy ${new Date(row.lastDeployAt).toLocaleString()}` : undefined}>
              {relativeTime(row.lastDeployAt)}
              {row.cost !== undefined && (
                <span title="Estimated usage cost this billing period"> · ≈{formatUsd(row.cost)}</span>
              )}
            </span>
          </span>
        </span>
      </div>
    </li>
  )
}

/** Drag to reorder, eye to hide. Reordering switches the sort to “My order”. */
function EditList({ ctx, rows, onDone }: { ctx: PluginContext; rows: ProjectRowInfo[]; onDone: () => void }) {
  const prefs = useRailway((s) => s.prefs)
  const items = useMemo(() => arrangeProjects(rows, prefs, { showHidden: true }), [rows, prefs])
  const hidden = new Set(prefs.hidden)
  return (
    <div className="rw-page">
      <div className="rw-head">
        <div>
          <h2>Edit project list</h2>
          <p className="rw-muted">Drag to reorder. Hidden projects stay out of the list and the toolbar counts.</p>
        </div>
        <div className="rw-row">
          <Button size="sm" variant="ghost" onClick={() => void updatePrefs(ctx, { order: [], hidden: [], sort: 'custom' })}>
            Reset
          </Button>
          <Button size="sm" variant="primary" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
      <SortableList
        className="rw-sortable"
        itemClassName="rw-sort-row"
        items={items}
        getId={(r) => r.id}
        onReorder={(next) => void updatePrefs(ctx, { order: next.map((r) => r.id), sort: 'custom' })}
        renderItem={(r) => (
          <div className={`rw-sort-item${hidden.has(r.id) ? ' rw-dim' : ''}`}>
            <Dot tone={statusTone(r.status)} />
            <span className="rw-name">{r.name}</span>
            <label className="rw-check rw-push">
              <input
                type="checkbox"
                checked={!hidden.has(r.id)}
                onChange={() =>
                  void updatePrefs(ctx, { hidden: hidden.has(r.id) ? prefs.hidden.filter((h) => h !== r.id) : [...prefs.hidden, r.id] })
                }
              />
              Show
            </label>
          </div>
        )}
      />
    </div>
  )
}
