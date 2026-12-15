/**
 * Pure logic of the Token Spend plugin: parse `reckon --json` output, filter,
 * group and format it. No plugin API, no React — tested by test/model.test.ts.
 *
 * reckon (github.com/bobisme/reckon) prints one JSON array: a data row per
 * (month, …breakdown dims) with token counts and `cost_usd`, a `source:
 * "TOTAL"` row per month, and optionally a trailing `{ openrouter_balance }`.
 * We ask for `--by source,model,project` once and do every other grouping
 * here, so switching views never re-runs the CLI.
 */

export type GroupDim = 'source' | 'model' | 'project'
export type MiniMetric = 'cost' | 'tokens' | 'both'

export interface SpendRow {
  month: string
  source: string
  model: string
  project: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  reasoning: number
  costUsd: number
  /** OpenRouter rows: the USD it actually billed (reckon still shows list price). */
  knownCostUsd: number | null
}

export interface OpenRouterBalance {
  totalCredits: number
  totalUsage: number
  fetchedAt: string | null
}

export interface ReckonReport {
  rows: SpendRow[]
  balance: OpenRouterBalance | null
}

export interface Totals {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  reasoning: number
  tokens: number
  costUsd: number
}

export interface Group extends Totals {
  key: string
  label: string
  /** Share of the filtered total cost, 0..1 (by tokens when nothing costs anything). */
  share: number
}

export interface MonthTotal {
  month: string
  costUsd: number
  tokens: number
}

export interface TokenSpendSettings {
  refreshMinutes: number
  offline: boolean
  timezone: string
  miniMetric: MiniMetric
  /** Output view: count every author's commits, not only yours (each repo's git user.email). */
  outputAllAuthors: boolean
  /** Output view: file extensions whose lines are not counted (e.g. `lock`, `svg`). */
  outputExcludeExtensions: string[]
}

export const DEFAULT_SETTINGS: TokenSpendSettings = {
  refreshMinutes: 720,
  offline: false,
  timezone: 'local',
  miniMetric: 'cost',
  outputAllAuthors: false,
  outputExcludeExtensions: [],
}

export const INSTALL_COMMAND = 'cargo install --git https://github.com/bobisme/reckon reckon-cli'
export const RECKON_URL = 'https://github.com/bobisme/reckon'

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const str = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() ? v : fallback)

export function normalizeSettings(raw: unknown): TokenSpendSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const mins = typeof r.refreshMinutes === 'number' && Number.isFinite(r.refreshMinutes) ? Math.round(r.refreshMinutes) : DEFAULT_SETTINGS.refreshMinutes
  const tz = typeof r.timezone === 'string' && /^[A-Za-z0-9_+\-/]+$/.test(r.timezone.trim()) ? r.timezone.trim() : DEFAULT_SETTINGS.timezone
  return {
    refreshMinutes: Math.min(1440, Math.max(0, mins)),
    offline: r.offline === true,
    timezone: tz,
    miniMetric: r.miniMetric === 'tokens' || r.miniMetric === 'both' ? r.miniMetric : 'cost',
    outputAllAuthors: r.outputAllAuthors === true,
    outputExcludeExtensions: normalizeExtensions(r.outputExcludeExtensions),
  }
}

/** `[".Lock", "svg", "bad value", "svg"]` → `["lock", "svg"]`: plain suffixes only, deduplicated. */
export function normalizeExtensions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string') continue
    const ext = v.trim().replace(/^\.+/, '').toLowerCase()
    if (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(ext) && !out.includes(ext)) out.push(ext)
  }
  return out.slice(0, 50)
}

/** The reckon argv for a full report. */
export function reckonArgs(s: TokenSpendSettings): string[] {
  const args = ['--json', '--by', 'source,model,project', '--tz', s.timezone]
  if (s.offline) args.push('--offline')
  return args
}

/** Parse reckon's stdout. Throws on anything that is not reckon's JSON array. */
export function parseReckonJson(stdout: string): ReckonReport {
  const text = stdout.trim()
  const start = text.indexOf('[')
  if (start < 0) throw new Error('reckon printed no JSON')
  const data: unknown = JSON.parse(text.slice(start))
  if (!Array.isArray(data)) throw new Error('reckon JSON is not an array')
  const rows: SpendRow[] = []
  let balance: OpenRouterBalance | null = null
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    if (o.openrouter_balance && typeof o.openrouter_balance === 'object') {
      const b = o.openrouter_balance as Record<string, unknown>
      balance = { totalCredits: num(b.total_credits), totalUsage: num(b.total_usage), fetchedAt: typeof b.fetched_at === 'string' ? b.fetched_at : null }
      continue
    }
    if (o.source === 'TOTAL' || typeof o.month !== 'string') continue
    rows.push({
      month: o.month,
      source: str(o.source, 'unknown'),
      model: str(o.model, 'unknown'),
      project: str(o.project, ''),
      input: num(o.input),
      output: num(o.output),
      cacheRead: num(o.cache_read),
      cacheWrite: num(o.cache_write),
      reasoning: num(o.reasoning),
      costUsd: num(o.cost_usd),
      knownCostUsd: typeof o.known_cost_usd === 'number' ? o.known_cost_usd : null,
    })
  }
  return { rows, balance }
}

