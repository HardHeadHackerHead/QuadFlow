/**
 * Shared state of the tile, the mini widget, commands and the background monitor: the project
 * list, each project's service statuses, and the current QuadFlow project's Railway link.
 */
import { create } from 'zustand'
import type { PluginContext } from '@quadflow/plugin-api'
import { errorText, railway, RailwayError, type ProjectListing, type RateInfo } from './api'
import { dashboardUrl, DEFAULT_PREFS, failureMatters, isFailed, matchProject, normalizePrefs, projectCosts, rollupStatus, type ListPrefs, type ProjectRowInfo } from './model'
import type { DeploymentStatus, ProjectLink, ProjectSummary } from './types'

export interface ServiceStatus {
  serviceId: string
  serviceName: string
  environmentId: string
  environmentName: string
  deployment: { id: string; status: DeploymentStatus; createdAt: string } | null
}

export interface ProjectStatus {
  rollup: DeploymentStatus | null
  primaryEnvironmentId: string | null
  services: ServiceStatus[]
  at: number
}

export type TokenState = 'unknown' | 'missing' | 'ok' | 'invalid'

interface State {
  tokenState: TokenState
  listing: ProjectListing | null
  listingError: string | null
  loadingListing: boolean
  statuses: Record<string, ProjectStatus>
  /** Root of the QuadFlow project the link belongs to. */
  linkRoot: string | null
  link: ProjectLink | null
  /** Suggested Railway project for the current QuadFlow project (by folder name), when unlinked. */
  suggestion: ProjectSummary | null
  /** Overview order, hidden projects and sort (saved for the user, not per project). */
  prefs: ListPrefs
  prefsLoaded: boolean
  /** Failures older than this many days stop counting as failing (0 = never). */
  staleDays: number
  /** Railway's rate-limit budget from the last answer. */
  rate: RateInfo | null
  costs: CostState | null
  /** Deploys started from QuadFlow, watched until they finish. */
  pending: PendingDeploy[]
}

export interface CostState {
  at: number
  byProject: Record<string, number>
  /** Billed so far this period, per workspace (dollars). */
  billed: { workspaceId: string; name: string; currentUsage: number; periodEnd: string | null }[]
  /** What Railway refused, when something was (shown on hover). */
  error: string | null
}

export interface PendingDeploy {
  projectId: string
  environmentId: string
  serviceId: string
  serviceName: string
  since: number
}

export const useRailway = create<State>(() => ({
  tokenState: 'unknown',
  listing: null,
  listingError: null,
  loadingListing: false,
  statuses: {},
  linkRoot: null,
  link: null,
  suggestion: null,
  prefs: DEFAULT_PREFS,
  prefsLoaded: false,
  staleDays: 7,
  rate: null,
  costs: null,
  pending: [],
}))

/** Route the API client's rate-limit headers into the store (once per client). */
export function hookRate(ctx: PluginContext) {
  const api = railway(ctx)
  if (!api.onRate) api.onRate = (rate) => set({ rate })
}

/**
 * Stretch a polling interval when the hourly API budget runs low: ×3 under 20 % left, ×10 under 5 %.
 */
export function paced(ms: number, rate: RateInfo | null = get().rate): number {
  if (!rate || !rate.limit) return ms
  const left = rate.remaining / rate.limit
  return left < 0.05 ? ms * 10 : left < 0.2 ? ms * 3 : ms
}

const set = useRailway.setState
const get = useRailway.getState

export function allProjects(listing: ProjectListing | null = get().listing): ProjectSummary[] {
  return listing?.groups.flatMap((g) => g.projects) ?? []
}

function noteAuthError(e: unknown) {
  if (e instanceof RailwayError && (e.code === 'unauthorized' || e.code === 'no_token')) {
    set({ tokenState: e.code === 'no_token' ? 'missing' : 'invalid' })
  }
}

export async function checkToken(ctx: PluginContext): Promise<TokenState> {
  const has = await railway(ctx).hasToken()
  const state: TokenState = has ? (get().tokenState === 'invalid' ? 'invalid' : 'ok') : 'missing'
  set({ tokenState: state })
  return state
}

export async function saveToken(ctx: PluginContext, token: string | null, workspaceId?: string | null): Promise<void> {
  const api = railway(ctx)
  // Throws with Railway's reason when the token is wrong.
  const info = token ? await api.verify(token, workspaceId) : null
  await api.setToken(token)
  await api.setWorkspaceId(info?.kind === 'workspace' ? (info.workspace?.id ?? workspaceId ?? null) : null)
  set({ tokenState: token ? 'ok' : 'missing', listing: null, statuses: {}, listingError: null })
  if (token) void refreshListing(ctx)
}

