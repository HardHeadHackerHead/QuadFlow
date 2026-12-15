/**
 * The saved git-reckon cache: one entry per repository per month, kept in
 * plugin storage so history is read from git once, not once per app start.
 * Pure logic, tested by test/gitCache.test.ts.
 *
 * - A month is *final* once it was read more than a day after it ended
 *   (late pushes, time zones). Final months are never read again.
 * - The current month, and any month read before it was over, is read again
 *   on every refresh.
 * - A repository added to QuadFlow later is read only for the months that
 *   lack it; removed projects are left out of the view (their entries stay,
 *   so adding one back costs nothing).
 * - The cache is per filter set (authors, excluded extensions): switching
 *   "Mine / Everyone" back and forth reads each history once.
 */
import { pathKey, type GitMonth, type RepoMonth } from './output.ts'

export interface CachedRepo {
  /** Path as git-reckon reported it (display only). */
  repo: string
  commits: number
  files: number
  insertions: number
  deletions: number
  changedLines: number
  /** Set when git-reckon could not read the repository that month. */
  skipped?: string
}

export interface CachedMonth {
  fetchedAt: number
  final: boolean
  /** By `pathKey(repo)`. */
  repos: Record<string, CachedRepo>
}

export interface GitCache {
  v: 1
  filters: string
  months: Record<string, CachedMonth>
}

/** Months kept in the cache and covered by the view. */
export const MAX_MONTHS = 36
const DAY = 86_400_000

export function emptyCache(filters: string): GitCache {
  return { v: 1, filters, months: {} }
}

export function filtersSig(o: { allAuthors: boolean; excludeExtensions: string[] }): string {
  return `${o.allAuthors ? 'all' : 'mine'}|${[...o.excludeExtensions].sort().join(',')}`
}

/** Storage key of the cache for one filter set (short, storage-key safe). */
export function cacheKey(filters: string): string {
  let h = 5381
  for (let i = 0; i < filters.length; i++) h = ((h * 33) ^ filters.charCodeAt(i)) >>> 0
  return `git-cache-v1:${h.toString(36)}`
}

/** A stored value back into a cache for `filters`, or an empty one when it does not fit. */
export function loadCache(raw: unknown, filters: string): GitCache {
  const c = raw as GitCache | null | undefined
  if (!c || typeof c !== 'object' || c.v !== 1 || c.filters !== filters || !c.months || typeof c.months !== 'object') return emptyCache(filters)
  return c
}

/** Local midnight that starts the month after `month` (`YYYY-MM`). */
export function monthEndMs(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 1).getTime()
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/**
 * Months to cover, newest first: every month from `now` back to the oldest of
 * `seedMonths` (months with agent spend), without gaps, at least `minMonths`
 * and at most MAX_MONTHS.
 */
export function coverMonths(now: string, seedMonths: string[], minMonths = 6): string[] {
  const oldest = seedMonths.filter((m) => /^\d{4}-\d{2}$/.test(m) && m <= now).sort()[0]
  const out: string[] = []
  for (let m = now; out.length < MAX_MONTHS; m = addMonths(m, -1)) {
    out.push(m)
    if (out.length >= minMonths && (!oldest || m <= oldest)) break
  }
  return out
}

export interface FetchJob {
  month: string
  /** Repository paths to read for that month. */
  repos: string[]
}

/** What to read: the open months for every repository, closed months only for repositories they lack. */
export function planFetch(cache: GitCache, months: string[], repos: string[]): FetchJob[] {
  const jobs: FetchJob[] = []
  for (const month of months) {
    const entry = cache.months[month]
    const need = !entry || !entry.final ? repos : repos.filter((r) => !entry.repos[pathKey(r)])
    if (need.length) jobs.push({ month, repos: need })
  }
  return jobs
}

/**
 * Store one git-reckon run for `month` over `asked` repositories. A repository
 * that was asked but is missing from the answer is stored as zero, so it is
 * not asked again.
 */
export function mergeMonth(cache: GitCache, month: string, asked: string[], parsed: GitMonth, now = Date.now()): GitCache {
  const prev = cache.months[month]
  const repos: Record<string, CachedRepo> = { ...(prev?.repos ?? {}) }
  for (const r of asked) {
    repos[pathKey(r)] = { repo: r, commits: 0, files: 0, insertions: 0, deletions: 0, changedLines: 0 }
  }
  for (const g of parsed.repos) repos[pathKey(g.repo)] = { ...g }
  for (const s of parsed.skipped) repos[pathKey(s.repo)] = { repo: s.repo, commits: 0, files: 0, insertions: 0, deletions: 0, changedLines: 0, skipped: s.reason }
  // An open month is always read for every current repository (planFetch), so
  // reading it a day after it ended closes it.
  const final = prev?.final === true || now >= monthEndMs(month) + DAY
  return { ...cache, months: { ...cache.months, [month]: { fetchedAt: now, final, repos } } }
}

/** Drop months older than the newest MAX_MONTHS. */
export function pruneCache(cache: GitCache): GitCache {
  const keep = Object.keys(cache.months).sort().reverse().slice(0, MAX_MONTHS)
  if (keep.length === Object.keys(cache.months).length) return cache
  return { ...cache, months: Object.fromEntries(keep.map((m) => [m, cache.months[m]])) }
}

/** The cached months as the view's `GitMonth`s, restricted to `repos` (the current QuadFlow projects). */
export function cachedMonths(cache: GitCache, repos: string[]): GitMonth[] {
  const keys = new Set(repos.map(pathKey))
  return Object.entries(cache.months).map(([month, entry]) => {
    const rows: RepoMonth[] = []
    const skipped: { repo: string; reason: string }[] = []
    for (const [k, r] of Object.entries(entry.repos)) {
      if (!keys.has(k)) continue
      if (r.skipped) skipped.push({ repo: r.repo, reason: r.skipped })
      else rows.push({ repo: r.repo, commits: r.commits, files: r.files, insertions: r.insertions, deletions: r.deletions, changedLines: r.changedLines })
    }
    return { month, repos: rows, skipped }
  })
}
