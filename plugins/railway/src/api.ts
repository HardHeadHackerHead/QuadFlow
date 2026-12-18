/** Railway GraphQL client over `ctx.http` (runs in Rust), token in the OS keychain. */
import type { PluginContext } from '@quadflow/plugin-api'
import { API_URL, M, Q } from './queries'
import type {
  AllDomains,
  Deployment,
  Edges,
  HttpLogLine,
  LogLine,
  Me,
  Workspace,
  Measurement,
  MetricsResult,
  Project,
  ProjectStatusAnswer,
  ProjectSummary,
} from './types'

export const TOKEN_SECRET = 'token'
const WORKSPACE_KEY = 'workspaceId'

export interface TokenInfo {
  kind: 'account' | 'workspace'
  me: Me | null
  workspace: Workspace | null
}

export type RailwayErrorCode = 'no_token' | 'unauthorized' | 'rate_limited' | 'http' | 'graphql'

export class RailwayError extends Error {
  constructor(
    message: string,
    readonly code: RailwayErrorCode,
  ) {
    super(message)
    this.name = 'RailwayError'
  }
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const nodes = <T,>(c: Edges<T> | null | undefined): T[] => (c?.edges ?? []).map((e) => e.node)

export interface ProjectListing {
  me: Me | null
  /** `null` key = projects outside any workspace (or a token without `me`). */
  groups: { workspace: { id: string; name: string } | null; projects: ProjectSummary[] }[]
}

/** What Railway's rate-limit headers said on the last answer. */
export interface RateInfo {
  limit: number
  remaining: number
  /** Epoch ms when the window resets (0 = unknown). */
  resetAt: number
  at: number
}

export interface CostAnswer {
  workspaceId: string | null
  /** Billed so far this billing period (dollars), for the workspace. */
  currentUsage: number | null
  period: { start: string; end: string } | null
  estimates: { projectId: string; measurement: Measurement; estimatedValue: number }[]
}

const COST_MEASUREMENTS: Measurement[] = ['CPU_USAGE', 'MEMORY_USAGE_GB', 'NETWORK_TX_GB', 'DISK_USAGE_GB']

export class RailwayApi {
  private token: string | null | undefined
  /** Called with every answer's rate-limit headers. */
  onRate: ((r: RateInfo) => void) | null = null
  /** No requests until then (after a 429). */
  private pausedUntil = 0

  constructor(private readonly ctx: PluginContext) {}

  async hasToken(): Promise<boolean> {
    return !!(await this.getToken())
  }

  private async getToken(): Promise<string | null> {
    if (this.token === undefined) {
      try {
        this.token = (await this.ctx.secrets.get(TOKEN_SECRET)) || null
      } catch (e) {
        this.ctx.log.warn('could not read the Railway token', e)
        this.token = null
      }
    }
    return this.token
  }

  async setToken(token: string | null): Promise<void> {
    const t = token?.trim() || null
    if (t) await this.ctx.secrets.set(TOKEN_SECRET, t)
    else await this.ctx.secrets.delete(TOKEN_SECRET)
    this.token = t
  }

  /** Workspace of a workspace token (those cannot read `me`, so they cannot find it themselves). */
  private workspaceId: string | null | undefined

  async getWorkspaceId(): Promise<string | null> {
    if (this.workspaceId === undefined) this.workspaceId = ((await this.ctx.storage.get<string>(WORKSPACE_KEY)) as string | undefined) || null
    return this.workspaceId
  }

  async setWorkspaceId(id: string | null): Promise<void> {
    const v = id?.trim() || null
    if (v) await this.ctx.storage.set(WORKSPACE_KEY, v)
    else await this.ctx.storage.delete(WORKSPACE_KEY)
    this.workspaceId = v
  }