let listingInFlight: Promise<void> | null = null
export function refreshListing(ctx: PluginContext): Promise<void> {
  if (listingInFlight) return listingInFlight
  listingInFlight = (async () => {
    set({ loadingListing: true, listingError: null })
    try {
      const listing = await railway(ctx).listProjects()
      set({ listing, tokenState: 'ok' })
      updateSuggestion()
    } catch (e) {
      noteAuthError(e)
      set({ listingError: errorText(e) })
    } finally {
      set({ loadingListing: false })
      listingInFlight = null
    }
  })()
  return listingInFlight
}

const statusInFlight = new Map<string, Promise<ProjectStatus | null>>()
export function refreshStatus(ctx: PluginContext, projectId: string): Promise<ProjectStatus | null> {
  const running = statusInFlight.get(projectId)
  if (running) return running
  const p = (async () => {
    try {
      const a = await railway(ctx).projectStatus(projectId)
      const services: ServiceStatus[] = []
      for (const { node: env } of a.environments.edges) {
        if (env.isEphemeral) continue
        for (const { node: si } of env.serviceInstances.edges) {
          services.push({ serviceId: si.serviceId, serviceName: si.serviceName, environmentId: env.id, environmentName: env.name, deployment: si.latestDeployment })
        }
      }
      const primary = a.primaryEnvironmentId ?? a.environments.edges[0]?.node.id ?? null
      const st: ProjectStatus = {
        rollup: rollupStatus(services.filter((s) => s.environmentId === primary).map((s) => s.deployment?.status)),
        primaryEnvironmentId: primary,
        services,
        at: Date.now(),
      }
      set({ statuses: { ...get().statuses, [projectId]: st } })
      return st
    } catch (e) {
      noteAuthError(e)
      return null
    } finally {
      statusInFlight.delete(projectId)
    }
  })()
  statusInFlight.set(projectId, p)
  return p
}

/** Statuses of many projects, four requests at a time. */
export async function refreshStatuses(ctx: PluginContext, ids: string[]): Promise<void> {
  const queue = [...ids]
  const worker = async () => {
    while (queue.length) await refreshStatus(ctx, queue.shift()!)
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker))
}

// ---------- link to the current QuadFlow project ----------

const LINK_KEY = 'link'

function folderName(root: string): string {
  return root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
}

function updateSuggestion() {
  const { link, linkRoot, listing } = get()
  if (link || !linkRoot || !listing) {
    set({ suggestion: null })
    return
  }
  set({ suggestion: matchProject(folderName(linkRoot), allProjects(listing)) })
}

export async function loadLink(ctx: PluginContext): Promise<void> {
  const root = ctx.project.current()?.root ?? null
  if (!root) {
    set({ link: null, linkRoot: null, suggestion: null })
    return
  }
  let link: ProjectLink | null = null
  try {
    link = ((await ctx.storage.get<ProjectLink>(LINK_KEY, 'project')) as ProjectLink | undefined) ?? null
  } catch (e) {
    ctx.log.warn('could not read the Railway link', e)
  }
  set({ link, linkRoot: root })
  updateSuggestion()
}

export async function setLink(ctx: PluginContext, link: ProjectLink | null): Promise<void> {
  if (link) await ctx.storage.set(LINK_KEY, link as unknown as never, 'project')
  else await ctx.storage.delete(LINK_KEY, 'project')
  set({ link })
  updateSuggestion()
  if (link) void refreshStatus(ctx, link.projectId)
}

export function linkedDashboardUrl(): string | null {
  const l = get().link
  return l ? dashboardUrl(l.projectId, l.serviceId, l.environmentId) : null
}

/** Does this failed deployment still count (not dismissed, not stale)? */
export function stillFailing(d: ServiceStatus['deployment']): boolean {
  const { prefs, staleDays } = get()
  return failureMatters(d, { dismissed: prefs.dismissed, staleDays })
}

/** Failed or crashed services that still count, in the linked/primary environment. */
export function failedServices(st: ProjectStatus | undefined, environmentId?: string | null): ServiceStatus[] {
  if (!st) return []
  const env = environmentId ?? st.primaryEnvironmentId
  return st.services.filter((s) => s.environmentId === env && stillFailing(s.deployment))
}

