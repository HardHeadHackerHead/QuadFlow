/**
 * The user's feedback on shown pages (👍 / 👎 and a note), kept by QuadFlow for whoever improves
 * the page system — never sent to the agent or into the chat. Pure and DOM-free (unit-tested in
 * `test/show-feedback.test.ts`).
 *
 * Stored twice, by the chat:
 *   - next to the render:  projectPluginLocal `renders/<id>.feedback.json` (when the chat can write there)
 *   - app-wide index:      pluginData `feedback/<project key>-<id>.json` (one file per page, no shared
 *                          file to race on), listed by `quadflow show feedback [--all]`
 * Both hold the same entry; the index entry names the project and the page's file, so the page can
 * be opened or copied into the test set later (`quadflow show feedback copy <id> <dir>`).
 */
import { isRenderId, RENDERS_DIR, slugify } from './detect.ts'

export type FeedbackRating = 'up' | 'down'

export interface FeedbackEntry {
  version: 1
  /** The render id. */
  id: string
  title: string
  rating: FeedbackRating
  note: string
  /** First rated, and last changed (ISO). */
  at: string
  updatedAt: string
  /** The project the page was shown in (null: unknown). */
  projectRoot: string | null
  /** Where the chat read the page: fs scope + path, and the absolute path the command printed. */
  render: { scope: string; rel: string }
  file: string | null
  /** Who showed it. */
  agent: { providerId: string | null; sessionId: string | null }
  /** The page's answer state when rated (none / draft / editing / submitted / declined). */
  answer: string
}

export const FEEDBACK_DIR = 'feedback'
export const MAX_NOTE = 2000

export const feedbackRelPath = (dir: string, id: string): string => `${dir || RENDERS_DIR}/${id}.feedback.json`

/** Short stable key of a project root (FNV-1a of the normalized path, 8 hex digits). */
export function projectKey(root: string | null | undefined): string {
  if (!root) return 'none'
  let p = root.replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^[a-z]:\//i.test(p)) p = p.toLowerCase()
  let h = 0x811c9dc5
  for (let i = 0; i < p.length; i++) {
    h ^= p.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}
export const indexRelPath = (root: string | null, id: string): string => `${FEEDBACK_DIR}/${projectKey(root)}-${id}.json`

/** A new or changed entry. `prev` keeps its first `at`. */
export function makeFeedback(
  prev: FeedbackEntry | null,
  o: Omit<FeedbackEntry, 'version' | 'at' | 'updatedAt' | 'note'> & { note?: string },
  now: Date = new Date(),
): FeedbackEntry {
  const iso = now.toISOString()
  return {
    version: 1,
    id: o.id,
    title: o.title.slice(0, 300),
    rating: o.rating,
    note: (o.note ?? prev?.note ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_NOTE),
    at: prev?.at ?? iso,
    updatedAt: iso,
    projectRoot: o.projectRoot,
    render: o.render,
    file: o.file,
    agent: o.agent,
    answer: o.answer,
  }
}

export function parseFeedback(text: string | null | undefined): FeedbackEntry | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as Partial<FeedbackEntry>
    if (!v || typeof v.id !== 'string' || !isRenderId(v.id) || (v.rating !== 'up' && v.rating !== 'down')) return null
    return {
      version: 1,
      id: v.id,
      title: typeof v.title === 'string' ? v.title : v.id,
      rating: v.rating,
      note: typeof v.note === 'string' ? v.note : '',
      at: typeof v.at === 'string' ? v.at : '',
      updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : typeof v.at === 'string' ? v.at : '',
      projectRoot: typeof v.projectRoot === 'string' ? v.projectRoot : null,
      render: v.render && typeof v.render.rel === 'string' ? { scope: String(v.render.scope ?? 'projectPluginLocal'), rel: v.render.rel } : { scope: 'projectPluginLocal', rel: `${RENDERS_DIR}/${v.id}.html` },
      file: typeof v.file === 'string' ? v.file : null,
      agent: { providerId: v.agent?.providerId ?? null, sessionId: v.agent?.sessionId ?? null },
      answer: typeof v.answer === 'string' ? v.answer : 'none',
    }
  } catch {
    return null
  }
}

export const entryText = (e: FeedbackEntry): string => JSON.stringify(e, null, 2) + '\n'

// ---- `quadflow show feedback` ---------------------------------------------------------------------

export interface FeedbackArgs {
  all: boolean
  rating: FeedbackRating | null
  limit: number
}
export type FeedbackCommand =
  | { kind: 'list'; args: FeedbackArgs }
  | { kind: 'copy'; id: string; dir: string }
  | { kind: 'help' }
  | { kind: 'error'; error: string }

