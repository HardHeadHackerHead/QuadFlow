/**
 * Live pages: `quadflow show update <id> <file.html>` replaces a shown page in place and
 * `quadflow show data <id> <file.json | json>` pushes data to it without a reload. Pure and
 * DOM-free (unit-tested in `test/show-live.test.ts`).
 *
 *   renders/<id>.html          the page (the latest revision)
 *   renders/<id>.meta.json     { id, title, createdAt, updatedAt, revision }     written by the CLI
 *   renders/<id>.v<n>.html     an earlier revision (the last KEEP_VERSIONS are kept)
 *   renders/<id>.data.json     { revision, updatedAt, data }                    written by `show data`
 *
 * A page shown before live pages existed has no meta file: it is revision 1. Answers keep the
 * page revision they were given on (`pageRevision`), so an answer to an older revision stays valid
 * and `show answer` says that the page changed since.
 */
import { RENDERS_DIR } from './detect.ts'

export const metaRelPath = (id: string): string => `${RENDERS_DIR}/${id}.meta.json`
export const dataRelPath = (id: string): string => `${RENDERS_DIR}/${id}.data.json`
export const versionRelPath = (id: string, revision: number): string => `${RENDERS_DIR}/${id}.v${revision}.html`

/** Earlier revisions kept next to a page. */
export const KEEP_VERSIONS = 5
/** Largest data document (serialized). */
export const MAX_DATA_BYTES = 1024 * 1024

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// ---- meta --------------------------------------------------------------------------------------

export interface PageMeta {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  revision: number
}

export function parseMeta(text: string | null | undefined): PageMeta | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as unknown
    if (!isObj(v) || typeof v.id !== 'string' || typeof v.revision !== 'number' || !Number.isFinite(v.revision) || v.revision < 1) return null
    return {
      id: v.id,
      title: typeof v.title === 'string' ? v.title : v.id,
      createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
      updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '',
      revision: Math.floor(v.revision),
    }
  } catch {
    return null
  }
}

/** The meta of a newly shown page. */
export const newMeta = (id: string, title: string, now: Date = new Date()): PageMeta => ({ id, title, createdAt: now.toISOString(), updatedAt: now.toISOString(), revision: 1 })

/** The meta after an update (`prev` null: a page shown before live pages, revision 1). */
export function nextMeta(prev: PageMeta | null, id: string, title: string, now: Date = new Date(), createdAt?: string): PageMeta {
  return { id, title, createdAt: prev?.createdAt || createdAt || now.toISOString(), updatedAt: now.toISOString(), revision: (prev?.revision ?? 1) + 1 }
}

export const metaText = (m: PageMeta): string => JSON.stringify(m, null, 2) + '\n'

/** Revisions to delete after saving `revision - 1` as a version (older than the kept ones). */
export function prunableVersions(revision: number, keep = KEEP_VERSIONS): number[] {
  const out: number[] = []
  for (let r = revision - 1 - keep; r >= 1 && out.length < 3; r--) out.push(r)
  return out
}

/** The created time of a render from its id (`20261215-143012-…`, local time), or null. */
export function idTime(id: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/.exec(id)
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
  return Number.isNaN(d.getTime()) ? null : d
}

// ---- data --------------------------------------------------------------------------------------

export interface DataFile {
  revision: number
  updatedAt: string
  data: unknown
}

export function parseDataFile(text: string | null | undefined): DataFile | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as unknown
    if (!isObj(v) || typeof v.revision !== 'number' || !Number.isFinite(v.revision)) return null
    return { revision: v.revision, updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '', data: v.data ?? null }
  } catch {
    return null
  }
}

export type DataResult = { ok: true; file: DataFile; text: string } | { ok: false; error: string }

/**
 * The data file after a push: `replace` sets `data`; otherwise an object's top-level keys are
 * merged into the current object (a key set to null is removed) and anything else replaces it.
 */
export function nextData(prev: DataFile | null, data: unknown, o: { replace?: boolean } = {}, now: Date = new Date()): DataResult {
  let value: unknown = data
  if (!o.replace && isObj(data) && isObj(prev?.data)) {
    const merged: Record<string, unknown> = { ...(prev!.data as Record<string, unknown>) }
    for (const [k, v] of Object.entries(data)) {
      if (v === null) delete merged[k]
      else merged[k] = v
    }
    value = merged
  }
  const text = JSON.stringify({ revision: (prev?.revision ?? 0) + 1, updatedAt: now.toISOString(), data: value ?? null }, null, 2) + '\n'
  const size = new TextEncoder().encode(text).length
  if (size > MAX_DATA_BYTES) return { ok: false, error: `the data is too large (${Math.ceil(size / 1024)} KB; at most ${MAX_DATA_BYTES / 1024} KB)` }
  return { ok: true, file: JSON.parse(text) as DataFile, text }
}

