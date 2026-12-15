/**
 * File paths in chat messages: detection (inline code, link targets, a line that is only an image
 * path) and resolution to a readable `fs` scope. Pure and DOM-free (unit-tested in
 * `test/paths.test.ts`).
 *
 * A path is readable through `project` (inside the project, except its `.quadflow` folder, which
 * that scope hides) or `home` (inside the home folder). Anything else stays text.
 */

/** A path as written, with the line / column it points at. */
export interface PathRef {
  path: string
  line?: number
  col?: number
}

/** Where paths are resolved: relative paths against `cwd` (the agent's directory). */
export interface PathEnv {
  cwd: string
  projectRoot: string | null
  home: string | null
}

export type PathScope = 'project' | 'home'

/** A resolved path: its absolute form and where it can be read, best first. */
export interface ResolvedPath {
  abs: string
  candidates: { scope: PathScope; rel: string }[]
}

export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'])

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  ico: 'image/x-icon',
}

/** Extensions a bare file name (no folder) must have to count as a path: `index.ts`, not `obj.prop`. */
const FILE_EXTS = new Set([
  ...IMAGE_EXTS,
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'json', 'jsonl', 'json5', 'md', 'mdx', 'txt', 'rs', 'toml', 'yaml', 'yml',
  'css', 'scss', 'sass', 'less', 'html', 'htm', 'xml', 'svelte', 'vue', 'astro', 'py', 'pyi', 'ipynb', 'go', 'java', 'kt', 'kts',
  'swift', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'cs', 'fs', 'rb', 'php', 'lua', 'dart', 'ex', 'exs', 'erl', 'zig', 'nim',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'sql', 'graphql', 'gql', 'proto', 'lock', 'ini', 'cfg', 'conf',
  'env', 'gradle', 'csv', 'tsv', 'log', 'pdf', 'wasm', 'tf', 'hcl', 'nix', 'r', 'jl', 'scala', 'clj', 'elm', 'hs', 'ml', 'vim',
])

/** Extension-less file names that are files. */
const KNOWN_NAMES = new Set(['Makefile', 'Dockerfile', 'Containerfile', 'Justfile', 'Procfile', 'Gemfile', 'Rakefile', 'LICENSE', 'README', 'CHANGELOG', 'CODEOWNERS'])

