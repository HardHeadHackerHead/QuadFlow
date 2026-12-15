/**
 * Pure logic of the "Output" view: parse `git-reckon --format json`, match
 * reckon's projects to git repositories, and join cost with changed lines.
 * No plugin API, no React — tested by test/output.test.ts.
 *
 * git-reckon (github.com/bobisme/git-reckon) reports one month per run:
 * `{ range, results: [{ repo, commits, files, insertions, deletions,
 * changed_lines }], totals, errors: [{ repo, message }] }`. A repository
 * that is not a git repository (or is missing) shows up in `errors` while the
 * others still report; the process then exits 1.
 */
import type { SpendRow } from './model'

export interface RepoMonth {
  /** Absolute repository path, without a Windows `\\?\` prefix. */
  repo: string
  commits: number
  files: number
  insertions: number
  deletions: number
  changedLines: number
}

export interface GitMonth {
  month: string
  repos: RepoMonth[]
  /** Repositories git-reckon could not read (usually: not a git repository). */
  skipped: { repo: string; reason: string }[]
}

export interface ProjectOutput {
  /** The repository (or `(not in a repository)` for unmatched spend). */
  key: string
  label: string
  commits: number
  changedLines: number
  insertions: number
  deletions: number
  costUsd: number
  /** USD per 1,000 changed lines; null without changed lines. */
  costPerKLines: number | null
}

