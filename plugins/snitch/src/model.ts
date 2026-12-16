/**
 * Pure logic of the Snitch plugin (tested with node --test): the skill groups, the launch
 * buttons, which project files are Snitch reports, and the update check.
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

export interface Launch {
  id: string
  label: string
  /** The skill the button starts (`/<skill>`). */
  skill: string
  /** Shown in the toolbar widget too. */
  quick?: boolean
}

/** Launch buttons, in order. A button shows while its skill is active for the project. */
export const LAUNCHES: Launch[] = [
  { id: 'router', label: 'Ask the router', skill: ROUTER_SKILL, quick: true },
  { id: 'security', label: 'Security scan', skill: 'snitch-security', quick: true },
  { id: 'ux', label: 'UX review', skill: 'snitch-ux' },
  { id: 'ada', label: 'Accessibility audit', skill: 'snitch-ada' },
  { id: 'marketing', label: 'SEO audit', skill: 'snitch-marketing' },
  { id: 'adsready', label: 'Ads readiness', skill: 'snitch-adsready' },
  { id: 'storeready', label: 'App store check', skill: 'snitch-storeready' },
  { id: 'voice', label: 'Voice agent audit', skill: 'snitch-voice' },
  { id: 'devready', label: 'AI-ready repo', skill: 'snitch-devready' },
  { id: 'blueprint', label: 'Blueprint', skill: 'snitch-blueprint' },
  { id: 'cmo', label: 'Marketing strategy', skill: 'snitch-cmo' },
  { id: 'docwriter', label: 'Rewrite docs', skill: 'snitch-docwriter' },
  { id: 'focusedcopy', label: 'Landing-page copy', skill: 'snitch-focusedcopy' },
  { id: 'research', label: 'Research', skill: 'snitch-research' },
  { id: 'animation', label: 'Animated short', skill: 'snitch-animation' },
  { id: 'screenwriter', label: 'Screenplay', skill: 'snitch-screenwriter' },
  { id: 'director', label: 'Direction', skill: 'snitch-director' },
  { id: 'cinematography', label: 'Cinematography', skill: 'snitch-cinematography' },
  { id: 'productiondesign', label: 'Production design', skill: 'snitch-productiondesign' },
  { id: 'storyboard', label: 'Storyboard', skill: 'snitch-storyboard' },
  { id: 'editor', label: 'Edit plan', skill: 'snitch-editor' },
  { id: 'sound', label: 'Sound plan', skill: 'snitch-sound' },
  { id: 'aws', label: 'AWS', skill: 'snitch-aws' },
  { id: 'azure', label: 'Azure', skill: 'snitch-azure' },
  { id: 'cloudflare', label: 'Cloudflare', skill: 'snitch-cloudflare' },
  { id: 'digitalocean', label: 'DigitalOcean', skill: 'snitch-digitalocean' },
  { id: 'flyio', label: 'Fly.io', skill: 'snitch-flyio' },
  { id: 'railway', label: 'Railway', skill: 'snitch-railway' },
  { id: 'vercel', label: 'Vercel', skill: 'snitch-vercel' },
]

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
const ROOT_REPORT = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:REPORT|REVIEW)(?:[_-][A-Za-z0-9._-]+)?\.(?:md|sarif|html|csv)$/
const FINDINGS_FILE = /\.(?:md|sarif|html|csv|json)$/i

export type ReportKind = 'markdown' | 'other'

export interface ReportFile {
  /** Project-relative, `/`-separated. */
  path: string
  kind: ReportKind
  size: number
  modifiedAt: number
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
  return /\.md$/i.test(path) ? 'markdown' : 'other'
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

export function compareUrl(repo: string, from: string, to: string): string {
  return `https://github.com/${repo}/compare/${from}...${to}`
}

export function commitsUrl(repo: string, branch = SOURCE_BRANCH): string {
  return `https://api.github.com/repos/${repo}/commits/${branch}`
}