/** A dotted path into data: `tests.passed`, `rows.0.name`. Empty path = the whole value. */
export function dataAt(data: unknown, path: string): unknown {
  if (!path) return data
  let cur: unknown = data
  for (const k of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[k]
  }
  return cur
}

// ---- the commands' arguments -------------------------------------------------------------------

export const UPDATE_USAGE = `Usage: quadflow show update <id> <file.html> [--title <title>] [--json]

Replace a page shown with \`quadflow show\` in place: the chat (and any popped-out copy) shows the
new version without losing the user's answer, draft, scroll position or step. Checked like
\`quadflow show\`. The previous version is kept (the last ${KEEP_VERSIONS}).
`

export const DATA_USAGE = `Usage: quadflow show data <id> <file.json | json> [--replace] [--json]

Push data to a shown page without reloading it: the page gets a \`qf:data\` event and \`qf.data\`;
kit components with data-from="<key>" and elements with data-qf-text="<key>" update themselves.
An object is merged into the current data (top-level keys; a key set to null is removed);
--replace replaces it. JSON may be given inline: quadflow show data <id> '{"passed": 12}'
`

export interface UpdateArgs {
  id: string
  file: string
  title: string | null
}
export interface DataArgs {
  id: string
  /** A file path, or null when `json` was given inline. */
  file: string | null
  json: string | null
  replace: boolean
}
export type ArgsResult<T> = { ok: true; args: T } | { ok: false; help: true } | { ok: false; help: false; error: string }

/** `show update <id> <file.html> [--title <t>]`. */
export function parseUpdateArgs(argv: string[]): ArgsResult<UpdateArgs> {
  const pos: string[] = []
  let title: string | null = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') return { ok: false, help: true }
    if (a === '--title' || a === '-t') {
      const v = argv[++i]
      if (v === undefined) return { ok: false, help: false, error: `${a} needs a value` }
      title = v
    } else if (a.startsWith('--title=')) title = a.slice('--title='.length)
    else if (a.startsWith('-') && a.length > 1) return { ok: false, help: false, error: `unknown option ${a}` }
    else pos.push(a)
  }
  if (pos.length === 0) return { ok: false, help: false, error: 'missing <id> (the id `quadflow show` printed)' }
  if (pos.length === 1) return { ok: false, help: false, error: 'missing <file.html> (the new version of the page)' }
  if (pos.length > 2) return { ok: false, help: false, error: 'update takes one <id> and one <file.html>' }
  const t = title?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? null
  return { ok: true, args: { id: pos[0], file: pos[1], title: t || null } }
}

/** `show data <id> <file.json | json> [--replace]`. Inline JSON starts with `{`, `[` or `"`. */
export function parseDataArgs(argv: string[]): ArgsResult<DataArgs> {
  const pos: string[] = []
  let replace = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') return { ok: false, help: true }
    if (a === '--replace') replace = true
    else if (a === '-') return { ok: false, help: false, error: 'reading data from stdin is not supported; write it to a .json file, or pass it inline as one argument' }
    else if (a.startsWith('--') && a.length > 2) return { ok: false, help: false, error: `unknown option ${a}` }
    else pos.push(a)
  }
  if (pos.length === 0) return { ok: false, help: false, error: 'missing <id> (the id `quadflow show` printed)' }
  if (pos.length === 1) return { ok: false, help: false, error: 'missing the data: a .json file or inline JSON' }
  if (pos.length > 2) return { ok: false, help: false, error: 'data takes one <id> and one <file.json | json> (quote inline JSON as one argument)' }
  const v = pos[1]
  const inline = /^\s*[[{"]/.test(v) || /^\s*(?:-?\d|true$|false$|null$)/.test(v)
  return { ok: true, args: { id: pos[0], file: inline ? null : v, json: inline ? v : null, replace } }
}

/** "Live · updated 3s ago": how long ago `iso` was, short. */
export function liveAgo(iso: string | number | null | undefined, now: number = Date.now()): string {
  const t = typeof iso === 'number' ? iso : iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 5) return 'just now'
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}
