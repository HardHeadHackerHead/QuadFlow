/**
 * Answers to pages shown with `quadflow show` (pure and DOM-free; unit-tested in
 * `test/show-answer.test.ts`). A page can collect input; the chat saves it next to the render and
 * the agent reads it only through `quadflow show answer <id>` — nothing is sent to the agent.
 *
 *   renders/<id>.answer.json   { status, revision, updatedAt, data, final? }   written by the chat
 *   renders/<id>.waiting.json  { id, title, pid, startedAt, expiresAt }      written by `show answer --wait`
 *
 * `status`: `draft` (saved while typing, not submitted), `submitted`, `declined` (the user
 * skipped it). `revision` grows by one per save. While the user edits an answer they had already
 * submitted, the file is a `draft` that keeps the submitted one in `final` (the agent still gets
 * that until the new one is submitted).
 */
import { RENDERS_DIR } from './detect.ts'

export type AnswerStatus = 'draft' | 'submitted' | 'declined'

export interface FinalAnswer {
  status: 'submitted' | 'declined'
  revision: number
  updatedAt: string
  data: unknown
}

export interface AnswerFile {
  status: AnswerStatus
  revision: number
  updatedAt: string
  data: unknown
  /** The submitted / declined answer a newer draft is editing. */
  final?: FinalAnswer
  /** The page's revision (`show update`) the answer was given on; absent = revision 1. */
  pageRevision?: number
}

/** Largest answer (serialized `data`). */
export const MAX_ANSWER_BYTES = 1024 * 1024
/** Longest `--wait`. */
export const MAX_WAIT_SECONDS = 600
/** How often `--wait` reads the answer file. */
export const WAIT_POLL_MS = 500
/** A waiting marker outlives its `--wait` by this much at most (a killed command leaves one behind). */
export const WAIT_GRACE_MS = 15_000

export const answerRelPath = (id: string): string => `${RENDERS_DIR}/${id}.answer.json`
export const waitingRelPath = (id: string): string => `${RENDERS_DIR}/${id}.waiting.json`

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const STATUSES: AnswerStatus[] = ['draft', 'submitted', 'declined']

function readFinal(v: unknown): FinalAnswer | undefined {
  if (!isObj(v) || (v.status !== 'submitted' && v.status !== 'declined') || typeof v.revision !== 'number') return undefined
  return { status: v.status, revision: v.revision, updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '', data: v.data ?? null }
}

/** The answer file, or null when `text` is not one. */
export function parseAnswerFile(text: string | null | undefined): AnswerFile | null {
  if (!text) return null
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(v) || !STATUSES.includes(v.status as AnswerStatus) || typeof v.revision !== 'number' || !Number.isFinite(v.revision)) return null
  const f: AnswerFile = { status: v.status as AnswerStatus, revision: v.revision, updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '', data: v.data ?? null }
  const final = f.status === 'draft' ? readFinal(v.final) : undefined
  if (final) f.final = final
  if (typeof v.pageRevision === 'number' && Number.isFinite(v.pageRevision) && v.pageRevision > 1) f.pageRevision = v.pageRevision
  return f
}

/** UTF-8 size of a string. */
export const byteLength = (s: string): number => new TextEncoder().encode(s).length

export type SaveResult = { ok: true; file: AnswerFile; text: string } | { ok: false; error: string }

/**
 * The file after saving `data` as `status` over `prev`. A draft over a submitted / declined
 * answer keeps that one in `final`; a submit or skip drops `final`.
 */
export function nextAnswer(prev: AnswerFile | null, status: AnswerStatus, data: unknown, now: Date = new Date(), pageRevision = 1): SaveResult {
  let json: string
  try {
    json = JSON.stringify(data === undefined ? null : data)
  } catch (e) {
    return { ok: false, error: `The answer can’t be saved: ${(e as Error).message}` }
  }
  const size = byteLength(json)
  if (size > MAX_ANSWER_BYTES) {
    return { ok: false, error: `The answer is too large to save (${Math.ceil(size / 1024)} KB; at most ${MAX_ANSWER_BYTES / 1024 / 1024} MB).` }
  }
  const file: AnswerFile = { status, revision: (prev?.revision ?? 0) + 1, updatedAt: now.toISOString(), data: JSON.parse(json) as unknown }
  if (status === 'draft') {
    const final = prev && prev.status !== 'draft' ? { status: prev.status, revision: prev.revision, updatedAt: prev.updatedAt, data: prev.data } : prev?.final
    if (final) file.final = final as FinalAnswer
  }
  if (pageRevision > 1) file.pageRevision = pageRevision
  return { ok: true, file, text: JSON.stringify(file, null, 2) + '\n' }
}