  /**
   * Checks a token before saving it. Account tokens can read `me`; workspace tokens cannot (Railway
   * answers "Not Authorized"), so they are checked with the workspace they belong to.
   */
  async verify(token: string, workspaceId?: string | null): Promise<TokenInfo> {
    const t = token.trim()
    const ws = workspaceId?.trim() || null
    try {
      const { me } = await this.gql<{ me: Me }>(Q.me, {}, t)
      return { kind: 'account', me, workspace: null }
    } catch (e) {
      if (!(e instanceof RailwayError) || (e.code !== 'unauthorized' && e.code !== 'graphql')) throw e
    }
    if (ws) {
      try {
        const { workspace } = await this.gql<{ workspace: Workspace }>(Q.workspace, { workspaceId: ws }, t)
        await this.gql(Q.workspaceProjects, { workspaceId: ws }, t)
        return { kind: 'workspace', me: null, workspace }
      } catch (e) {
        if (!(e instanceof RailwayError) || (e.code !== 'unauthorized' && e.code !== 'graphql')) throw e
        throw new RailwayError(`Railway did not accept this token for workspace ${ws}. Check the token and the workspace ID.`, 'unauthorized')
      }
    }
    try {
      await this.gql(Q.projects, {}, t)
      return { kind: 'workspace', me: null, workspace: null }
    } catch (e) {
      if (!(e instanceof RailwayError) || (e.code !== 'unauthorized' && e.code !== 'graphql')) throw e
    }
    throw new RailwayError(
      'Railway says "Not Authorized". If you picked a workspace when creating the token, it is a workspace token: also paste the workspace ID, or create a new token with "No workspace" (an account token, sees everything).',
      'unauthorized',
    )
  }