export const FEEDBACK_USAGE = `Usage: quadflow show feedback [--all] [--bad | --good] [--limit <n>] [--json]
       quadflow show feedback copy <id> <dir>

What the user said about pages shown in Agent Chat (👍 / 👎 and a note), newest first: this
project's pages, or every project's with --all. Kept by QuadFlow for reviewing the page system;
the agent that showed a page is never told.

  copy <id> <dir>   copy the page and its feedback into <dir> (e.g. a test set):
                    <dir>/<slug>.html and <dir>/<slug>.feedback.json
`

export function parseFeedbackArgs(argv: string[]): FeedbackCommand {
  if (argv.includes('-h') || argv.includes('--help')) return { kind: 'help' }
  if (argv[0] === 'copy') {
    const rest = argv.slice(1).filter((a) => !a.startsWith('--'))
    if (rest.length !== 2) return { kind: 'error', error: 'copy needs <id> and <dir>' }
    if (!isRenderId(rest[0])) return { kind: 'error', error: `${rest[0]}: not a page id (as \`quadflow show feedback\` lists it)` }
    return { kind: 'copy', id: rest[0], dir: rest[1] }
  }
  const args: FeedbackArgs = { all: false, rating: null, limit: 50 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--all') args.all = true
    else if (a === '--bad') args.rating = 'down'
    else if (a === '--good') args.rating = 'up'
    else if (a === '--limit' || a.startsWith('--limit=')) {
      const v = a.includes('=') ? a.slice(8) : argv[++i]
      const n = Number(v)
      if (!Number.isInteger(n) || n < 1) return { kind: 'error', error: '--limit needs a whole number above 0' }
      args.limit = Math.min(n, 1000)
    } else return { kind: 'error', error: `unknown argument ${a}` }
  }
  return { kind: 'list', args }
}

const normRoot = (p: string | null) => (p ? p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : '')

/** Filter (project, rating) and sort newest first. */
export function selectFeedback(entries: readonly FeedbackEntry[], args: FeedbackArgs, projectRoot: string | null): FeedbackEntry[] {
  return entries
    .filter((e) => args.all || (projectRoot !== null && normRoot(e.projectRoot) === normRoot(projectRoot)))
    .filter((e) => !args.rating || e.rating === args.rating)
    .sort((a, b) => (b.updatedAt || b.at).localeCompare(a.updatedAt || a.at))
    .slice(0, args.limit)
}

/** `2026-12-16 16:31` in local time (`utc`: in UTC, for tests). */
export function feedbackTime(iso: string, utc = false): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16)
  const p = (n: number) => String(n).padStart(2, '0')
  const [y, mo, da, h, mi] = utc
    ? [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()]
    : [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]
  return `${y}-${p(mo)}-${p(da)} ${p(h)}:${p(mi)}`
}

export function formatFeedbackList(list: readonly FeedbackEntry[], o: { all: boolean; total: number; utc?: boolean }): string {
  if (!list.length) return o.all ? 'No feedback on shown pages yet.' : 'No feedback on pages shown in this project yet (--all: every project).'
  const lines = [`${list.length}${o.total > list.length ? ` of ${o.total}` : ''} page${list.length === 1 ? '' : 's'} with feedback, newest first:`, '']
  for (const e of list) {
    const when = feedbackTime(e.updatedAt || e.at, o.utc)
    lines.push(`${e.rating === 'up' ? '👍 good' : '👎 bad '}  ${when}  ${e.title}`)
    lines.push(`  id:   ${e.id}`)
    if (e.note) lines.push(...e.note.split('\n').map((l, i) => `  ${i ? '      ' : 'note: '}${l}`))
    if (o.all && e.projectRoot) lines.push(`  in:   ${e.projectRoot}`)
    if (e.file) lines.push(`  page: ${e.file}`)
    if (e.agent.providerId) lines.push(`  by:   ${e.agent.providerId}${e.agent.sessionId ? ` (session ${e.agent.sessionId})` : ''}`)
    lines.push('')
  }
  lines.push('Copy one into a test set: quadflow show feedback copy <id> <dir>')
  return lines.join('\n')
}

/** File names for `copy`: `<slug>.html` / `<slug>.feedback.json` (`taken` = names already in the folder). */
export function copyNames(e: FeedbackEntry, taken: ReadonlySet<string>): { html: string; json: string } {
  const base = `${e.rating === 'down' ? 'bad' : 'good'}-${slugify(e.title) || e.id}`.slice(0, 60)
  let stem = base
  for (let i = 2; taken.has(`${stem}.html`) || taken.has(`${stem}.feedback.json`); i++) stem = `${base}-${i}`
  return { html: `${stem}.html`, json: `${stem}.feedback.json` }
}
