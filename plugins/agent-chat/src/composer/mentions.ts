/**
 * `@` file mentions: where the menu opens, how files are ranked, what is skipped when listing the
 * project, and how a path is written into the message. Pure (unit-tested).
 *
 * Claude Code reads `@path` in a prompt (relative to its working directory, or absolute) and
 * attaches the file or lists the folder. Codex sends the text as typed and the model reads the
 * path with its tools — either way the agent gets the path.
 */

/** The `@` word the caret is in: where it starts and what follows the `@`. Null: no menu. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  let i = caret - 1
  while (i >= 0 && !/\s/.test(text[i]) && text[i] !== '@') i--
  if (i < 0 || text[i] !== '@') return null
  // At a word boundary only (not `name@example.com`).
  if (i > 0 && !/\s/.test(text[i - 1])) return null
  const query = text.slice(i + 1, caret)
  if (query.startsWith('"')) return null
  return { start: i, query }
}

/** Folders never listed (build output, dependencies, VCS and tool state). */
export const SKIP_DIRS: ReadonlySet<string> = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'bower_components',
  'target',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.parcel-cache',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.tox',
  '.gradle',
  '.idea',
  '.vs',
  'obj',
  '.quadflow',
  '.quadflow-dev',
  '.quadflow-v1-backup',
  '.claude-worktrees',
])

/**
 * The cheap part of a `.gitignore`: plain names (no wildcards, no negation), which are skipped as
 * folders wherever they appear (`/name` only at the root). Wildcard rules are ignored on purpose —
 * a listing that shows a little too much is better than one that hides files.
 */
export function gitignoreDirs(text: string): { anywhere: Set<string>; root: Set<string> } {
  const anywhere = new Set<string>()
  const root = new Set<string>()
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const l = raw.trim()
    if (!l || l.startsWith('#') || l.startsWith('!') || /[*?[\]]/.test(l)) continue
    const name = l.replace(/\/+$/, '')
    if (name.startsWith('/')) {
      const n = name.slice(1)
      if (n && !n.includes('/')) root.add(n)
    } else if (name && !name.includes('/')) anywhere.add(name)
  }
  return { anywhere, root }
}

/** Should the folder `name` at `parent` (`''` = project root) be skipped? */
export function skipDir(name: string, parent: string, ignore?: { anywhere: Set<string>; root: Set<string> }): boolean {
  if (SKIP_DIRS.has(name)) return true
  if (!ignore) return false
  return ignore.anywhere.has(name) || (parent === '' && ignore.root.has(name))
}

/** Subsequence match of `q` in `s` with a score (higher is better), or -1. Case-insensitive. */
function fuzzy(q: string, s: string): number {
  let score = 0
  let qi = 0
  let run = 0
  let prev = -2
  const ls = s.toLowerCase()
  for (let i = 0; i < ls.length && qi < q.length; i++) {
    if (ls[i] !== q[qi]) continue
    run = i === prev + 1 ? run + 1 : 0
    score += 1 + run * 2
    // Start of a path segment or word.
    if (i === 0 || /[/\\_.\- ]/.test(s[i - 1]) || (s[i] !== ls[i] && s[i - 1] === ls[i - 1])) score += 3
    prev = i
    qi++
  }
  return qi === q.length ? score : -1
}

/**
 * Paths matching `query`, best first: a basename match beats a path match, shorter paths win ties.
 * `boost` raises paths the session touched (edited files, earlier mentions). Folders end with `/`.
 */
export function rankPaths(query: string, paths: readonly string[], boost?: ReadonlyMap<string, number>, limit = 8): string[] {
  const q = query.trim().toLowerCase().replace(/\\/g, '/')
  const out: { p: string; s: number }[] = []
  for (const p of paths) {
    const bonus = boost?.get(p) ?? 0
    if (!q) {
      if (bonus > 0) out.push({ p, s: bonus * 10 })
      continue
    }
    const trimmed = p.endsWith('/') ? p.slice(0, -1) : p
    const slash = trimmed.lastIndexOf('/')
    const base = trimmed.slice(slash + 1)
    const lp = p.toLowerCase()
    let s: number
    if (q.includes('/')) {
      s = lp.startsWith(q) ? 200 : lp.includes(q) ? 150 : fuzzy(q, p)
    } else {
      const lb = base.toLowerCase()
      s = lb === q ? 300 : lb.startsWith(q) ? 250 : lb.includes(q) ? 180 : fuzzy(q, base)
      if (s < 0) {
        const f = fuzzy(q, p)
        s = f < 0 ? -1 : f / 2
      }
    }
    if (s < 0) continue
    // Ties: the shorter name, then the shorter path.
    out.push({ p, s: s + bonus * 10 - base.length / 50 - p.length / 100 })
  }
  out.sort((a, b) => b.s - a.s || a.p.length - b.p.length || a.p.localeCompare(b.p))
  return out.slice(0, limit).map((x) => x.p)
}

/** How a path goes into the message: `@path`, or a quoted path when it has spaces (no `@` then). */
export function mentionToken(path: string): string {
  const p = path.replace(/\\/g, '/')
  return /\s/.test(p) ? `"${p}"` : `@${p}`
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

/**
 * A project-relative path (`/`-separated, from the project root) as the agent in `cwd` should see
 * it: relative to `cwd` when the file is below it, else absolute (rebuilt from `root`).
 */
export function pathForAgent(rel: string, root: string, cwd: string): string {
  const r = norm(root)
  const c = norm(cwd)
  const abs = `${r}/${rel}`
  if (c.toLowerCase() === r.toLowerCase()) return rel
  if (abs.toLowerCase().startsWith(c.toLowerCase() + '/')) return abs.slice(c.length + 1)
  return abs
}

/** An absolute path (picked file) as the agent in `cwd` should see it: relative when below `cwd`. */
export function absForAgent(abs: string, cwd: string): string {
  const a = abs.replace(/\\/g, '/')
  const c = norm(cwd)
  if (c && a.toLowerCase().startsWith(c.toLowerCase() + '/')) return a.slice(c.length + 1)
  return a
}

/** Files the transcript shows the agent editing or writing (project-relative when under `root`), newest last. */
export function touchedFiles(items: readonly { kind: string; name?: string; input?: Record<string, unknown> }[], root: string): string[] {
  const r = norm(root).toLowerCase()
  const out: string[] = []
  for (const it of items) {
    if (it.kind !== 'tool' || !it.input) continue
    if (!['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Read'].includes(it.name ?? '')) continue
    const f = it.input.file_path ?? it.input.notebook_path
    if (typeof f !== 'string') continue
    const p = f.replace(/\\/g, '/')
    if (p.toLowerCase().startsWith(r + '/')) out.push(p.slice(r.length + 1))
  }
  return out
}

/** Image files the composer shows as thumbnails (Claude Code attaches a pasted image path). */
export const IMAGE_EXTS: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])

export function extOf(path: string): string {
  const base = path.replace(/\\/g, '/').split('/').pop() ?? ''
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1).toLowerCase() : ''
}

export const baseName = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? path

/** Message ranges that render as mention / command tokens (for the textarea highlight layer). */
export function tokenRanges(text: string): { start: number; end: number; kind: 'mention' | 'command' }[] {
  const out: { start: number; end: number; kind: 'mention' | 'command' }[] = []
  const cmd = /^\/[^\s/]\S*/.exec(text)
  if (cmd) out.push({ start: 0, end: cmd[0].length, kind: 'command' })
  const re = /(^|\s)(@[^\s"]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const start = m.index + m[1].length
    out.push({ start, end: start + m[2].length, kind: 'mention' })
  }
  return out
}