  async gql<T>(query: string, variables: Record<string, unknown> = {}, tokenOverride?: string): Promise<T> {
    const token = tokenOverride ?? (await this.getToken())
    if (!token) throw new RailwayError('No Railway token yet. Add one in the Railway tile.', 'no_token')
    if (Date.now() < this.pausedUntil) {
      throw new RailwayError(`Railway rate limit reached. Waiting until ${new Date(this.pausedUntil).toLocaleTimeString()}.`, 'rate_limited')
    }
    const res = await this.ctx.http.fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': 'QuadFlow-Railway' },
      body: JSON.stringify({ query, variables }),
      timeoutMs: 30_000,
    })
    const text = res.text()
    this.noteRate(res.status, res.headers)
    if (res.status === 401 || res.status === 403) throw new RailwayError('Railway rejected the token. Check it in the Railway tile.', 'unauthorized')
    if (res.status === 429) throw new RailwayError('Railway rate limit reached. Try again in a minute.', 'rate_limited')
    let body: { data?: T; errors?: { message: string }[] }
    try {
      body = JSON.parse(text)
    } catch {
      throw new RailwayError(`Railway API answered HTTP ${res.status}`, 'http')
    }
    if (body.errors?.length) {
      const msg = body.errors.map((e) => e.message).join('; ')
      if (/not authorized|unauthorized/i.test(msg)) throw new RailwayError(`Railway: ${msg}`, 'unauthorized')
      throw new RailwayError(`Railway: ${msg}`, 'graphql')
    }
    if (res.status < 200 || res.status >= 300 || !body.data) throw new RailwayError(`Railway API answered HTTP ${res.status}`, 'http')
    return body.data
  }

  private noteRate(status: number, headers: Record<string, string>) {
    const h = (k: string) => {
      const key = Object.keys(headers).find((x) => x.toLowerCase() === k)
      return key ? Number(headers[key]) : NaN
    }
    const limit = h('x-ratelimit-limit')
    const remaining = h('x-ratelimit-remaining')
    const reset = h('x-ratelimit-reset')
    const retry = h('retry-after')
    // Reset is seconds from now or an epoch in seconds.
    const resetAt = Number.isFinite(reset) ? (reset > 1e9 ? reset * 1000 : Date.now() + reset * 1000) : 0
    if (status === 429) this.pausedUntil = Date.now() + (Number.isFinite(retry) ? retry * 1000 : resetAt ? resetAt - Date.now() : 60_000)
    if (Number.isFinite(limit) && Number.isFinite(remaining)) this.onRate?.({ limit, remaining, resetAt, at: Date.now() })
  }

  // ---------- reads ----------

  /**
   * Billing and per-project usage, each part on its own so one refusal (e.g. no billing access)
   * does not hide the rest. `errors` says what failed.
   */
  async costs(workspaceIds: string[], personal: boolean): Promise<{ answers: CostAnswer[]; errors: string[] }> {
    const answers: CostAnswer[] = []
    const errors: string[] = []
    const scopes: (string | null)[] = [...workspaceIds, ...(personal ? [null] : [])]
    for (const workspaceId of scopes) {
      const a: CostAnswer = { workspaceId, currentUsage: null, period: null, estimates: [] }
      if (workspaceId) {
        try {
          const d = await this.gql<{ workspace: { customer: { currentUsage: number; billingPeriod: { start: string; end: string } } | null } }>(Q.billing, { workspaceId })
          a.currentUsage = d.workspace.customer?.currentUsage ?? null
          a.period = d.workspace.customer?.billingPeriod ?? null
        } catch (e) {
          errors.push(`billing: ${errorText(e)}`)
        }
      }
      try {
        const d = await this.gql<{ estimatedUsage: CostAnswer['estimates'] }>(Q.estimates, { workspaceId, measurements: COST_MEASUREMENTS })
        a.estimates = d.estimatedUsage ?? []
      } catch (e) {
        errors.push(`estimate: ${errorText(e)}`)
      }
      if (!a.estimates.length) {
        // No estimate (new period, or refused): price what was used so far instead.
        try {
          const startDate = a.period?.start ?? new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()
          const d = await this.gql<{ usage: { measurement: Measurement; value: number; tags: { projectId: string | null } }[] }>(Q.usageSoFar, { workspaceId, startDate, measurements: COST_MEASUREMENTS })
          a.estimates = (d.usage ?? []).filter((u) => u.tags.projectId).map((u) => ({ projectId: u.tags.projectId!, measurement: u.measurement, estimatedValue: u.value }))
        } catch (e) {
          errors.push(`usage: ${errorText(e)}`)
        }
      }
      answers.push(a)
    }
    return { answers, errors }
  }

  async listProjects(): Promise<ProjectListing> {
    let me: Me | null = null
    try {
      me = (await this.gql<{ me: Me }>(Q.me)).me
    } catch (e) {
      // Workspace tokens answer "Not Authorized" to `me`.
      if (!(e instanceof RailwayError) || (e.code !== 'graphql' && e.code !== 'unauthorized')) throw e
    }
    const workspaces = [...(me?.workspaces ?? [])]
    if (!me) {
      const ws = await this.getWorkspaceId()
      if (ws) {
        const w = await this.gql<{ workspace: Workspace }>(Q.workspace, { workspaceId: ws }).then((d) => d.workspace).catch(() => ({ id: ws, name: 'Workspace' }))
        workspaces.push(w)
      }
    }
    const groups: ProjectListing['groups'] = []
    const seen = new Set<string>()
    for (const w of workspaces) {
      const d = await this.gql<{ projects: Edges<ProjectSummary> }>(Q.workspaceProjects, { workspaceId: w.id })
      const projects = nodes(d.projects)
      projects.forEach((p) => seen.add(p.id))
      groups.push({ workspace: w, projects })
    }
    try {
      const rest = nodes((await this.gql<{ projects: Edges<ProjectSummary> }>(Q.projects)).projects).filter((p) => !seen.has(p.id))
      if (rest.length) groups.push({ workspace: null, projects: rest })
    } catch (e) {
      if (!groups.length) throw e
    }
    return { me, groups }
  }

  async projectStatus(id: string): Promise<ProjectStatusAnswer> {
    return (await this.gql<{ project: ProjectStatusAnswer }>(Q.projectStatus, { id })).project
  }

  async project(id: string): Promise<Project> {
    return (await this.gql<{ project: Project }>(Q.project, { id })).project
  }

  async deployments(projectId: string, environmentId: string, serviceId: string, first = 20): Promise<Deployment[]> {
    return nodes((await this.gql<{ deployments: Edges<Deployment> }>(Q.deployments, { projectId, environmentId, serviceId, first })).deployments)
  }

  async deploymentLogs(deploymentId: string, o: { startDate?: string; limit?: number; filter?: string } = {}): Promise<LogLine[]> {
    return (await this.gql<{ deploymentLogs: LogLine[] }>(Q.deploymentLogs, { deploymentId, limit: o.limit ?? 500, startDate: o.startDate, filter: o.filter || undefined })).deploymentLogs
  }

  async buildLogs(deploymentId: string, o: { startDate?: string; limit?: number; filter?: string } = {}): Promise<LogLine[]> {
    return (await this.gql<{ buildLogs: LogLine[] }>(Q.buildLogs, { deploymentId, limit: o.limit ?? 1000, startDate: o.startDate, filter: o.filter || undefined })).buildLogs
  }

  async httpLogs(deploymentId: string, o: { afterDate?: string; limit?: number; filter?: string } = {}): Promise<HttpLogLine[]> {
    return (await this.gql<{ httpLogs: HttpLogLine[] }>(Q.httpLogs, { deploymentId, limit: o.limit ?? 200, afterDate: o.afterDate, filter: o.filter || undefined })).httpLogs
  }

  async variables(projectId: string, environmentId: string, serviceId: string): Promise<Record<string, string>> {
    return (await this.gql<{ variables: Record<string, string> }>(Q.variables, { projectId, environmentId, serviceId })).variables ?? {}
  }

  async domains(projectId: string, environmentId: string, serviceId: string): Promise<AllDomains> {
    return (await this.gql<{ domains: AllDomains }>(Q.domains, { projectId, environmentId, serviceId })).domains
  }

  async metrics(projectId: string, environmentId: string, serviceId: string, hours: number): Promise<MetricsResult[]> {
    const measurements: Measurement[] = ['CPU_USAGE', 'MEMORY_USAGE_GB', 'NETWORK_RX_GB', 'NETWORK_TX_GB']
    const startDate = new Date(Date.now() - hours * 3600_000).toISOString()
    const sampleRateSeconds = Math.max(60, Math.round((hours * 3600) / 120))
    return (await this.gql<{ metrics: MetricsResult[] }>(Q.metrics, { projectId, environmentId, serviceId, startDate, sampleRateSeconds, measurements })).metrics
  }

  // ---------- writes ----------

  redeploy = (id: string) => this.gql<{ deploymentRedeploy: { id: string } }>(M.redeploy, { id }).then((d) => d.deploymentRedeploy)
  restart = (id: string) => this.gql(M.restart, { id })
  rollback = (id: string) => this.gql(M.rollback, { id })
  remove = (id: string) => this.gql(M.remove, { id })
  cancel = (id: string) => this.gql(M.cancel, { id })
  stop = (id: string) => this.gql(M.stop, { id })
  runCron = (serviceInstanceId: string) => this.gql(M.runCron, { input: { serviceInstanceId } })
  deployLatest = (serviceId: string, environmentId: string) => this.gql(M.deployLatest, { serviceId, environmentId })

  upsertVariable(input: { projectId: string; environmentId: string; serviceId: string; name: string; value: string; skipDeploys?: boolean }) {
    return this.gql(M.variableUpsert, { input })
  }
  deleteVariable(input: { projectId: string; environmentId: string; serviceId: string; name: string }) {
    return this.gql(M.variableDelete, { input })
  }
  createServiceDomain(input: { serviceId: string; environmentId: string; targetPort?: number }) {
    return this.gql(M.serviceDomainCreate, { input })
  }
  createCustomDomain(input: { projectId: string; serviceId: string; environmentId: string; domain: string; targetPort?: number }) {
    return this.gql(M.customDomainCreate, { input })
  }
  deleteServiceDomain = (id: string) => this.gql(M.serviceDomainDelete, { id })
  deleteCustomDomain = (id: string) => this.gql(M.customDomainDelete, { id })
}

let shared: RailwayApi | null = null
/** One client per loaded module: tile, mini widget, commands and the monitor share the token cache. */
export function railway(ctx: PluginContext): RailwayApi {
  if (!shared) shared = new RailwayApi(ctx)
  return shared
}