const BAD_CHARS = /[\s*?<>|"'`{}$()[\]=,;!^]/

const isWindowsLike = (p: string) => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\')

export function isAbsolutePath(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\')
}

export function extOf(p: string): string | null {
  const base = baseName(p)
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(base)
  return m && m.index > 0 ? m[1].toLowerCase() : null
}

export function baseName(p: string): string {
  const parts = p.split(/[\\/]/)
  return parts[parts.length - 1] ?? ''
}

export const isImagePath = (p: string) => IMAGE_EXTS.has(extOf(p) ?? '')

export const imageMime = (p: string): string => MIME[extOf(p) ?? ''] ?? 'application/octet-stream'

/** Split a `:42`, `:42:7` or `#L42` suffix off. */
export function splitLine(s: string): PathRef {
  const m = /^(.+?)(?::(\d+)(?::(\d+))?|#L(\d+)(?:-L?\d+)?)$/.exec(s)
  if (!m) return { path: s }
  const line = Number(m[2] ?? m[4])
  const col = m[3] ? Number(m[3]) : undefined
  return col !== undefined ? { path: m[1], line, col } : { path: m[1], line }
}

/**
 * Inline code that names a file: `src/foo.ts`, `src/foo.ts:42`, `package.json`, `C:\x\y.rs`.
 * A bare name needs a known extension; anything with a folder needs an extension (or a known
 * extension-less name). URLs, flags, globs, package names and code are rejected.
 */
export function looksLikeFilePath(text: string): PathRef | null {
  const s = text.trim()
  if (s.length < 3 || s.length > 300) return null
  if (s.includes('://') || s.startsWith('-') || s.startsWith('@') || s.startsWith('#')) return null
  if (BAD_CHARS.test(s)) return null
  const ref = splitLine(s)
  const p = ref.path
  // A drive colon is the only colon left.
  if (p.replace(/^[a-zA-Z]:(?=[\\/])/, '').includes(':')) return null
  if (/[\\/]{2,}/.test(p.replace(/^\\\\/, '')) || /[\\/]$/.test(p)) return null
  const base = baseName(p)
  if (!base || base === '.' || base === '..') return null
  const hasDir = /[\\/]/.test(p)
  const ext = extOf(p)
  const stem = ext ? base.slice(0, base.length - ext.length - 1) : base
  if (ext) {
    if (!/[A-Za-z_]/.test(stem) && !base.startsWith('.')) return null // 1.2.3, 3.14
    if (!hasDir && !FILE_EXTS.has(ext)) return null
  } else if (!KNOWN_NAMES.has(base) && !(hasDir && /^\.[A-Za-z]/.test(base))) {
    return null
  }
  if (!hasDir && /^\d/.test(base)) return null
  return ref
}

/** A whole line that is just an image path (quotes / backticks around it allowed). */
export function standaloneImagePath(line: string): string | null {
  let s = line.trim().replace(/^[`'"<]+|[`'">]+$/g, '')
  s = s.replace(/[.,;:]$/, '')
  if (!s || s.length > 400 || s.includes('://') || !isImagePath(s)) return null
  if (/\s/.test(s) && !isAbsolutePath(s)) return null
  if (/[*?<>|"{}$]/.test(s)) return null
  if (!/[\\/]/.test(s) && !/^[\w.-]+$/.test(s)) return null
  return s
}

/**
 * The file a link target names: a relative or absolute path or a `file:` URL. `null` for web
 * links, anchors, `mailto:` and other schemes.
 */
export function pathFromHref(href: string | null | undefined): PathRef | null {
  if (!href) return null
  let h = href.trim()
  if (!h || h.startsWith('#') || h.startsWith('?')) return null
  if (/^file:/i.test(h)) {
    h = h.replace(/^file:(\/\/(localhost)?)?/i, '')
    if (/^\/[a-zA-Z]:[\\/]/.test(h)) h = h.slice(1) // file:///C:/x
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(h)) {
    return null // http:, mailto:, … (a one-letter "scheme" is a drive)
  }
  try {
    h = decodeURI(h)
  } catch {
    // keep as is
  }
  if (/\s/.test(h) && !isAbsolutePath(h)) return null
  const ref = splitLine(h)
  return ref.path ? ref : null
}

/** Encoded form used as a Markdown link / image target (survives react-markdown's URL filter). */
const HREF_PREFIX = '#qf-path='
export const encodePathHref = (r: PathRef) => HREF_PREFIX + encodeURIComponent(r.path + (r.line ? `:${r.line}${r.col ? `:${r.col}` : ''}` : ''))
export function decodePathHref(href: string | null | undefined): PathRef | null {
  if (!href || !href.startsWith(HREF_PREFIX)) return null
  try {
    return splitLine(decodeURIComponent(href.slice(HREF_PREFIX.length)))
  } catch {
    return null
  }
}

/** Forward slashes, `.` / `..` resolved, no trailing slash. */
export function normalize(p: string): string {
  const s = p.replace(/\\/g, '/')
  const lead = /^[a-zA-Z]:\//.exec(s)?.[0] ?? (s.startsWith('//') ? '//' : s.startsWith('/') ? '/' : '')
  const out: string[] = []
  for (const seg of s.slice(lead.length).split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop()
      else if (!lead) out.push('..')
      continue
    }
    out.push(seg)
  }
  return lead + out.join('/')
}

/** `abs` relative to `root` (`/`-separated), `''` for root itself, null when outside. */
export function relativeTo(abs: string, root: string): string | null {
  const a = normalize(abs)
  const r = normalize(root).replace(/\/$/, '')
  const ci = isWindowsLike(abs) || isWindowsLike(root) || /^[a-zA-Z]:\//.test(a)
  const A = ci ? a.toLowerCase() : a
  const R = ci ? r.toLowerCase() : r
  if (A === R) return ''
  if (!A.startsWith(R + '/')) return null
  return a.slice(r.length + 1)
}

/** Absolute path of `p` (relative to `env.cwd`, `~` = home), with the scopes it can be read from. */
export function resolvePath(p: string, env: PathEnv): ResolvedPath | null {
  let abs: string
  if (/^~[\\/]/.test(p)) {
    if (!env.home) return null
    abs = normalize(`${env.home}/${p.slice(2)}`)
  } else if (isAbsolutePath(p)) abs = normalize(p)
  else {
    if (!env.cwd) return null
    abs = normalize(`${env.cwd}/${p}`)
  }
  const candidates: ResolvedPath['candidates'] = []
  if (env.projectRoot) {
    const rel = relativeTo(abs, env.projectRoot)
    // The project scope hides the project's data folder.
    if (rel && !/^\.quadflow(-dev)?(\/|$)/i.test(rel)) candidates.push({ scope: 'project', rel })
  }
  if (env.home) {
    const rel = relativeTo(abs, env.home)
    if (rel) candidates.push({ scope: 'home', rel })
  }
  if (!candidates.length) return null
  // Native separators for display / the editor.
  return { abs: isWindowsLike(p) || isWindowsLike(env.cwd) || isWindowsLike(env.home ?? '') ? abs.replace(/\//g, '\\') : abs, candidates }
}

/**
 * The home folder, from an absolute directory and the candidates of its home-relative form
 * (longest first) that exist: see `browser/sessions.ts` `findHome`.
 */
export function homeSuffixes(abs: string): string[] {
  const segs = normalize(abs).split('/').filter(Boolean)
  const out: string[] = []
  // Never the whole path (home is not the drive / filesystem root).
  for (let i = 1; i < segs.length; i++) out.push(segs.slice(i).join('/'))
  return out
}

/** `abs` minus the home-relative `suffix`. */
export function stripSuffix(abs: string, suffix: string): string | null {
  const n = normalize(abs)
  const tail = '/' + suffix
  if (!n.toLowerCase().endsWith(tail.toLowerCase())) return null
  const home = n.slice(0, n.length - tail.length)
  return isWindowsLike(abs) ? home.replace(/\//g, '\\') : home
}
