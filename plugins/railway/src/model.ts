/** Pure helpers (no host API): status rules, formatting, log merging, project matching. */
import type { Deployment, DeploymentStatus, LogLine, Measurement, MetricsResult, ProjectSummary } from './types'

export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'error'

const ACTIVE: DeploymentStatus[] = ['BUILDING', 'DEPLOYING', 'INITIALIZING', 'QUEUED', 'WAITING']
const FAILED: DeploymentStatus[] = ['FAILED', 'CRASHED']

export const isActive = (s: DeploymentStatus | null | undefined): boolean => !!s && ACTIVE.includes(s)
export const isFailed = (s: DeploymentStatus | null | undefined): boolean => !!s && FAILED.includes(s)

export function statusTone(s: DeploymentStatus | null | undefined): Tone {
  if (!s) return 'neutral'
  if (isFailed(s)) return 'error'
  if (isActive(s) || s === 'NEEDS_APPROVAL') return 'primary'
  if (s === 'SUCCESS') return 'success'
  if (s === 'SLEEPING') return 'warning'
  return 'neutral'
}

const LABELS: Partial<Record<DeploymentStatus, string>> = {
  SUCCESS: 'Online',
  NEEDS_APPROVAL: 'Needs approval',
}

export function statusLabel(s: DeploymentStatus | null | undefined): string {
  if (!s) return 'No deploys'
  return LABELS[s] ?? s.charAt(0) + s.slice(1).toLowerCase()
}

/** The status that says the most about a group of services: failed > in progress > sleeping > online. */
export function rollupStatus(statuses: (DeploymentStatus | null | undefined)[]): DeploymentStatus | null {
  const present = statuses.filter((s): s is DeploymentStatus => !!s && s !== 'REMOVED' && s !== 'SKIPPED')
  const order: ((s: DeploymentStatus) => boolean)[] = [isFailed, isActive, (s) => s === 'NEEDS_APPROVAL', (s) => s === 'SLEEPING', (s) => s === 'SUCCESS']
  for (const pick of order) {
    const hit = present.find(pick)
    if (hit) return hit
  }
  return present[0] ?? null
}

export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const s = Math.round((now - t) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  if (d < 30) return `${d}d ago`
  const mo = Math.round(d / 30.4)
  if (mo < 12) return `${mo}mo ago`
  return `${Math.round(d / 365)}y ago`
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The Railway project whose name fits a folder name (exact after normalizing, then containment). */
export function matchProject(folderName: string, projects: ProjectSummary[]): ProjectSummary | null {
  const f = norm(folderName)
  if (!f) return null
  const exact = projects.find((p) => norm(p.name) === f)
  if (exact) return exact
  const contained = projects.filter((p) => {
    const n = norm(p.name)
    return Math.min(n.length, f.length) >= 6 && (n.includes(f) || f.includes(n))
  })
  return contained.length === 1 ? contained[0] : null
}

const logKey = (l: LogLine) => `${l.timestamp}\u0000${l.message}`

/** Append new log lines (deduplicated, in timestamp order), keeping the last `max`. */
export function mergeLogs(existing: LogLine[], incoming: LogLine[], max = 5000): LogLine[] {
  if (!incoming.length) return existing
  const seen = new Set(existing.map(logKey))
  const fresh = incoming.filter((l) => {
    const k = logKey(l)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  if (!fresh.length) return existing
  const all = existing.concat(fresh)
  // Railway answers in order; only sort when a page overlaps the existing tail.
  const lastOld = existing.length ? existing[existing.length - 1].timestamp : ''
  if (fresh.some((l) => l.timestamp < lastOld)) all.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0))
  return all.length > max ? all.slice(all.length - max) : all
}

export function severityTone(sev: string | null | undefined, message = ''): Tone {
  const s = (sev ?? '').toLowerCase()
  if (s === 'error' || s === 'err' || s === 'fatal') return 'error'
  if (s === 'warn' || s === 'warning') return 'warning'
  if (!s && /\b(error|exception|failed|panic)\b/i.test(message)) return 'error'
  return 'neutral'
}

export function httpStatusTone(code: number): Tone {
  if (code >= 500) return 'error'
  if (code >= 400) return 'warning'
  if (code >= 300) return 'primary'
  return 'success'
}

/** `KEY=value` lines (a `.env` file): comments, `export `, and quoted values handled. */
export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2]
    const q = value[0]
    if (q === '"' || q === "'" || q === '`') {
      // A quoted value may span lines.
      let body = value.slice(1)
      while (!body.endsWith(q) && i + 1 < lines.length) body += '\n' + lines[++i]
      value = body.endsWith(q) ? body.slice(0, -1) : body
      if (q === '"') value = value.replace(/\\n/g, '\n').replace(/\\"/g, '"')
    } else {
      value = value.replace(/\s+#.*$/, '').trim()
    }
    out[m[1]] = value
  }
  return out
}

export function maskValue(v: string): string {
  if (/^\$\{\{.*\}\}$/.test(v.trim())) return v // a reference, not a secret
  return v.length ? '•'.repeat(Math.min(12, Math.max(6, v.length))) : ''
}

