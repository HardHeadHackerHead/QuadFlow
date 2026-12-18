/**
 * What the Snitch tile, widget, settings page and commands do through the plugin API:
 * - `ctx.agentContext` (API 1.9) — the four group switches (this plugin's context modules), the
 *   skills they put in place and the pinned Snitch source;
 * - `ctx.agents.launch` — start a Snitch skill in an agent (`/<skill>`) in a split;
 * - `ctx.fs` (`fs:read:project`) — list and read the reports Snitch wrote;
 * - `ctx.http` (`network:api.github.com`) — ask GitHub for the newest Snitch commit;
 * - `ctx.settings` — the pin (`skillsRef`), moved only when the user chooses to update;
 * - `ctx.shell.exec` (`shell:exec:git`) — how many commits landed since a report was written;
 * - `ctx.data.issues` (`data:issues:read`) — open / done counts of `snitch`-labelled issues;
 * - `ctx.fs` (`fs:write:project`) — the `.gitignore` entries for the downloaded skills, when the
 *   user asks for them.
 */
import type { FsEntry, PluginAgentContextState, PluginContext, PluginSkillSourceStatus } from '@quadflow/plugin-api'
import { recordRun } from './runs'
import { SCAN_PATHS, type ProjectScan } from './suggest'
import {
  FINDINGS_DIR,
  GITIGNORE_COMMENT,
  REF_SETTING,
  SKILL_DIRS,
  SOURCE_ID,
  addGitignoreEntries,
  compareApiUrl,
  commitsUrl,
  dueForCheck,
  frontmatterDescription,
  gitignoreEntries,
  launchPrompt,
  parseCompare,
  parseCount,
  removeGitignoreEntries,
  skillLabel,
  type Changelog,
  isFindingsFile,
  isRootReport,
  parseCommit,
  reportKind,
  pairReports,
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

export interface LaunchOptions {
  projectRoot?: string
  /** A path or area to focus on, appended to the prompt (`/<skill> <focus>`). */
  focus?: string | null
  /** Agent provider id; default: the user's default provider. */
  providerId?: string | null
}

/** Start `skill` in an agent next to the active tile and track it as a run of this project. */
export async function launchSkill(ctx: PluginContext, skill: string, o: LaunchOptions = {}): Promise<void> {
  const label = skillLabel(skill)
  const prompt = launchPrompt(skill, o.focus)
  const h = await ctx.agents.launch({ providerId: o.providerId || 'default', prompt, placement: 'split-active', title: `Snitch: ${label}`, projectRoot: o.projectRoot })
  const root = o.projectRoot ?? ctx.project.current()?.root
  if (root) await recordRun(ctx, root, { terminalId: h.id, skill, label, focus: o.focus?.trim() || null, startedAt: Date.now() })
}

/** Run `skill`, telling the user when it cannot start. */
export function launch(ctx: PluginContext, skill: string, o: LaunchOptions = {}): void {
  launchSkill(ctx, skill, o).catch((e) => {
    ctx.log.warn(`launch /${skill}:`, e)
    ctx.notifications.toast({ title: 'Could not start the agent', subtitle: `/${skill}`, body: errorText(e), kind: 'error' })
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
  return sortReports(pairReports(out))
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

// ---- changelog of an update ----

const CHANGELOG_KEY = 'changelog'

/** His commits between the pin and `to`, and the skill folders they changed (cached per pair). */
export async function fetchChangelog(ctx: PluginContext, src: PluginSkillSourceStatus, to: string): Promise<Changelog> {
  const cached = (await ctx.storage.get<Changelog>(CHANGELOG_KEY, 'global').catch(() => undefined)) as Changelog | undefined
  if (cached && cached.from === src.ref && cached.to === to) return cached
  const res = await ctx.http.fetch(compareApiUrl(src.repo, src.ref, to), { headers: { Accept: 'application/vnd.github+json' }, timeoutMs: 15_000 })
  if (res.status !== 200) throw new Error(`GitHub answered HTTP ${res.status}`)
  const log = parseCompare(res.json(), src.ref, to)
  if (!log) throw new Error('GitHub sent an unexpected answer')
  await ctx.storage.set(CHANGELOG_KEY, log as never, 'global').catch(() => {})
  return log
}

// ---- report staleness ----

/** Commits on HEAD since `since` (ms); `null` when the project is not a git repository or git fails. */
export async function commitsSince(ctx: PluginContext, since: number, projectRoot: string): Promise<number | null> {
  try {
    const r = await ctx.shell.exec({
      program: 'git',
      args: ['rev-list', '--count', `--since=${new Date(since).toISOString()}`, 'HEAD'],
      cwd: projectRoot,
      timeoutMs: 10_000,
    })
    return r.code === 0 ? parseCount(r.stdout) : null
  } catch {
    return null
  }
}

// ---- issues ----

export interface IssueCounts {
  open: number
  done: number
}

/** Open / done issues labelled `snitch`; `null` when the Issues data is not available. */
export async function snitchIssueCounts(ctx: PluginContext, projectRoot: string): Promise<IssueCounts | null> {
  try {
    const { items } = await ctx.data.issues.list({ labels: ['snitch'], includeDone: true, limit: 2000 }, { projectRoot })
    const done = items.filter((i) => i.status === 'done').length
    return { open: items.length - done, done }
  } catch {
    return null
  }
}

// ---- skill descriptions ----

/** The `description` of an installed copy of `skill` (Snitch's own words), else `null`. */
export async function installedDescription(ctx: PluginContext, skill: string): Promise<string | null> {
  for (const d of SKILL_DIRS) {
    try {
      const md = await ctx.fs.readText(`${d}/${skill}/SKILL.md`, 'project')
      const desc = frontmatterDescription(md)
      if (desc) return desc
    } catch {
      /* not installed there */
    }
  }
  return null
}

// ---- opening a file at a line ----

/** Open `path` (project-relative) in the Editor plugin; without it, show it in the file manager. */
export async function openInEditor(ctx: PluginContext, path: string, line?: number | null): Promise<void> {
  try {
    await ctx.commands.execute('editor/open', { path, line: line ?? null })
  } catch (e) {
    ctx.log.info('editor/open unavailable, revealing instead:', e)
    await ctx.shell.revealInFileManager(path, 'project').catch((err) => {
      ctx.notifications.toast({ title: `Could not open ${path}`, body: errorText(err), kind: 'error' })
    })
  }
}

// ---- project suggestions ----

const SUGGEST_KEY = 'suggestionsDismissed'

export async function suggestionsDismissed(ctx: PluginContext): Promise<boolean> {
  return !!(await ctx.storage.get<boolean>(SUGGEST_KEY, 'project').catch(() => false))
}

export async function dismissSuggestions(ctx: PluginContext): Promise<void> {
  await ctx.storage.set(SUGGEST_KEY, true, 'project').catch(() => {})
}

async function readOpt(ctx: PluginContext, path: string): Promise<string | null> {
  try {
    return await ctx.fs.readText(path, 'project')
  } catch {
    return null
  }
}

/** A shallow look at the project: the root listing, a few known paths and small config files. */
export async function scanProject(ctx: PluginContext): Promise<ProjectScan> {
  const entries = await ctx.fs.list('', 'project').catch(() => [] as FsEntry[])
  const root = entries.map((e) => (e.kind === 'dir' ? `${e.name}/` : e.name))
  const exists: string[] = []
  for (const p of SCAN_PATHS) if (await ctx.fs.stat(p, 'project').catch(() => null)) exists.push(p)
  const terraform: string[] = []
  for (const e of entries.filter((x) => x.kind === 'file' && /\.tf$/i.test(x.name) && x.size < 256 * 1024).slice(0, 10)) {
    const t = await readOpt(ctx, e.name)
    if (t) terraform.push(t)
  }
  return {
    root,
    exists,
    packageJson: root.includes('package.json') ? await readOpt(ctx, 'package.json') : null,
    appJson: root.includes('app.json') ? await readOpt(ctx, 'app.json') : null,
    terraform,
  }
}

// ---- .gitignore of the downloaded skills ----

export type GitignoreChoice = 'ignore' | 'commit'
const GITIGNORE_KEY = 'gitignoreChoice'

export async function gitignoreChoice(ctx: PluginContext): Promise<GitignoreChoice | null> {
  const v = await ctx.storage.get<string>(GITIGNORE_KEY, 'project').catch(() => undefined)
  return v === 'ignore' || v === 'commit' ? v : null
}

export async function isGitRepo(ctx: PluginContext): Promise<boolean> {
  return !!(await ctx.fs.stat('.git', 'project').catch(() => null))
}

/** Remember the answer and bring `.gitignore` in line with it. */
export async function applyGitignoreChoice(ctx: PluginContext, choice: GitignoreChoice): Promise<void> {
  await ctx.storage.set(GITIGNORE_KEY, choice, 'project')
  const current = (await readOpt(ctx, '.gitignore')) ?? ''
  let next: string | null
  if (choice === 'ignore') {
    const dirs: string[] = []
    for (const d of SKILL_DIRS) if (await ctx.fs.stat(d, 'project').catch(() => null)) dirs.push(d)
    next = addGitignoreEntries(current, gitignoreEntries(dirs))
  } else {
    next = removeGitignoreEntries(current)
  }
  if (next !== null) await ctx.fs.writeText('.gitignore', next, 'project')
}

/** The question asked the first time a group is turned on in a git project. */
export async function askGitignore(ctx: PluginContext): Promise<void> {
  if ((await gitignoreChoice(ctx)) || !(await isGitRepo(ctx))) return
  const ignore = await ctx.ui.confirm({
    title: 'Keep the Snitch skills out of git?',
    message:
      'QuadFlow writes the Snitch skills into this project\'s agent skills folder (e.g. .claude/skills/snitch-*). ' +
      'Add them to .gitignore, so each person turns them on in QuadFlow? Or keep them out of .gitignore to commit them for teammates. ' +
      `You can change this in Settings → Snitch. (${GITIGNORE_COMMENT.replace(/^# /, '')})`,
    confirmLabel: 'Add to .gitignore',
  })
  await applyGitignoreChoice(ctx, ignore ? 'ignore' : 'commit').catch((e) => {
    ctx.notifications.toast({ title: 'Could not update .gitignore', body: errorText(e), kind: 'error' })
  })
}