export const rowTokens = (r: Pick<SpendRow, 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'reasoning'>): number =>
  r.input + r.output + r.cacheRead + r.cacheWrite + r.reasoning

export function sumRows(rows: SpendRow[]): Totals {
  const t: Totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, tokens: 0, costUsd: 0 }
  for (const r of rows) {
    t.input += r.input
    t.output += r.output
    t.cacheRead += r.cacheRead
    t.cacheWrite += r.cacheWrite
    t.reasoning += r.reasoning
    t.costUsd += r.costUsd
  }
  t.tokens = rowTokens(t)
  return t
}

/** Months present, newest first. */
export function monthsOf(rows: SpendRow[]): string[] {
  return [...new Set(rows.map((r) => r.month))].sort().reverse()
}

export function sourcesOf(rows: SpendRow[]): string[] {
  return [...new Set(rows.map((r) => r.source))].sort()
}

export function filterRows(rows: SpendRow[], f: { month?: string; source?: string }): SpendRow[] {
  return rows.filter((r) => (!f.month || f.month === 'all' || r.month === f.month) && (!f.source || f.source === 'all' || r.source === f.source))
}

/** Last path segment of a project path (reckon reports cwd-like paths). */
export function projectLabel(p: string): string {
  if (!p) return '(no project)'
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? p
}

/** `anthropic/claude-opus-4.7` → `claude-opus-4.7`. */
export function modelLabel(m: string): string {
  const i = m.indexOf('/')
  return i >= 0 ? m.slice(i + 1) : m
}

const SOURCE_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  agy: 'Antigravity',
  pi: 'Pi',
  opencode: 'OpenCode',
  openrouter: 'OpenRouter',
}
export const sourceLabel = (s: string): string => SOURCE_NAMES[s] ?? s

export function labelFor(dim: GroupDim, key: string): string {
  return dim === 'source' ? sourceLabel(key) : dim === 'model' ? modelLabel(key) : projectLabel(key)
}

/** Group by one dimension, most expensive first (ties: most tokens). */
export function groupBy(rows: SpendRow[], dim: GroupDim): Group[] {
  const buckets = new Map<string, SpendRow[]>()
  for (const r of rows) {
    const k = r[dim]
    const list = buckets.get(k)
    if (list) list.push(r)
    else buckets.set(k, [r])
  }
  const total = sumRows(rows)
  const byCost = total.costUsd > 0
  return [...buckets.entries()]
    .map(([key, list]) => {
      const t = sumRows(list)
      const share = byCost ? t.costUsd / total.costUsd : total.tokens > 0 ? t.tokens / total.tokens : 0
      return { ...t, key, label: labelFor(dim, key), share }
    })
    .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens || a.label.localeCompare(b.label))
}

/** Per-month totals, oldest first (the history chart). */
export function monthlyTotals(rows: SpendRow[]): MonthTotal[] {
  const m = new Map<string, MonthTotal>()
  for (const r of rows) {
    const t = m.get(r.month) ?? { month: r.month, costUsd: 0, tokens: 0 }
    t.costUsd += r.costUsd
    t.tokens += rowTokens(r)
    m.set(r.month, t)
  }
  return [...m.values()].sort((a, b) => a.month.localeCompare(b.month))
}

export function currentMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

/** `2026-05` → `May 2026` (short: `May`). */
export function monthLabel(month: string, short = false): string {
  const [y, mo] = month.split('-').map(Number)
  if (!y || !mo) return month
  const name = new Date(y, mo - 1, 1).toLocaleString('en-US', { month: 'short' })
  return short ? name : `${name} ${y}`
}

export function formatUsd(n: number): string {
  if (n >= 1000) return `$${Math.round(n).toLocaleString('en-US')}`
  if (n >= 100) return `$${n.toFixed(0)}`
  if (n > 0 && n < 0.01) return '<$0.01'
  return `$${n.toFixed(2)}`
}

export function formatTokens(n: number): string {
  const a = Math.abs(n)
  if (a >= 1e9) return `${(n / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`
  if (a >= 1e3) return `${(n / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`
  return String(Math.round(n))
}

/** A failed run: is reckon simply not installed? */
export function isMissingBinary(message: string): boolean {
  return /not found on PATH|cannot find|No such file|os error 2/i.test(message)
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}