export const GIT_RECKON_INSTALL = 'cargo install --git https://github.com/bobisme/git-reckon'
export const GIT_RECKON_URL = 'https://github.com/bobisme/git-reckon'
export const UNMATCHED = '(no repository)'

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** `\\?\C:\x` → `C:\x` (git-reckon's verbatim paths on Windows). */
export function plainPath(p: string): string {
  return p.startsWith('\\\\?\\UNC\\') ? `\\\\${p.slice(8)}` : p.startsWith('\\\\?\\') ? p.slice(4) : p
}

/** Last path segment. */
export function repoLabel(p: string): string {
  const parts = plainPath(p).split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? p
}

/**
 * A comparison key that survives reckon's lossy project names: Claude Code
 * turns `/`, `\`, `:`, spaces, dots and dashes all into `-`, and reckon turns
 * those back into `/`. Reducing both sides to lowercase letters and digits
 * separated by `/` makes `E:\hq` and reckon's `E//hq` meet at `e/hq`.
 */
export function pathKey(p: string): string {
  return plainPath(p)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join('/')
}

export function gitReckonArgs(month: string, repos: string[], o: { allAuthors: boolean; excludeExtensions: string[] }): string[] {
  const args = ['--no-config', '--month', month, '--format', 'json', '--show-all']
  if (o.allAuthors) args.push('--all-authors')
  for (const ext of o.excludeExtensions) args.push('--exclude-extension', ext)
  return [...args, ...repos]
}

/** Parse git-reckon's JSON for `month`. Throws on anything else. */
export function parseGitReckonJson(stdout: string, month: string): GitMonth {
  const text = stdout.trim()
  const start = text.indexOf('{')
  if (start < 0) throw new Error('git-reckon printed no JSON')
  const data = JSON.parse(text.slice(start)) as Record<string, unknown>
  if (!data || typeof data !== 'object' || !Array.isArray(data.results)) throw new Error('unexpected git-reckon JSON')
  const repos: RepoMonth[] = []
  for (const r of data.results as Record<string, unknown>[]) {
    if (!r || typeof r.repo !== 'string') continue
    repos.push({
      repo: plainPath(r.repo),
      commits: num(r.commits),
      files: num(r.files),
      insertions: num(r.insertions),
      deletions: num(r.deletions),
      changedLines: num(r.changed_lines),
    })
  }
  const skipped = (Array.isArray(data.errors) ? (data.errors as Record<string, unknown>[]) : [])
    .filter((e) => e && typeof e.repo === 'string')
    .map((e) => ({ repo: plainPath(e.repo as string), reason: skipReason(String(e.message ?? '')) }))
  return { month, repos, skipped }
}

function skipReason(message: string): string {
  if (/not a git repository/i.test(message)) return 'not a git repository'
  if (/directory name is invalid|cannot find|no such file|os error (2|3|267)\b/i.test(message)) return 'folder not found'
  return message.length > 160 ? `${message.slice(0, 157)}…` : message
}

/**
 * The repository a reckon project belongs to: the longest repository key that
 * equals the project key or is a parent of it (agent worktrees inside a repo
 * count for that repo). `null` when none matches.
 */
export function matchRepo(projectKey: string, repoKeys: string[]): string | null {
  let best: string | null = null
  for (const k of repoKeys) {
    if (!k) continue
    if ((projectKey === k || projectKey.startsWith(`${k}/`)) && (!best || k.length > best.length)) best = k
  }
  return best
}

/**
 * Join one month (or several) of git output with reckon's cost rows into one
 * row per repository. Spend in folders that are not a known repository is
 * summed under `UNMATCHED`. Sorted by cost, then changed lines.
 */
export function projectOutput(months: GitMonth[], spend: SpendRow[]): ProjectOutput[] {
  const byKey = new Map<string, ProjectOutput>()
  const keyOf = new Map<string, string>() // pathKey -> display path
  const row = (key: string, label: string): ProjectOutput => {
    let r = byKey.get(key)
    if (!r) {
      r = { key, label, commits: 0, changedLines: 0, insertions: 0, deletions: 0, costUsd: 0, costPerKLines: null }
      byKey.set(key, r)
    }
    return r
  }
  for (const m of months) {
    for (const g of m.repos) {
      const k = pathKey(g.repo)
      keyOf.set(k, g.repo)
      const r = row(k, repoLabel(g.repo))
      r.commits += g.commits
      r.changedLines += g.changedLines
      r.insertions += g.insertions
      r.deletions += g.deletions
    }
  }
  const repoKeys = [...keyOf.keys()]
  for (const s of spend) {
    const match = s.project ? matchRepo(pathKey(s.project), repoKeys) : null
    row(match ?? UNMATCHED, match ? repoLabel(keyOf.get(match) ?? match) : UNMATCHED).costUsd += s.costUsd
  }
  return [...byKey.values()]
    .filter((r) => r.commits > 0 || r.costUsd > 0)
    .map((r) => ({ ...r, costPerKLines: r.changedLines > 0 ? (r.costUsd / r.changedLines) * 1000 : null }))
    .sort((a, b) => b.costUsd - a.costUsd || b.changedLines - a.changedLines || a.label.localeCompare(b.label))
}

export interface OutputTotals {
  commits: number
  changedLines: number
  insertions: number
  deletions: number
  /** Cost of spend that falls in a known repository. */
  matchedCostUsd: number
  /** Cost of spend outside every known repository. */
  unmatchedCostUsd: number
  costPerKLines: number | null
}

export function outputTotals(rows: ProjectOutput[]): OutputTotals {
  const t: OutputTotals = { commits: 0, changedLines: 0, insertions: 0, deletions: 0, matchedCostUsd: 0, unmatchedCostUsd: 0, costPerKLines: null }
  for (const r of rows) {
    t.commits += r.commits
    t.changedLines += r.changedLines
    t.insertions += r.insertions
    t.deletions += r.deletions
    if (r.key === UNMATCHED) t.unmatchedCostUsd += r.costUsd
    else t.matchedCostUsd += r.costUsd
  }
  // Only spend that landed in a repository is set against that repository's lines.
  t.costPerKLines = t.changedLines > 0 ? (t.matchedCostUsd / t.changedLines) * 1000 : null
  return t
}

/** Distinct repositories that were skipped, with the reason (from the newest month that saw them). */
export function skippedRepos(months: GitMonth[]): { repo: string; reason: string }[] {
  const seen = new Map<string, string>()
  for (const m of months) for (const s of m.skipped) if (!seen.has(s.repo)) seen.set(s.repo, s.reason)
  return [...seen.entries()].map(([repo, reason]) => ({ repo, reason })).sort((a, b) => a.repo.localeCompare(b.repo))
}

export interface ProjectMonth {
  month: string
  commits: number
  changedLines: number
  insertions: number
  deletions: number
  costUsd: number
}

/**
 * Each project's numbers month by month (the same matching as
 * `projectOutput`), oldest first, every month in `months` present (zeros
 * included) so trends line up.
 */
export function projectHistory(months: GitMonth[], spend: SpendRow[]): Map<string, ProjectMonth[]> {
  const order = [...months].sort((a, b) => a.month.localeCompare(b.month))
  const out = new Map<string, ProjectMonth[]>()
  order.forEach((m, i) => {
    for (const r of projectOutput([m], spend.filter((s) => s.month === m.month))) {
      let list = out.get(r.key)
      if (!list) {
        list = order.map((o) => ({ month: o.month, commits: 0, changedLines: 0, insertions: 0, deletions: 0, costUsd: 0 }))
        out.set(r.key, list)
      }
      list[i] = { month: m.month, commits: r.commits, changedLines: r.changedLines, insertions: r.insertions, deletions: r.deletions, costUsd: r.costUsd }
    }
  })
  return out
}

/** Share of `month` that has passed at `now` (0..1), or null when `month` is not the current one. */
export function monthElapsed(month: string, now: Date = new Date()): number | null {
  const [y, m] = month.split('-').map(Number)
  if (y !== now.getFullYear() || m !== now.getMonth() + 1) return null
  const start = new Date(y, m - 1, 1).getTime()
  const end = new Date(y, m, 1).getTime()
  return Math.min(1, Math.max(0, (now.getTime() - start) / (end - start)))
}

/** Month-end projection of `value` given the elapsed share; null early in the month (too noisy). */
export function projectToMonthEnd(value: number, elapsed: number | null): number | null {
  if (elapsed === null || elapsed < 0.1 || elapsed >= 1) return null
  return value / elapsed
}