/** What the chat shows for an answer. */
export type AnswerState = 'none' | 'draft' | 'editing' | 'submitted' | 'declined'

export function answerState(f: AnswerFile | null): AnswerState {
  if (!f) return 'none'
  if (f.status === 'draft') return f.final ? 'editing' : 'draft'
  return f.status
}

// ---- the waiting marker -------------------------------------------------------------------------

export interface WaitingMarker {
  id: string
  title: string
  pid: number
  startedAt: number
  expiresAt: number
  /** The command also set a project attention item (API 1.11) that ends with its process. */
  attention?: boolean
}

export function parseWaiting(text: string | null | undefined): WaitingMarker | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as unknown
    if (!isObj(v) || typeof v.pid !== 'number' || typeof v.expiresAt !== 'number') return null
    return {
      id: typeof v.id === 'string' ? v.id : '',
      title: typeof v.title === 'string' ? v.title : '',
      pid: v.pid,
      startedAt: typeof v.startedAt === 'number' ? v.startedAt : 0,
      expiresAt: v.expiresAt,
      ...(v.attention === true ? { attention: true } : {}),
    }
  } catch {
    return null
  }
}

/** The marker `show answer --wait <seconds>` writes. */
export function waitingMarker(id: string, title: string, pid: number, seconds: number, now = Date.now()): WaitingMarker {
  return { id, title, pid, startedAt: now, expiresAt: now + seconds * 1000 + WAIT_GRACE_MS }
}

/**
 * Is an agent still waiting? A marker is stale once past its expiry or when its process is gone
 * (`alive(pid)`: true / false, or undefined when the reader cannot tell — then expiry decides).
 */
export function isWaitingLive(m: WaitingMarker | null, now: number, alive?: (pid: number) => boolean | undefined): boolean {
  if (!m || m.expiresAt <= now) return false
  return alive?.(m.pid) !== false
}

// ---- `quadflow show answer <id> [--wait <s>] [--draft]` ----------------------------------------

export interface AnswerArgs {
  id: string
  /** Seconds to wait for a submitted / skipped answer; null = do not wait. */
  wait: number | null
  /** The request was above {@link MAX_WAIT_SECONDS} and was capped. */
  waitCapped: boolean
  /** Also show a draft that was not submitted. */
  draft: boolean
}
export type AnswerArgsResult = { ok: true; args: AnswerArgs } | { ok: false; help: true } | { ok: false; help: false; error: string }

export const ANSWER_USAGE = `Usage: quadflow show answer <id> [--wait <seconds>] [--draft] [--json]

Print the user's answer to a page shown with \`quadflow show\` (<id> is the id it printed).
  --wait <seconds>  wait until the user submits or skips it (at most ${MAX_WAIT_SECONDS})
  --draft           also print an answer saved as a draft (not submitted yet)
Exit code 0: answered (submitted or skipped); 3: no answer yet (or no such page).
`

export function parseAnswerArgs(argv: string[]): AnswerArgsResult {
  let id: string | null = null
  let wait: number | null = null
  let waitCapped = false
  let draft = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') return { ok: false, help: true }
    if (a === '--draft') draft = true
    else if (a === '--wait' || a.startsWith('--wait=')) {
      const v = a === '--wait' ? argv[++i] : a.slice('--wait='.length)
      if (v === undefined) return { ok: false, help: false, error: '--wait needs a number of seconds' }
      const n = Number(v)
      if (!/^\d+(\.\d+)?$/.test(v) || !Number.isFinite(n)) return { ok: false, help: false, error: `--wait: ${JSON.stringify(v)} is not a number of seconds` }
      if (n > MAX_WAIT_SECONDS) waitCapped = true
      wait = Math.min(n, MAX_WAIT_SECONDS)
    } else if (a.startsWith('-') && a.length > 1) return { ok: false, help: false, error: `unknown option ${a}` }
    else if (id === null) id = a
    else return { ok: false, help: false, error: 'only one page id at a time' }
  }
  if (id === null) return { ok: false, help: false, error: 'missing <id> (the id `quadflow show` printed)' }
  return { ok: true, args: { id, wait, waitCapped, draft } }
}

