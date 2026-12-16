/**
 * Pure logic of the Snitch plugin (tested with node --test): the skill groups and their skills,
 * the launch buttons, which project files are Snitch reports (and which skill wrote them), the
 * update check and its changelog, and the `.gitignore` entries for the downloaded skills.
 *
 * Nothing here reads Snitch's report format: reports are listed by file name and shown as
 * Markdown, whatever they contain.
 */
import type { PluginAgentContextState } from '@quadflow/plugin-api'

export const SNITCH_URL = 'https://snitchplugin.com'
export const SNITCH_LICENSE_URL = 'https://github.com/naieum/snitchmarketplace/blob/main/LICENSE'
/** The branch of the Snitch repository the update check follows. */
export const SOURCE_BRANCH = 'main'
/** The skill source in the manifest (`agentSkillSources[].id`) and its setting. */
export const SOURCE_ID = 'snitch'
export const REF_SETTING = 'skillsRef'
/** Our own skill (bundled). */
export const TO_ISSUES_SKILL = 'snitch-to-issues'
export const ROUTER_SKILL = 'snitch-router'
/** At most one update check a day. */
export const UPDATE_CHECK_MS = 24 * 60 * 60 * 1000

export interface Group {
  /** Context module id. */
  module: string
  title: string
  blurb: string
}

export const GROUPS: Group[] = [
  { module: 'snitch.audits', title: 'Audits', blurb: 'Security, UX, accessibility, SEO, ads, app stores, voice agents, AI-ready repos' },
  { module: 'snitch.writing', title: 'Writing & strategy', blurb: 'Blueprint, marketing strategy, docs, landing-page copy, research' },
  { module: 'snitch.film', title: 'Film', blurb: 'Animation, screenplay, direction, camera, design, storyboard, edit, sound' },
  { module: 'snitch.cloud', title: 'Cloud hardening', blurb: 'AWS, Azure, Cloudflare, DigitalOcean, Fly.io, Railway, Vercel' },
]

export const VERIFY_SKILL = 'snitch-verify-fixes'
/** Our own skills (bundled with this plugin, not Snitch's). */
export const OWN_SKILLS = [TO_ISSUES_SKILL, VERIFY_SKILL]
export const CLOUD_MODULE = 'snitch.cloud'

/**
 * Snitch's skills as this plugin shows them: the group, a launch label and a one-line description
 * in our own words (shown when the installed copy's `SKILL.md` cannot be read). `folder`: the
 * skill's folder in Snitch's repository when it is not the id (manifest `path`).
 */
export interface SkillInfo {
  id: string
  /** Context module of its group; `null` for the router (comes with any group). */
  module: string | null
  label: string
  description: string
  folder?: string
  /** Shown in the toolbar widget too. */
  quick?: boolean
}

