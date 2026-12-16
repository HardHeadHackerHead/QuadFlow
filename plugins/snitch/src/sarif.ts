/**
 * SARIF 2.1.0 (an OASIS standard; Snitch's security skill can export its findings in it): the
 * findings of every run as a flat list — severity, rule, message, file and line. Pure, tested.
 * Unlike Snitch's Markdown reports, SARIF is a stable format, so this plugin reads it.
 */

export type SarifLevel = 'error' | 'warning' | 'note'
export const SARIF_LEVELS: SarifLevel[] = ['error', 'warning', 'note']

export interface SarifFinding {
  level: SarifLevel
  ruleId: string | null
  /** The rule's short name when the tool gives one. */
  ruleName: string | null
  message: string
  /** Project-relative (`/`-separated) when under the project, else as given. */
  path: string | null
  line: number | null
  column: number | null
  /** The rule's help (`help`, else `fullDescription`) when the tool gives it. */
  help: string | null
  helpUri: string | null
}

export interface SarifReport {
  tools: string[]
  findings: SarifFinding[]
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : null)

function level(v: unknown): SarifLevel | null {
  if (v === 'error' || v === 'warning' || v === 'note') return v
  if (v === 'none') return 'note'
  return null
}

/** `{0}`-style placeholders of a SARIF message string. */
function fill(text: string, args: unknown[]): string {
  return text.replace(/\{(\d+)\}/g, (m, i) => (typeof args[Number(i)] === 'string' ? (args[Number(i)] as string) : m))
}

function messageText(m: unknown, rule: Obj | null): string | null {
  const o = obj(m)
  if (!o) return null
  const direct = str(o.text) ?? str(o.markdown)
  if (direct) return fill(direct, arr(o.arguments))
  const id = str(o.id)
  if (id && rule) {
    const ms = obj(obj(rule.messageStrings)?.[id])
    const t = str(ms?.text) ?? str(ms?.markdown)
    if (t) return fill(t, arr(o.arguments))
  }
  return null
}

/** A file URI or path → project-relative when inside `projectRoot`, `/`-separated. */
export function sarifPath(uri: string, base: string | null, projectRoot?: string): string {
  let p = uri
  try {
    p = decodeURIComponent(p)
  } catch {
    /* keep it */
  }
  p = p.replace(/^file:\/\/\/?/i, '').replace(/\\/g, '/')
  // `file:///C:/x` → `C:/x`; `file:///home/x` → `home/x` (restored below).
  if (/^\/?[A-Za-z]:\//.test(p)) p = p.replace(/^\//, '')
  else if (/^file:/i.test(uri) && !p.startsWith('/')) p = '/' + p
  if (base && !/^([A-Za-z]:)?\//.test(p)) {
    const b = sarifPath(base, null).replace(/\/+$/, '')
    if (b) p = `${b}/${p.replace(/^\.\//, '')}`
  }
  if (projectRoot) {
    const root = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '')
    const insensitive = /^[A-Za-z]:\//.test(root)
    const a = insensitive ? p.toLowerCase() : p
    const r = insensitive ? root.toLowerCase() : root
    if (a.startsWith(r + '/')) p = p.slice(root.length + 1)
  }
  return p.replace(/^\.\//, '')
}

/** Parse a SARIF log; throws with a short reason when it is not one. */
export function parseSarif(text: string, projectRoot?: string): SarifReport {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    throw new Error('not valid JSON')
  }
  const runs = obj(doc)?.runs
  if (!Array.isArray(runs)) throw new Error('no SARIF runs in this file')
  const tools: string[] = []
  const findings: SarifFinding[] = []
  for (const r of runs) {
    const run = obj(r)
    if (!run) continue
    const driver = obj(obj(run.tool)?.driver)
    const tool = str(driver?.name)
    if (tool && !tools.includes(tool)) tools.push(tool)
    const rules = arr(driver?.rules).map(obj)
    const bases = obj(run.originalUriBaseIds)
    for (const x of arr(run.results)) {
      const res = obj(x)
      if (!res) continue
      const ruleId = str(res.ruleId) ?? str(obj(res.rule)?.id)
      const idx = num((res.ruleIndex as number) + 1)
      const rule = (idx ? rules[idx - 1] : null) ?? rules.find((ru) => ru && ruleId && ru.id === ruleId) ?? null
      const lvl =
        level(res.level) ??
        level(obj(rule?.defaultConfiguration)?.level) ??
        (res.kind && res.kind !== 'fail' ? 'note' : 'warning')
      const phys = obj(obj(arr(res.locations)[0])?.physicalLocation)
      const art = obj(phys?.artifactLocation)
      const uri = str(art?.uri)
      const baseId = str(art?.uriBaseId)
      const base = baseId ? str(obj(bases?.[baseId])?.uri) : null
      const region = obj(phys?.region)
      findings.push({
        level: lvl,
        ruleId,
        ruleName: str(rule?.name) ?? str(obj(rule?.shortDescription)?.text),
        message: messageText(res.message, rule) ?? str(obj(rule?.shortDescription)?.text) ?? '(no message)',
        path: uri ? sarifPath(uri, base, projectRoot) : null,
        line: num(region?.startLine),
        column: num(region?.startColumn),
        help: str(obj(rule?.help)?.text) ?? str(obj(rule?.help)?.markdown) ?? str(obj(rule?.fullDescription)?.text) ?? str(obj(rule?.fullDescription)?.markdown),
        helpUri: str(rule?.helpUri),
      })
    }
  }
  return { tools, findings }
}

/** Findings by severity (error, warning, note), each sorted by path and line. */
export function groupBySeverity(findings: SarifFinding[]): { level: SarifLevel; findings: SarifFinding[] }[] {
  return SARIF_LEVELS.map((level) => ({
    level,
    findings: findings
      .filter((f) => f.level === level)
      .sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0)),
  })).filter((g) => g.findings.length > 0)
}

/** `src/a.ts:42` */
export function locationText(f: Pick<SarifFinding, 'path' | 'line'>): string {
  if (!f.path) return '(no location)'
  return f.line ? `${f.path}:${f.line}` : f.path
}

/** Findings by file (findings without a location last), each sorted by severity then line. */
export function groupByFile(findings: SarifFinding[]): { path: string | null; findings: SarifFinding[] }[] {
  const byPath = new Map<string | null, SarifFinding[]>()
  for (const f of findings) {
    const list = byPath.get(f.path) ?? []
    list.push(f)
    byPath.set(f.path, list)
  }
  const rank = (l: SarifLevel) => SARIF_LEVELS.indexOf(l)
  return [...byPath.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([path, list]) => ({ path, findings: list.sort((a, b) => rank(a.level) - rank(b.level) || (a.line ?? 0) - (b.line ?? 0)) }))
}

/** How many findings of each severity. */
export function countByLevel(findings: SarifFinding[]): Record<SarifLevel, number> {
  const c: Record<SarifLevel, number> = { error: 0, warning: 0, note: 0 }
  for (const f of findings) c[f.level]++
  return c
}

/** A finding whose rule, message, location or help contains every word of `query` (any case). */
export function matchesQuery(f: SarifFinding, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = [f.ruleId, f.ruleName, f.message, locationText(f), f.help].filter(Boolean).join(' ').toLowerCase()
  return words.every((w) => hay.includes(w))
}