/** Failed services the user no longer counts (dismissed or old). */
export function quietFailures(st: ProjectStatus | undefined): ServiceStatus[] {
  if (!st) return []
  return st.services.filter((s) => s.environmentId === st.primaryEnvironmentId && isFailed(s.deployment?.status) && !stillFailing(s.deployment))
}

export async function dismissFailure(ctx: PluginContext, deploymentId: string): Promise<void> {
  const { prefs } = get()
  if (prefs.dismissed.includes(deploymentId)) return
  await updatePrefs(ctx, { dismissed: [...prefs.dismissed, deploymentId].slice(-200) })
}

// ---------- costs ----------

const COST_TTL = 30 * 60_000
let costsInFlight: Promise<void> | null = null

/** Billing and estimates: one request per workspace, at most every 30 minutes. */
export function refreshCosts(ctx: PluginContext, force = false): Promise<void> {
  const { costs, listing } = get()
  if (!listing || (!force && costs && Date.now() - costs.at < COST_TTL)) return Promise.resolve()
  if (costsInFlight) return costsInFlight
  costsInFlight = (async () => {
    try {
      const named = listing.groups.filter((g) => g.workspace)
      const { answers, errors } = await railway(ctx).costs(
        named.map((g) => g.workspace!.id),
        listing.groups.some((g) => !g.workspace),
      )
      if (errors.length) ctx.log.warn('Railway usage:', errors.join('; '))
      set({
        costs: {
          at: Date.now(),
          byProject: projectCosts(answers.flatMap((a) => a.estimates)),
          billed: answers
            .filter((a) => a.workspaceId && a.currentUsage !== null)
            .map((a) => ({
              workspaceId: a.workspaceId!,
              name: named.find((g) => g.workspace!.id === a.workspaceId)?.workspace?.name ?? 'Workspace',
              currentUsage: a.currentUsage!,
              periodEnd: a.period?.end ?? null,
            })),
          error: errors.length ? errors.join(' · ') : null,
        },
      })
    } catch (e) {
      ctx.log.warn('could not read Railway usage', e)
      // Do not retry on every render: wait a while.
      set({ costs: { at: Date.now(), byProject: get().costs?.byProject ?? {}, billed: get().costs?.billed ?? [], error: errorText(e) } })
    } finally {
      costsInFlight = null
    }
  })()
  return costsInFlight
}

// ---------- deploys started here ----------

export function watchDeploy(d: Omit<PendingDeploy, 'since'>) {
  const rest = get().pending.filter((p) => !(p.serviceId === d.serviceId && p.environmentId === d.environmentId))
  set({ pending: [...rest, { ...d, since: Date.now() }] })
}

// ---------- overview preferences ----------

const PREFS_KEY = 'listPrefs'

export async function loadPrefs(ctx: PluginContext): Promise<void> {
  if (get().prefsLoaded) return
  try {
    set({ prefs: normalizePrefs(await ctx.storage.get(PREFS_KEY)), prefsLoaded: true })
  } catch (e) {
    ctx.log.warn('could not read the Railway list settings', e)
    set({ prefsLoaded: true })
  }
}

export async function updatePrefs(ctx: PluginContext, patch: Partial<ListPrefs>): Promise<void> {
  const prefs = { ...get().prefs, ...patch }
  set({ prefs })
  await ctx.storage.set(PREFS_KEY, prefs as unknown as never)
}

/** Overview facts per project: status and newest deployment in its primary environment. */
export function projectRows(listing: ProjectListing | null, statuses: Record<string, ProjectStatus>, costs: CostState | null = null): ProjectRowInfo[] {
  return allProjects(listing).map((p) => {
    const st = statuses[p.id]
    let last: string | null = null
    for (const s of st?.services ?? []) {
      if (s.environmentId !== st!.primaryEnvironmentId) continue
      const at = s.deployment?.createdAt
      if (at && (!last || at > last)) last = at
    }
    // Dismissed and old failures do not colour the project.
    const status = st
      ? quietFailures(st).length
        ? rollupStatus(st.services.filter((s) => s.environmentId === st.primaryEnvironmentId && !(isFailed(s.deployment?.status) && !stillFailing(s.deployment))).map((s) => s.deployment?.status)) ?? null
        : st.rollup
      : null
    return { id: p.id, name: p.name, status, lastDeployAt: last ?? (st ? null : p.updatedAt), cost: costs?.byProject[p.id] }
  })
}