export const SKILLS: SkillInfo[] = [
  { id: ROUTER_SKILL, module: null, label: 'Ask the router', description: 'Asks what you want to do and picks the Snitch skill for it', quick: true },
  { id: 'snitch-security', module: 'snitch.audits', folder: 'snitch', label: 'Security scan', description: 'Secrets, auth, injection and other OWASP/CWE issues, with file and line evidence; SARIF export', quick: true },
  { id: 'snitch-ux', module: 'snitch.audits', label: 'UX review', description: 'Flows, states and interface copy' },
  { id: 'snitch-ada', module: 'snitch.audits', label: 'Accessibility audit', description: 'WCAG 2.2 AA accessibility and internationalisation' },
  { id: 'snitch-marketing', module: 'snitch.audits', label: 'SEO audit', description: 'Search and AI-search visibility of the site' },
  { id: 'snitch-adsready', module: 'snitch.audits', label: 'Ads readiness', description: 'Tracking and landing pages before paid ads' },
  { id: 'snitch-storeready', module: 'snitch.audits', label: 'App store check', description: 'What App Store and Google Play review will look at' },
  { id: 'snitch-voice', module: 'snitch.audits', label: 'Voice agent audit', description: 'Call paths of a voice agent' },
  { id: 'snitch-devready', module: 'snitch.audits', label: 'AI-ready repo', description: 'Whether the repository is set up for coding agents' },
  { id: 'snitch-blueprint', module: 'snitch.writing', label: 'Blueprint', description: 'Audience, pages, price and build order; writes BLUEPRINT.md' },
  { id: 'snitch-cmo', module: 'snitch.writing', label: 'Marketing strategy', description: 'A marketing plan from the product itself, with drafts to publish' },
  { id: 'snitch-docwriter', module: 'snitch.writing', label: 'Rewrite docs', description: 'Technical docs in plain English, same meaning' },
  { id: 'snitch-focusedcopy', module: 'snitch.writing', label: 'Landing-page copy', description: 'Orders landing-page copy like a sales call and checks each claim' },
  { id: 'snitch-research', module: 'snitch.writing', label: 'Research', description: 'Looks into the questions that matter, counterevidence included' },
  { id: 'snitch-animation', module: 'snitch.film', label: 'Animated short', description: 'Plans a 2 to 5 minute animated story' },
  { id: 'snitch-screenwriter', module: 'snitch.film', label: 'Screenplay', description: 'Treatment, scenes and pages' },
  { id: 'snitch-director', module: 'snitch.film', label: 'Direction', description: 'Performance, staging and coverage' },
  { id: 'snitch-cinematography', module: 'snitch.film', label: 'Cinematography', description: 'Framing, lenses and light' },
  { id: 'snitch-productiondesign', module: 'snitch.film', label: 'Production design', description: 'Locations, sets and props' },
  { id: 'snitch-storyboard', module: 'snitch.film', label: 'Storyboard', description: 'Panels and an animatic plan' },
  { id: 'snitch-editor', module: 'snitch.film', label: 'Edit plan', description: 'Cut plan and footage review' },
  { id: 'snitch-sound', module: 'snitch.film', label: 'Sound plan', description: 'Sound and music cue sheets' },
  { id: 'snitch-aws', module: CLOUD_MODULE, label: 'AWS', description: 'Audits and hardens an AWS account' },
  { id: 'snitch-azure', module: CLOUD_MODULE, label: 'Azure', description: 'Audits and hardens an Azure subscription' },
  { id: 'snitch-cloudflare', module: CLOUD_MODULE, label: 'Cloudflare', description: 'Audits and hardens a Cloudflare account' },
  { id: 'snitch-digitalocean', module: CLOUD_MODULE, label: 'DigitalOcean', description: 'Audits and hardens a DigitalOcean team' },
  { id: 'snitch-flyio', module: CLOUD_MODULE, label: 'Fly.io', description: 'Audits and hardens Fly.io apps and organisation' },
  { id: 'snitch-railway', module: CLOUD_MODULE, label: 'Railway', description: 'Audits and hardens Railway projects' },
  { id: 'snitch-vercel', module: CLOUD_MODULE, label: 'Vercel', description: 'Audits and hardens Vercel projects and team' },
]

export function skillInfo(id: string): SkillInfo | undefined {
  return SKILLS.find((s) => s.id === id)
}

export function skillLabel(id: string): string {
  if (id === TO_ISSUES_SKILL) return 'Send findings to Issues'
  if (id === VERIFY_SKILL) return 'Verify fixes'
  return skillInfo(id)?.label ?? id
}

/** The skills of a group, in order (the router is not part of any group). */
export function groupSkills(module: string): SkillInfo[] {
  return SKILLS.filter((s) => s.module === module)
}

/** A launch button: the skill it starts (`/<skill>`). Kept for the toolbar widget and commands. */
export interface Launch {
  id: string
  label: string
  skill: string
  quick?: boolean
}

/** Launch buttons for every Snitch skill, in order. A button shows while its skill is active. */
export const LAUNCHES: Launch[] = SKILLS.map((s) => ({ id: s.id.replace(/^snitch-/, ''), label: s.label, skill: s.id, quick: s.quick }))