/** What `show answer` reports (the `data` of its `--json` output). */
export interface AnswerReport {
  id: string
  title: string
  /** Submitted or skipped. */
  answered: boolean
  status: 'submitted' | 'declined' | 'draft' | 'none'
  revision: number | null
  updatedAt: string | null
  /** The answer (submitted only). */
  data?: unknown
  /** The user is changing an answer they submitted: a newer draft exists. */
  editing?: boolean
  /** With `--draft`: the draft that was not submitted. */
  draft?: { revision: number; updatedAt: string; data: unknown }
  /** The page revision the answer was given on (when the page was updated: `show update`). */
  pageRevision?: number
  /** The page's current revision, when it is newer than `pageRevision`. */
  pageNow?: number
  /** `--wait` ended without an answer. */
  timedOut?: boolean
  waitedSeconds?: number
}

export function answerReport(id: string, title: string, f: AnswerFile | null, o: { draft?: boolean; pageRevision?: number } = {}): AnswerReport {
  const r: AnswerReport = { id, title, answered: false, status: 'none', revision: null, updatedAt: null }
  if (!f) return r
  const given = f.pageRevision ?? 1
  if (given > 1 || (o.pageRevision ?? 1) > 1) r.pageRevision = given
  if ((o.pageRevision ?? 1) > given) r.pageNow = o.pageRevision
  const final: FinalAnswer | null = f.status === 'draft' ? (f.final ?? null) : { status: f.status, revision: f.revision, updatedAt: f.updatedAt, data: f.data }
  if (final) {
    r.answered = true
    r.status = final.status
    r.revision = final.revision
    r.updatedAt = final.updatedAt
    if (final.status === 'submitted') r.data = final.data
    if (f.status === 'draft') r.editing = true
  } else {
    r.status = 'draft'
    r.revision = f.revision
    r.updatedAt = f.updatedAt
  }
  if (o.draft && f.status === 'draft') r.draft = { revision: f.revision, updatedAt: f.updatedAt, data: f.data }
  return r
}

/** The human output of `show answer`. */
export function formatAnswerReport(r: AnswerReport): string {
  const name = `"${r.title}" (${r.id})`
  const lines: string[] = []
  if (r.status === 'submitted') {
    lines.push(`Answer to ${name}, revision ${r.revision}, ${r.updatedAt}:`)
    lines.push(JSON.stringify(r.data ?? null, null, 2))
    if (r.editing) lines.push('(The user is changing this answer; a newer draft is not submitted yet.)')
  } else if (r.status === 'declined') {
    lines.push(`The user skipped ${name} without answering (revision ${r.revision}, ${r.updatedAt}).`)
    if (r.editing) lines.push('(The user is now answering it after all; the answer is not submitted yet.)')
  } else if (r.timedOut) {
    lines.push(`No answer to ${name} after ${r.waitedSeconds} s.`)
    lines.push(`Do not wait again: end your turn and tell the user to answer the page in Agent Chat; read it with \`quadflow show answer ${r.id}\` when they say they did.`)
  } else {
    lines.push(`No answer to ${name} yet.`)
  }
  if (r.answered && r.pageNow) lines.push(`(Given on revision ${r.pageRevision} of the page; it was updated since and is now at revision ${r.pageNow}.)`)
  if (!r.answered && r.status === 'draft' && !r.draft) lines.push('A draft is saved but not submitted (add --draft to see it).')
  if (r.draft) {
    lines.push(`Draft (not submitted), revision ${r.draft.revision}, ${r.draft.updatedAt}:`)
    lines.push(JSON.stringify(r.draft.data ?? null, null, 2))
  }
  return lines.join('\n')
}

/** Exit code of `show answer`: 0 answered (submitted or skipped), 3 no answer yet. */
export const answerExitCode = (r: AnswerReport): number => (r.answered ? 0 : 3)

/**
 * Poll `read` until the answer is submitted or skipped, or `timeoutMs` passed. Returns the last
 * file read and whether it timed out. `sleep` / `now` are injectable for tests.
 */