export function deploymentTitle(d: Deployment): string {
  const m = d.meta ?? {}
  const msg = typeof m.commitMessage === 'string' ? m.commitMessage.split('\n')[0] : ''
  if (msg) return msg
  if (typeof m.image === 'string' && m.image) return m.image
  if (typeof m.reason === 'string' && m.reason) return m.reason.charAt(0).toUpperCase() + m.reason.slice(1)
  return 'Deployment'
}

export const shortSha = (sha: unknown): string => (typeof sha === 'string' ? sha.slice(0, 7) : '')

export function dashboardUrl(projectId: string, serviceId?: string, environmentId?: string, deploymentId?: string): string {
  let u = `https://railway.com/project/${encodeURIComponent(projectId)}`
  if (serviceId) {
    u += `/service/${encodeURIComponent(serviceId)}`
    if (deploymentId) u += `?id=${encodeURIComponent(deploymentId)}`
  }
  if (environmentId) u += `${u.includes('?') ? '&' : '?'}environmentId=${encodeURIComponent(environmentId)}`
  return u
}

export function seriesOf(results: MetricsResult[], m: Measurement): number[] {
  return results.find((r) => r.measurement === m)?.values.map((v) => v.value) ?? []
}

export function formatMetric(m: Measurement, v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return '—'
  if (m === 'CPU_USAGE') return `${v < 0.1 ? v.toFixed(3) : v.toFixed(2)} vCPU`
  const mb = v * 1024
  return mb < 1 ? `${(mb * 1024).toFixed(0)} KB` : mb < 1024 ? `${mb.toFixed(mb < 10 ? 1 : 0)} MB` : `${v.toFixed(2)} GB`
}