/** The `/<skill> <focus>` prompt of a launch; `focus` (a path or an area) is optional. */
export function launchPrompt(skill: string, focus?: string | null): string {
  const f = (focus ?? '').replace(/\s+/g, ' ').trim()
  return f ? `/${skill} ${f}` : `/${skill}`
}

/** `description:` of a `SKILL.md` frontmatter (one line, quotes removed), or `null`. */
export function frontmatterDescription(md: string): string | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)
  if (!m) return null
  const line = m[1].split(/\r?\n/).find((l) => /^description\s*:/.test(l))
  if (!line) return null
  let v = line.replace(/^description\s*:\s*/, '').trim()
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
  if (!v || v === '>' || v === '|') return null
  return v.length > 200 ? `${v.slice(0, 197)}...` : v
}

/** A skill's state in {@link PluginAgentContextState} (`null` when the host does not list it). */
export function skillState(state: PluginAgentContextState | null, skill: string) {
  return state?.skills.find((s) => s.id === skill) ?? null
}

/** Is `skill` switched off (for the project or for all projects)? API 1.10; never on older hosts. */
export function skillOff(state: PluginAgentContextState | null, skill: string): boolean {
  const s = skillState(state, skill)
  return !!s && (!!s.disabled || !!s.disabledGlobal)
}

/** Is the group on for the project only (not for all projects)? */
export function groupOnForProjectOnly(state: PluginAgentContextState | null, module: string): boolean {
  const m = state?.modules.find((x) => x.id === module)
  return !!m && m.enabled && !m.global
}

/** Is `skill` written for the project (its modules are on here or for all projects)? */
export function skillActive(state: PluginAgentContextState | null, skill: string): boolean {
  return !!state?.skills.some((s) => s.id === skill && s.active)
}

/** The launch buttons whose skill is active, optionally only the quick ones. */
export function availableLaunches(state: PluginAgentContextState | null, quickOnly = false): Launch[] {
  return LAUNCHES.filter((l) => (!quickOnly || l.quick) && skillActive(state, l.skill))
}

/** Is any group on (for the project or for all projects)? */
export function anyGroupOn(state: PluginAgentContextState | null): boolean {
  return !!state?.modules.some((m) => m.enabled || m.global)
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export const FINDINGS_DIR = 'snitchfindings'
/** `SECURITY_AUDIT_REPORT.md`, `UX_REVIEW.md`, `SEO_AUDIT_REPORT_brand-a.md`, `SECURITY_AUDIT_REPORT.sarif`, … */
const ROOT_REPORT = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:REPORT|REVIEW)(?:[_-][A-Za-z0-9._-]+)?\.(?:md|sarif|html?|csv)$/
const FINDINGS_FILE = /\.(?:md|sarif|html?|csv|json)$/i

export type ReportKind = 'markdown' | 'sarif' | 'html' | 'other'

export interface ReportFile {
  /** Project-relative, `/`-separated. For a Markdown report with an HTML twin: the `.md`. */
  path: string
  kind: ReportKind
  size: number
  modifiedAt: number
  /** The HTML version of a Markdown report (same folder, same name, `.html` / `.htm`). */
  html?: string
}

/** A file in the project root that Snitch writes. */
export function isRootReport(name: string): boolean {
  return name === 'BLUEPRINT.md' || ROOT_REPORT.test(name)
}

/** A file under `snitchfindings/` worth listing (no screenshots or baselines' images). */
export function isFindingsFile(rel: string): boolean {
  return FINDINGS_FILE.test(rel) && !rel.split('/').some((seg) => seg.startsWith('screenshots'))
}

export function reportKind(path: string): ReportKind {
  if (/\.md$/i.test(path)) return 'markdown'
  if (/\.sarif(?:\.json)?$/i.test(path)) return 'sarif'
  return /\.html?$/i.test(path) ? 'html' : 'other'
}

