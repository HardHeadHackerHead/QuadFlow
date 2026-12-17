/**
 * Where shown pages live (0.6): ONE app-wide place, the plugin's `pluginData` scope —
 *
 *   renders/<id>.html, <id>.meta.json, <id>.answer.json, <id>.waiting.json, <id>.feedback.json,
 *   <id>.data.json, <id>.v<n>.html                   (the same files as before, see live.ts)
 *   pins/<project key>.json                          the pins of one project (pins.ts)
 *
 * The page's meta records the project it was shown from (`projectRoot`, null outside any
 * project) and the folder the command ran in (`cwd`, e.g. a git worktree). Ids are globally unique
 * (time + random + slug), so every `quadflow show …` subcommand finds a page by id from any
 * folder, and the chat, galleries, pins and answers all read the same files.
 *
 * Pages shown by 0.5 live in `<project>/.quadflow/local/plugins/agent-chat/renders/` (the
 * `projectPluginLocal` scope): they are still read (and answered) there, as a fallback.
 * Pure and DOM-free (test/show-store.test.ts).
 */
import { RENDERS_DIR } from './detect.ts'

/** The fs scope of pages shown since 0.6. */
export const STORE_SCOPE = 'pluginData' as const
/** Folder of the per-project pin files inside `pluginData`. */
export const PINS_DIR = 'pins'

/** A project root compared and keyed the same way everywhere (slashes, case on Windows, `\\?\`). */
export function normRoot(p: string): string {
  let x = p.replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^[a-z]:(\/|$)/i.test(x)) x = x.toLowerCase()
  return x
}

/** Same project folder? */
export function sameProject(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return normRoot(a) === normRoot(b)
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** The pin file of a project in `pluginData` (`pins/<folder>-<hash>.json`; `pins/_none.json` outside any project). */
export function pinsRelPath(root: string | null | undefined): string {
  if (!root) return `${PINS_DIR}/_none.json`
  const n = normRoot(root)
  const base = (n.split('/').pop() ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)
  return `${PINS_DIR}/${base ? `${base}-` : ''}${fnv1a(n)}.json`
}

/** The 0.5 pin file (`projectPluginLocal`), read when a project has no pin file in `pluginData` yet. */
export const LEGACY_PINS_FILE = `${RENDERS_DIR}/pins.json`

/** Where a page was found (`projectRoot` only for the 0.5 `projectPluginLocal` fallback). */
export interface PageLoc {
  scope: 'pluginData' | 'projectPluginLocal'
  projectRoot: string | null
}

/** The commands an agent pastes to work with a shown page (they work from any folder). */
export function pageCommands(id: string): { answer: string; update: string; data: string } {
  return {
    answer: `quadflow show answer ${id}`,
    update: `quadflow show update ${id} page.html`,
    data: `quadflow show data ${id} data.json`,
  }
}

/** The short name of a project for notes ("QuadCode"). */
export const projectName = (root: string): string => root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || root

/**
 * "(page lives in <project>)" when the page belongs to another project than the one the command
 * runs in (or the command runs outside any project); null when it is this project's (or unknown).
 */
export function elsewhereNote(pageRoot: string | null | undefined, cliRoot: string | null | undefined): string | null {
  if (!pageRoot || sameProject(pageRoot, cliRoot)) return null
  return `(page lives in ${projectName(pageRoot)}: ${pageRoot})`
}

/** "no page …" with where it was looked for. */
export function notFoundMessage(id: string, looked: readonly string[]): string {
  return `no page ${id}; looked in ${looked.join(' and ')}. Check the id (the one \`quadflow show\` printed); pages are kept until removed from the gallery.`
}

/** Is `path` the folder `dir` or inside it? */
export function isInside(path: string, dir: string): boolean {
  const [p, d] = [normRoot(path), normRoot(dir)]
  return p === d || p.startsWith(d + '/')
}

/**
 * The project a command in `cwd` belongs to, given what the CLI resolved (`cliRoot`) and the
 * linked git worktree `cwd` is in (if any) with whether its main working tree is a QuadFlow
 * project. Same rule as the core of QuadFlow 2.8 (data-layer.md "Git worktrees"): a project at or
 * inside the worktree wins; else the main tree's project; else what the CLI found (an ancestor).
 */
export function worktreeAwareRoot(cliRoot: string | null, wt: { root: string; main: string } | null, mainIsProject: boolean): string | null {
  if (!wt || !mainIsProject) return cliRoot
  if (cliRoot && isInside(cliRoot, wt.root)) return cliRoot
  return wt.main
}

// ---- git worktrees (the CLI of QuadFlow 2.7 does not resolve them to their project) -------------

export interface WorktreeIo {
  /** The file's text, or null when it is missing or a folder. */
  readFile(path: string): string | null
  /** Does a folder exist? */
  isDir(path: string): boolean
}

const join = (a: string, b: string) => `${a.replace(/[\\/]+$/, '')}/${b}`
const parent = (p: string): string | null => {
  const n = p.replace(/[\\/]+$/, '')
  const i = Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\'))
  if (i < 0) return null
  const up = n.slice(0, i)
  return up === '' ? '/' : /^[a-zA-Z]:$/.test(up) ? `${up}/` : up
}
const isAbs = (p: string) => /^(?:[a-zA-Z]:[\\/]|[\\/])/.test(p)
/** Forward slashes, `.` and `..` resolved without touching the disk. */
function lexical(p: string): string {
  const abs = /^[\\/]/.test(p)
  const out: string[] = []
  for (const part of p.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return (abs ? '/' : '') + out.join('/')
}

/**
 * The main working tree of the git worktree containing `start`, or null (not in a linked worktree,
 * or it cannot be told). Reads `.git` files only — never runs git: a linked worktree's `.git` is a
 * file `gitdir: <repo>/.git/worktrees/<name>`, whose `commondir` names the shared `.git` folder;
 * the main working tree is that folder's parent.
 */
export function mainWorktree(start: string, io: WorktreeIo): string | null {
  return linkedWorktree(start, io)?.main ?? null
}

/** The linked git worktree containing `start` (`root`, the folder with the `.git` file) and its main working tree. */
export function linkedWorktree(start: string, io: WorktreeIo): { root: string; main: string } | null {
  for (let dir: string | null = start; dir; dir = parent(dir)) {
    const dotgit = join(dir, '.git')
    if (io.isDir(dotgit)) return null // the main working tree itself (or a plain repo)
    const text = io.readFile(dotgit)
    if (text !== null) {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(text)
      if (!m) return null
      const gitdir = lexical(isAbs(m[1]) ? m[1] : join(dir, m[1]))
      const common = io.readFile(join(gitdir, 'commondir'))?.trim()
      if (!common) return null
      const commonDir = lexical(isAbs(common) ? common : join(gitdir, common))
      const i = commonDir.lastIndexOf('/')
      // The shared folder must be `<main tree>/.git`: a bare repository or a custom layout gives up.
      if (i < 0 || commonDir.slice(i + 1) !== '.git') return null
      return { root: lexical(dir), main: commonDir.slice(0, i) || '/' }
    }
    if (parent(dir) === dir) break
  }
  return null
}
