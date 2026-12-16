/**
 * What the Snitch tile, widget, settings page and commands do through the plugin API:
 * - `ctx.agentContext` (API 1.9) — the four group switches (this plugin's context modules), the
 *   skills they put in place and the pinned Snitch source;
 * - `ctx.agents.launch` — start a Snitch skill in an agent (`/<skill>`) in a split;
 * - `ctx.fs` (`fs:read:project`) — list and read the reports Snitch wrote;
 * - `ctx.http` (`network:api.github.com`) — ask GitHub for the newest Snitch commit;
 * - `ctx.settings` — the pin (`skillsRef`), moved only when the user chooses to update.
 */
import type { FsEntry, PluginAgentContextState, PluginContext, PluginSkillSourceStatus } from '@quadflow/plugin-api'
import {
  FINDINGS_DIR,
  LAUNCHES,
  REF_SETTING,
  SOURCE_ID,
  commitsUrl,
  dueForCheck,
  isFindingsFile,
  isRootReport,
  parseCommit,
  reportKind,
  sortReports,
  type ReportFile,
  type UpdateCheck,
} from './model'

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
}

export function snitchSource(state: PluginAgentContextState | null): PluginSkillSourceStatus | null {
  return state?.sources.find((s) => s.id === SOURCE_ID) ?? null
}

/** Start `skill` in an agent (the default provider) next to the active tile. */
export async function launchSkill(ctx: PluginContext, skill: string, projectRoot?: string): Promise<void> {
  const label = LAUNCHES.find((l) => l.skill === skill)?.label ?? skill
  await ctx.agents.launch({ providerId: 'default', prompt: `/${skill}`, placement: 'split-active', title: `Snitch: ${label}`, projectRoot })
}

/** Run `skill`, telling the user when it cannot start. */
export function launch(ctx: PluginContext, skill: string, projectRoot?: string): void {
  launchSkill(ctx, skill, projectRoot).catch((e) => {
    ctx.log.warn(`launch /${skill}:`, e)
    ctx.notifications.toast({ title: 'Could not start the agent', body: errorText(e), kind: 'error' })
  })
}

// ---- reports ----

const MAX_DEPTH = 4
const MAX_FILES = 300

async function walk(ctx: PluginContext, dir: string, depth: number, out: ReportFile[]): Promise<void> {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return
  let entries: FsEntry[]
  try {
    entries = await ctx.fs.list(dir, 'project')
  } catch {
    return
  }
  for (const e of entries) {
    const path = `${dir}/${e.name}`
    if (e.kind === 'dir') await walk(ctx, path, depth + 1, out)
    else if (isFindingsFile(path.slice(FINDINGS_DIR.length + 1))) out.push({ path, kind: reportKind(path), size: e.size, modifiedAt: e.modifiedAt })
    if (out.length >= MAX_FILES) return
  }
}

/** The Snitch reports in the project: the known names at the root and `snitchfindings/**`. */
export async function listReports(ctx: PluginContext): Promise<ReportFile[]> {
  const root = await ctx.fs.list('', 'project')
  const out: ReportFile[] = root
    .filter((e) => e.kind === 'file' && isRootReport(e.name))
    .map((e) => ({ path: e.name, kind: reportKind(e.name), size: e.size, modifiedAt: e.modifiedAt }))
  if (root.some((e) => e.kind === 'dir' && e.name === FINDINGS_DIR)) await walk(ctx, FINDINGS_DIR, 1, out)
  return sortReports(out)
}

// ---- updates ----

const CHECK_KEY = 'updateCheck'

export async function lastCheck(ctx: PluginContext): Promise<UpdateCheck | null> {
  return ((await ctx.storage.get<UpdateCheck>(CHECK_KEY, 'global').catch(() => undefined)) ?? null) as UpdateCheck | null
}

/** Ask GitHub for the newest commit of the source's branch (at most daily unless `force`). */
export async function checkForUpdate(ctx: PluginContext, src: PluginSkillSourceStatus, force = false): Promise<UpdateCheck | null> {
  const last = await lastCheck(ctx)
  if (!force && !dueForCheck(last, src.ref, Date.now())) return last
  const check: UpdateCheck = { checkedAt: Date.now(), ref: src.ref, latest: null }
  try {
    const res = await ctx.http.fetch(commitsUrl(src.repo), { headers: { Accept: 'application/vnd.github+json' }, timeoutMs: 15_000 })
    if (res.status !== 200) throw new Error(`GitHub answered HTTP ${res.status}`)
    check.latest = parseCommit(res.json())
    if (!check.latest) throw new Error('GitHub sent an unexpected answer')
  } catch (e) {
    check.error = errorText(e)
  }
  await ctx.storage.set(CHECK_KEY, check as never, 'global').catch(() => {})
  return check
}

/** Move the pin to `sha` and re-sync this project's (and the user-wide) Snitch skills. */
export async function applyUpdate(ctx: PluginContext, sha: string): Promise<PluginAgentContextState> {
  await ctx.settings.set(REF_SETTING, sha)
  return ctx.agentContext.syncSkills()
}