/** `a/B.md` → `a/b` (folder and name without the extension, lower case): twins share it. */
function stemKey(path: string): string {
  return path.replace(/\.[^./]*$/, '').toLowerCase()
}

/**
 * One entry per report: an `.html` / `.htm` with a `.md` of the same name in the same folder is
 * folded into that Markdown entry (`html`, and the newer of the two times). A lone HTML stays.
 */
export function pairReports(list: ReportFile[]): ReportFile[] {
  const md = new Map<string, ReportFile>()
  for (const r of list) if (r.kind === 'markdown') md.set(stemKey(r.path), { ...r })
  const out: ReportFile[] = []
  for (const r of list) {
    if (r.kind === 'markdown') continue
    const twin = r.kind === 'html' ? md.get(stemKey(r.path)) : undefined
    if (twin && !twin.html) {
      twin.html = r.path
      twin.modifiedAt = Math.max(twin.modifiedAt, r.modifiedAt)
    } else out.push(r)
  }
  return [...md.values(), ...out]
}

/** The HTML twins a Markdown report may have, in the order to look for them. */
export function htmlTwins(mdPath: string): string[] {
  if (reportKind(mdPath) !== 'markdown') return []
  const base = mdPath.replace(/\.md$/i, '')
  return [`${base}.html`, `${base}.htm`]
}

/** HTML reports larger than this are not shown in the tile (Show in folder instead). */
export const MAX_HTML_BYTES = 4 * 1024 * 1024

/** How a report with an HTML version is shown: its own styling, or the Markdown text. */
export type ReportView = 'styled' | 'text'

/** Words in a report's path → the skill that writes such reports (first match wins). */
const REPORT_SKILLS: [RegExp, string][] = [
  [/^(security|secrets|vuln|vulnerabilities|sarif)$/, 'snitch-security'],
  [/^(ux|usability)$/, 'snitch-ux'],
  [/^(ada|a11y|accessibility|wcag|i18n)$/, 'snitch-ada'],
  [/^(seo|marketing|geo)$/, 'snitch-marketing'],
  [/^(ads|adsready)$/, 'snitch-adsready'],
  [/^(store|storeready|appstore)$/, 'snitch-storeready'],
  [/^voice$/, 'snitch-voice'],
  [/^devready$/, 'snitch-devready'],
  [/^blueprint$/, 'snitch-blueprint'],
  [/^cmo$/, 'snitch-cmo'],
  [/^research$/, 'snitch-research'],
]

/** The skill that (most likely) wrote the report at `path`; the router when nothing fits. */
export function reportSkill(path: string): string {
  const words = path.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  for (const [re, skill] of REPORT_SKILLS) if (words.some((w) => re.test(w))) return skill
  return ROUTER_SKILL
}

/** The skill a report's Re-run button starts: the one that wrote it, else the router, while active. */
export function rerunSkill(state: PluginAgentContextState | null, path: string): string | null {
  const skill = reportSkill(path)
  if (skillActive(state, skill)) return skill
  return skillActive(state, ROUTER_SKILL) ? ROUTER_SKILL : null
}

/** "just now", "5 minutes ago", "3 days ago", … */
export function relativeTime(then: number, now: number): string {
  const s = Math.max(0, Math.round((now - then) / 1000))
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return plural(m, 'minute')
  const h = Math.floor(m / 60)
  if (h < 24) return plural(h, 'hour')
  const d = Math.floor(h / 24)
  if (d < 31) return plural(d, 'day')
  const mo = Math.floor(d / 30)
  if (mo < 12) return plural(mo, 'month')
  return plural(Math.floor(d / 365), 'year')
}

/** "3 days ago · 14 commits since" (`commits` `null`: not a git repository or git failed). */
export function staleness(modifiedAt: number, now: number, commits: number | null): string {
  const age = relativeTime(modifiedAt, now)
  if (commits === null) return age
  if (commits === 0) return `${age} · no commits since`
  return `${age} · ${commits} commit${commits === 1 ? '' : 's'} since`
}