export async function waitForAnswer(o: {
  read: () => Promise<AnswerFile | null>
  timeoutMs: number
  pollMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** false once whoever started the wait is gone (its shell was killed): stop waiting. */
  alive?: () => boolean
}): Promise<{ file: AnswerFile | null; timedOut: boolean; abandoned?: boolean }> {
  const now = o.now ?? Date.now
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const poll = o.pollMs ?? WAIT_POLL_MS
  const end = now() + o.timeoutMs
  for (;;) {
    const f = await o.read()
    // A draft (also one editing a submitted answer) is not an answer yet: keep waiting.
    if (f && f.status !== 'draft') return { file: f, timedOut: false }
    if (o.alive && !o.alive()) return { file: f, timedOut: false, abandoned: true }
    const left = end - now()
    if (left <= 0) return { file: f, timedOut: true }
    await sleep(Math.min(poll, left))
  }
}

/** The agent the CLI runs under, from its environment (for "Claude in <project> is waiting…"). */
export function agentName(env: Record<string, string | undefined>): string {
  if (env.CLAUDECODE === '1' || env.CLAUDE_CODE_ENTRYPOINT) return 'Claude'
  if (Object.keys(env).some((k) => k.startsWith('CODEX_'))) return 'Codex'
  return 'An agent'
}

/** The line the chat puts into the composer after a submit nobody waits for. */
export const tellAgentText = (title: string, id: string): string => `I answered "${title}" (show ${id})`

// ---- where the chat reads and writes a render's answer -----------------------------------------

export interface AnswerLocation {
  /** fs scope of the answer / waiting files (next to the render). */
  scope: 'pluginData' | 'projectPluginLocal' | 'home'
  /** Their folder inside the scope. */
  dir: string
  /** `projectPluginLocal` of this project (API 1.11 `projectRoot`); null = the active project. */
  projectRoot: string | null
  /** Hosts before API 1.11 write to the active project only: writes wait while another one is open. */
  guardRoot: string | null
  /** Why answers cannot be saved here, or null. */
  readOnly: string | null
}

const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')
const DATA_DIR_RE = /^(.*?)[\\/]\.quadflow(?:-dev)?[\\/]local[\\/]plugins[\\/]agent-chat[\\/](.+)[\\/][^\\/]+$/i

/**
 * Where the answer of a render lives: next to wherever the render was read from (`loaded`). A
 * render read through the home scope belongs to another QuadFlow project (an agent in a worktree
 * with its own data folder): with API 1.11 the chat writes there through `projectRoot`; older hosts
 * cannot (no home write permission), so answers are read-only.
 */
export function answerLocation(
  file: string | null,
  loaded: { scope: string; rel: string },
  env: { projectRoot: string | null },
  supportsProjectRoot: boolean,
): AnswerLocation {
  // The app-wide page store (0.6): the same files from every project, no project needed.
  if (loaded.scope === 'pluginData') return { scope: 'pluginData', dir: dirOf(loaded.rel) || RENDERS_DIR, projectRoot: null, guardRoot: null, readOnly: null }
  if (loaded.scope === 'home') {
    const m = file ? DATA_DIR_RE.exec(file) : null
    if (m && supportsProjectRoot) return { scope: 'projectPluginLocal', dir: m[2].replace(/\\/g, '/'), projectRoot: m[1], guardRoot: null, readOnly: null }
    return {
      scope: 'home',
      dir: dirOf(loaded.rel),
      projectRoot: null,
      guardRoot: null,
      readOnly: 'This page belongs to another QuadFlow project (a worktree); answering it needs a newer QuadFlow (plugin API 1.11).',
    }
  }
  return {
    scope: 'projectPluginLocal',
    dir: dirOf(loaded.rel) || RENDERS_DIR,
    projectRoot: supportsProjectRoot ? env.projectRoot : null,
    guardRoot: supportsProjectRoot ? null : env.projectRoot,
    readOnly: null,
  }
}

/** Same folder? (Windows paths compare case-insensitively, either slash.) */
export function sameRoot(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const n = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const [x, y] = [n(a), n(b)]
  return /^[a-z]:\//i.test(x) || /^[a-z]:\//i.test(y) ? x.toLowerCase() === y.toLowerCase() : x === y
}

/** Is the plugin API at least `want` (`1.11`)? */
export function apiAtLeast(version: string | undefined, want: string): boolean {
  const p = (v: string) => v.split('.').map((x) => parseInt(x, 10) || 0)
  const [a, b] = [p(version ?? '0'), p(want)]
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return true
}