/** SVG path for a sparkline of `values` in a `w`×`h` box. */
export function sparkPath(values: number[], w: number, h: number): string {
  if (values.length < 2) return ''
  const max = Math.max(...values)
  const min = Math.min(0, ...values)
  const span = max - min || 1
  const step = w / (values.length - 1)
  return values
    .map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${(h - ((v - min) / span) * (h - 2) - 1).toFixed(1)}`)
    .join(' ')
}

/** Share of 4xx/5xx answers in a page of HTTP logs. */
export function errorRate(codes: number[]): { total: number; errors: number; pct: number } {
  const errors = codes.filter((c) => c >= 400).length
  return { total: codes.length, errors, pct: codes.length ? Math.round((errors / codes.length) * 1000) / 10 : 0 }
}

/** The prompt for an agent asked to fix a failed deployment. */
export function fixPrompt(o: {
  projectName: string
  serviceName: string
  environmentName: string
  deployment: Deployment
  buildLogs: LogLine[]
  deployLogs: LogLine[]
}): string {
  const tail = (lines: LogLine[], n: number) => lines.slice(-n).map((l) => l.message).join('\n')
  const d = o.deployment
  const parts = [
    `The Railway deployment of service "${o.serviceName}" (project "${o.projectName}", environment "${o.environmentName}") ${d.status === 'CRASHED' ? 'crashed' : 'failed'}.`,
    `Deployment ${d.id}${d.meta?.commitHash ? ` from commit ${shortSha(d.meta.commitHash)}` : ''}${d.meta?.commitMessage ? ` ("${String(d.meta.commitMessage).split('\n')[0]}")` : ''}.`,
    'Find the cause in this project, fix it, and tell me what you changed. Do not push or redeploy unless I ask.',
  ]
  if (o.buildLogs.length) parts.push('Build logs (last lines):\n```\n' + tail(o.buildLogs, 120) + '\n```')
  if (o.deployLogs.length) parts.push('Deploy logs (last lines):\n```\n' + tail(o.deployLogs, 120) + '\n```')
  return parts.join('\n\n')
}

// ---------- the overview list: order, hide, filter, sort ----------

export type ProjectSort = 'custom' | 'recent' | 'name' | 'status' | 'cost'
export type ProjectFilter = 'all' | 'failing' | 'building' | 'sleeping' | 'online'

export interface ListPrefs {
  /** Custom order (project ids); projects not in it come first, newest deploy first. */
  order: string[]
  hidden: string[]
  sort: ProjectSort
  /** Failed deployments the user dismissed (they stop counting as failing). */
  dismissed: string[]
}

export const DEFAULT_PREFS: ListPrefs = { order: [], hidden: [], sort: 'custom', dismissed: [] }

export function normalizePrefs(v: unknown): ListPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ListPrefs>
  const ids = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [])
  const sort = (['custom', 'recent', 'name', 'status', 'cost'] as const).includes(o.sort as ProjectSort) ? (o.sort as ProjectSort) : 'custom'
  // Keep the dismissed list short: the newest 200.
  return { order: ids(o.order), hidden: ids(o.hidden), sort, dismissed: ids(o.dismissed).slice(-200) }
}

/** What the overview knows about one project. */
export interface ProjectRowInfo {
  id: string
  name: string
  status: DeploymentStatus | null
  /** Newest deployment of the project's primary environment (ISO), or the project's update time. */
  lastDeployAt: string | null
  /** Estimated dollars this billing period, when known. */
  cost?: number
}

export function filterOf(status: DeploymentStatus | null): Exclude<ProjectFilter, 'all'> | null {
  if (isFailed(status)) return 'failing'
  if (isActive(status) || status === 'NEEDS_APPROVAL') return 'building'
  if (status === 'SLEEPING') return 'sleeping'
  if (status === 'SUCCESS') return 'online'
  return null
}

const STATUS_RANK = (s: DeploymentStatus | null) => (isFailed(s) ? 0 : isActive(s) ? 1 : s === 'SUCCESS' ? 2 : s === 'SLEEPING' ? 3 : 4)
const byRecent = (a: ProjectRowInfo, b: ProjectRowInfo) => (b.lastDeployAt ?? '').localeCompare(a.lastDeployAt ?? '')

export function sortProjects(rows: ProjectRowInfo[], prefs: ListPrefs): ProjectRowInfo[] {
  const list = [...rows]
  switch (prefs.sort) {
    case 'name':
      return list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    case 'recent':
      return list.sort(byRecent)
    case 'cost':
      return list.sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || a.name.localeCompare(b.name))
    case 'status':
      return list.sort((a, b) => STATUS_RANK(a.status) - STATUS_RANK(b.status) || byRecent(a, b))
    default: {
      const pos = new Map(prefs.order.map((id, i) => [id, i]))
      const fresh = list.filter((r) => !pos.has(r.id)).sort(byRecent)
      const known = list.filter((r) => pos.has(r.id)).sort((a, b) => pos.get(a.id)! - pos.get(b.id)!)
      return fresh.concat(known)
    }
  }
}

/** Visible rows for the overview: sorted, hidden ones out (unless shown), narrowed by filter. */
export function arrangeProjects(rows: ProjectRowInfo[], prefs: ListPrefs, o: { filter?: ProjectFilter; showHidden?: boolean } = {}): ProjectRowInfo[] {
  const hidden = new Set(prefs.hidden)
  return sortProjects(rows, prefs).filter((r) => (o.showHidden || !hidden.has(r.id)) && (!o.filter || o.filter === 'all' || filterOf(r.status) === o.filter))
}

/** Counts per filter over the non-hidden projects. */
export function filterCounts(rows: ProjectRowInfo[], prefs: ListPrefs): Record<ProjectFilter, number> {
  const hidden = new Set(prefs.hidden)
  const out: Record<ProjectFilter, number> = { all: 0, failing: 0, building: 0, sleeping: 0, online: 0 }
  for (const r of rows) {
    if (hidden.has(r.id)) continue
    out.all++
    const f = filterOf(r.status)
    if (f) out[f]++
  }
  return out
}

/** Move `id` within the current order of `ids` (as displayed) and return the full new order. */
export function moveInOrder(displayed: string[], from: number, to: number): string[] {
  const next = [...displayed]
  const [m] = next.splice(from, 1)
  next.splice(to, 0, m)
  return next
}

// ---------- cost ----------

/**
 * Railway's list prices per usage unit (railway.com/pricing): usage is metered per minute, so CPU is
 * vCPU-minutes, memory and volumes GB-minutes, egress GB.
 */
export const PRICES: Partial<Record<Measurement, number>> = {
  CPU_USAGE: 20 / 43200, // $20 per vCPU-month
  MEMORY_USAGE_GB: 10 / 43200, // $10 per GB-month
  DISK_USAGE_GB: 0.15 / 43200, // $0.15 per GB-month
  NETWORK_TX_GB: 0.05, // $0.05 per GB egress
}

/** Estimated dollars per project for the billing period, from Railway's usage estimate. */
export function projectCosts(estimates: { projectId: string; measurement: Measurement; estimatedValue: number }[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const e of estimates) {
    const price = PRICES[e.measurement]
    if (!price || !Number.isFinite(e.estimatedValue)) continue
    out[e.projectId] = (out[e.projectId] ?? 0) + e.estimatedValue * price
  }
  return out
}

export function formatUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  if (v > 0 && v < 0.01) return '<$0.01'
  return `$${v < 100 ? v.toFixed(2) : Math.round(v).toLocaleString()}`
}

// ---------- failures that still matter ----------

/**
 * A failed deployment counts as "failing" unless the user dismissed it, or it is older than
 * `staleDays` (0 = never stale) and nothing has been deployed since.
 */
export function failureMatters(d: { id: string; status: DeploymentStatus; createdAt: string } | null | undefined, o: { dismissed: string[]; staleDays: number; now?: number }): boolean {
  if (!d || !isFailed(d.status)) return false
  if (o.dismissed.includes(d.id)) return false
  if (o.staleDays > 0) {
    const t = Date.parse(d.createdAt)
    if (Number.isFinite(t) && (o.now ?? Date.now()) - t > o.staleDays * 86_400_000) return false
  }
  return true
}