/** `git rev-list --count` output → a count, or `null`. */
export function parseCount(stdout: string): number | null {
  const t = stdout.trim()
  return /^\d+$/.test(t) ? Number(t) : null
}

/** Newest first, then by path. */
export function sortReports(list: ReportFile[]): ReportFile[] {
  return [...list].sort((a, b) => b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path))
}

/** A changed path (absolute or relative, any separator) that can affect the report list. */
export function touchesReports(path: string, projectRoot: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const root = norm(projectRoot).toLowerCase()
  let rel = norm(path)
  if (rel.toLowerCase().startsWith(root + '/')) rel = rel.slice(root.length + 1)
  if (rel.startsWith(FINDINGS_DIR + '/') || rel === FINDINGS_DIR) return true
  return !rel.includes('/') && isRootReport(rel)
}

// ---------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------

export interface RemoteCommit {
  sha: string
  date: string | null
  message: string | null
}

export interface UpdateCheck {
  checkedAt: number
  /** The pin when checked. */
  ref: string
  latest: RemoteCommit | null
  error?: string
}

export function dueForCheck(last: UpdateCheck | null | undefined, ref: string, now: number): boolean {
  return !last || last.ref !== ref || now - last.checkedAt >= UPDATE_CHECK_MS || now < last.checkedAt
}

/** `GET /repos/{repo}/commits/{branch}` → the commit, or `null` for anything unexpected. */
export function parseCommit(json: unknown): RemoteCommit | null {
  if (!json || typeof json !== 'object') return null
  const o = json as Record<string, unknown>
  const sha = typeof o.sha === 'string' ? o.sha : null
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return null
  const commit = (o.commit ?? {}) as Record<string, unknown>
  const committer = (commit.committer ?? {}) as Record<string, unknown>
  const message = typeof commit.message === 'string' ? commit.message.split('\n')[0].slice(0, 200) : null
  return { sha, date: typeof committer.date === 'string' ? committer.date : null, message }
}

/** The newer commit to offer, or `null` when the pin is current. */
export function updateOffer(check: UpdateCheck | null | undefined, ref: string): RemoteCommit | null {
  if (!check?.latest || check.ref !== ref) return null
  return check.latest.sha === ref ? null : check.latest
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7)
}

/** The changelog between the pin and a newer commit (GitHub compare API). */
export interface Changelog {
  from: string
  to: string
  /** Commits between the two (GitHub's count; `commits` may hold fewer). */
  total: number
  commits: RemoteCommit[]
  /** Skill ids whose folders changed (ours where known, else `skills/<folder>`). */
  skills: string[]
  /** Changed files outside the skill folders. */
  otherFiles: number
}

export function compareApiUrl(repo: string, from: string, to: string): string {
  return `https://api.github.com/repos/${repo}/compare/${from}...${to}`
}

/** The skill id of a folder under `skills/` in Snitch's repository. */
export function skillOfFolder(folder: string): string | null {
  const s = SKILLS.find((x) => (x.folder ?? x.id) === folder)
  return s ? s.id : null
}

/** `GET /repos/{repo}/compare/{from}...{to}` → the changelog, or `null` for anything unexpected. */
export function parseCompare(json: unknown, from: string, to: string): Changelog | null {
  if (!json || typeof json !== 'object') return null
  const o = json as Record<string, unknown>
  if (!Array.isArray(o.commits)) return null
  const commits = o.commits.map(parseCommit).filter((c): c is RemoteCommit => !!c)
  const skills: string[] = []
  let otherFiles = 0
  for (const f of Array.isArray(o.files) ? o.files : []) {
    const name = f && typeof f === 'object' && typeof (f as { filename?: unknown }).filename === 'string' ? (f as { filename: string }).filename : null
    if (!name) continue
    const m = /^skills\/([^/]+)\//.exec(name)
    if (!m) {
      otherFiles++
      continue
    }
    const id = skillOfFolder(m[1]) ?? `skills/${m[1]}`
    if (!skills.includes(id)) skills.push(id)
  }
  const total = typeof o.total_commits === 'number' ? o.total_commits : typeof o.ahead_by === 'number' ? o.ahead_by : commits.length
  // Newest first, like GitHub's commit list.
  return { from, to, total, commits: commits.reverse(), skills, otherFiles }
}

// ---------------------------------------------------------------------------
// .gitignore for the downloaded skills
// ---------------------------------------------------------------------------

/** Agent skills directories the Snitch skills can land in (Claude Code's first). */
export const SKILL_DIRS = ['.claude/skills', '.agents/skills']
export const GITIGNORE_COMMENT = '# Snitch skills, downloaded by QuadFlow (snitchplugin.com)'

/** The `.gitignore` lines for the skills directories `dirs`. */
export function gitignoreEntries(dirs: string[]): string[] {
  return (dirs.length ? dirs : [SKILL_DIRS[0]]).map((d) => `${d.replace(/\/+$/, '')}/snitch*/`)
}

/** `.gitignore` with `entries` added under our comment; `null` when they are all there already. */
export function addGitignoreEntries(content: string, entries: string[]): string | null {
  const lines = content.split(/\r?\n/).map((l) => l.trim())
  const missing = entries.filter((e) => !lines.includes(e))
  if (!missing.length) return null
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  let out = content
  if (out && !out.endsWith('\n')) out += eol
  if (out.trim()) out += eol
  const head = lines.includes(GITIGNORE_COMMENT) ? [] : [GITIGNORE_COMMENT]
  return out + [...head, ...missing].join(eol) + eol
}

/** `.gitignore` without our comment and the Snitch skill lines; `null` when nothing changes. */
export function removeGitignoreEntries(content: string): string | null {
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  const lines = content.split(/\r?\n/)
  const isOurs = (l: string) => l.trim() === GITIGNORE_COMMENT || /^[^#\s]*\/snitch\*\/$/.test(l.trim())
  if (!lines.some(isOurs)) return null
  const kept = lines.filter((l) => !isOurs(l))
  while (kept.length > 1 && kept[kept.length - 1] === '' && kept[kept.length - 2] === '') kept.pop()
  return kept.join(eol)
}

export function compareUrl(repo: string, from: string, to: string): string {
  return `https://github.com/${repo}/compare/${from}...${to}`
}

export function commitsUrl(repo: string, branch = SOURCE_BRANCH): string {
  return `https://api.github.com/repos/${repo}/commits/${branch}`
}

// ---- the report screen ----

/** `a/b/c.md` → name `c.md`, dir `a/b/`. */
export function splitPath(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf('/')
  return i < 0 ? { name: path, dir: '' } : { name: path.slice(i + 1), dir: path.slice(0, i + 1) }
}

type JsonObj = { [k: string]: unknown }
const asObj = (v: unknown): JsonObj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObj) : {})

/** The report open in a tile, kept in its instance state (`{ report: path }`) across remounts. */
export function openReportOf(instanceState: unknown): string | null {
  const r = asObj(instanceState).report
  return typeof r === 'string' && r ? r : null
}

/** The chosen view for reports with an HTML version (instance state `reportView`; default styled). */
export function reportViewOf(instanceState: unknown): ReportView {
  return asObj(instanceState).reportView === 'text' ? 'text' : 'styled'
}

/** The instance state with `reportView` set, the rest kept. */
export function withReportView<T>(instanceState: unknown, view: ReportView): T {
  return { ...asObj(instanceState), reportView: view } as T
}

/** The instance state with `report` set (or removed), the rest kept. */
export function withOpenReport<T>(instanceState: unknown, path: string | null): T {
  const next = { ...asObj(instanceState) }
  if (path) next.report = path
  else delete next.report
  return next as T
}
