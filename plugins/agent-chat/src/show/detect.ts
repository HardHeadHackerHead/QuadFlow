/**
 * `quadflow show <file.html>`: the shared rules of the CLI command (sidecar) and of the chat that
 * renders its result. Pure and DOM-free (unit-tested in `test/show.test.ts`).
 *
 * The command copies the page to `<project>/<data dir>/local/plugins/agent-chat/renders/<id>.html`
 * (the plugin's `projectPluginLocal` fs scope) and prints
 *
 *     Shown in Agent Chat: <title> (<id>)
 *     File: <absolute path of the copy>
 *
 * (or `{"ok":true,"data":{"id","title","file",…}}` with `--json`). The chat finds the agent's shell
 * call that ran it and shows the copy inline instead of the tool row.
 */

/** Largest page the command accepts. */
export const MAX_PAGE_BYTES = 2 * 1024 * 1024
/** Folder of the copies inside the `projectPluginLocal` scope. */
export const RENDERS_DIR = 'renders'
/** First line of the command's human output. */
export const SHOWN_PREFIX = 'Shown in Agent Chat: '

const ID_RE = /^\d{8}-\d{6}-[0-9a-z]{4}(?:-[0-9a-z-]{1,40})?$/

/** Is `id` a render id (`20261215-143012-k3f9-sales-by-region`)? Also guards path building. */
export const isRenderId = (id: string): boolean => ID_RE.test(id)

/** `Sales by Region (Q4)!` → `sales-by-region-q4` (at most 40 chars, may be empty). */
export function slugify(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** A new render id: local time, 4 random chars, the title's slug. */
export function newRenderId(title: string, now: Date = new Date(), rand: () => number = Math.random): string {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  let r = ''
  for (let i = 0; i < 4; i++) r += '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(rand() * 36) % 36]
  const slug = slugify(title)
  return slug ? `${stamp}-${r}-${slug}` : `${stamp}-${r}`
}

/** Path of a render inside the `projectPluginLocal` scope. */
export const renderRelPath = (id: string): string => `${RENDERS_DIR}/${id}.html`

/** The project's data folder for a profile (`QUADFLOW_PROFILE=dev` → `.quadflow-dev`). */
export const projectDataDirName = (profile: string | undefined): string => (profile === 'dev' ? '.quadflow-dev' : '.quadflow')

// ---- the command's arguments ------------------------------------------------------------------

export interface ShowArgs {
  file: string
  title: string | null
  /** `--pin`: pin the page (it floats over the chat as picture-in-picture and comes first in the galleries). */
  pin: boolean
}
export type ShowArgsResult = { ok: true; args: ShowArgs } | { ok: false; help: true } | { ok: false; help: false; error: string }

export const SHOW_USAGE = `Usage: quadflow show <file.html> [--title <title>] [--pin] [--json]

Show a self-contained HTML page (a chart, a diagram, a table, a mockup) inline in Agent Chat,
above the agent's reply. The page is copied, so later changes to <file> do not change the chat.

It checks the page and prints warnings (fix them and show it again); it never refuses a page
for them. --pin pins it: it floats over the chat (picture-in-picture) while you work and comes
first in the galleries; it unpins itself once the user answers it, and you unpin a dashboard
with \`quadflow show unpin <id>\` when your task is done.

  quadflow show update <id> <file.html>          replace a shown page in place (live)
  quadflow show data <id> <file.json | json>     push data to a shown page without a reload
  quadflow show pin <id> / unpin <id>            pin or unpin a shown page
  quadflow show kit [<example>]                  how to write a page / an example page
  quadflow show snapshot <id|file.html> [--out <png>] [--width <px>] [--theme dark|light]
                                                 render a page as the chat does, to a PNG
  quadflow show answer <id> [--wait <s>]         read the answer of a page that asks
`

/** Parse `show`'s argv (the global `--json` / `--project` are consumed by the CLI). */
export function parseShowArgs(argv: string[]): ShowArgsResult {
  let file: string | null = null
  let title: string | null = null
  let pin = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') return { ok: false, help: true }
    if (a === '--pin') pin = true
    else if (a === '--title' || a === '-t') {
      const v = argv[++i]
      if (v === undefined) return { ok: false, help: false, error: `${a} needs a value` }
      title = v
    } else if (a.startsWith('--title=')) title = a.slice('--title='.length)
    else if (a === '--') {
      for (const r of argv.slice(i + 1)) {
        if (file !== null) return { ok: false, help: false, error: 'only one file can be shown at a time' }
        file = r
      }
      break
    } else if (a.startsWith('-') && a.length > 1) return { ok: false, help: false, error: `unknown option ${a}` }
    else if (file === null) file = a
    else return { ok: false, help: false, error: 'only one file can be shown at a time' }
  }
  if (file === null) return { ok: false, help: false, error: 'missing <file.html>' }
  const t = title?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? null
  return { ok: true, args: { file, title: t || null, pin } }
}

/** Why `name` / `bytes` cannot be shown, or null. */
/** Image files: the chat already shows these from a path in the reply. */
const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i

export function validatePage(name: string, bytes: Uint8Array): string | null {
  if (IMAGE_RE.test(name)) return `${name}: to show an image as it is, put its path on its own line in your reply (or \`![](${name})\`) and Agent Chat shows it inline; \`quadflow show\` takes an .html page (which may embed images as data: URLs)`
  if (!/\.html?$/i.test(name)) return `${name}: not an .html / .htm file`
  if (bytes.length === 0) return `${name}: the file is empty`
  if (bytes.length > MAX_PAGE_BYTES) return `${name}: larger than ${MAX_PAGE_BYTES / 1024 / 1024} MB (${bytes.length} bytes); inline less data`
  if (bytes.includes(0)) return `${name}: not a text file`
  return null
}

/** The page's own `<title>`, if any. */
export function htmlTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const t = m?.[1]
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
  return t ? t.slice(0, 200) : null
}

/** File name without folder and extension: the title of last resort. */
export function fileStem(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path
  return base.replace(/\.html?$/i, '') || base
}

// ---- the chat side ----------------------------------------------------------------------------

/**
 * Does this shell command run `quadflow show`? Matches `quadflow show x.html`,
 * `quadflow --json show …`, `quadflow-cli show`, `& "C:\…\quadflow.exe" show`, and the call after
 * `cd … &&` / `;`.
 */
export function isShowCommand(command: string): boolean {
  return SHOW_RE.test(codeOnly(command))
}

/**
 * The command without what is only data to it: heredoc bodies (`<<EOF … EOF`) and quoted
 * strings — except a quoted program path (`"C:\…\quadflow.exe"`). A command that writes a file
 * mentioning `quadflow show` must not count as showing a page.
 */
export function codeOnly(command: string): string {
  // Heredoc bodies: from the line after `<<[-]['"]?WORD['"]?` to the line that is just WORD.
  let c = command.replace(/<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1([^\n]*)\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, ' $3')
  // A quoted argument stays one word (`--project "C:\p" show` still parses), its text is gone.
  c = c.replace(/'[^']*'|"[^"]*"/g, (q) => (/quadflow(?:-cli|-tauri)?(?:\.exe)?["']$/i.test(q) ? q : 'Q'))
  return c
}

const SHOW_RE = /(?:^|[\s;&|("'`/\\])quadflow(?:-cli|-tauri)?(?:\.exe)?["']?(?:\s+(?:--json|--project(?:=\S+|\s+(?:"[^"]*"|'[^']*'|\S+))))*\s+show(?=\s|$)(?!\s+(?:answer|result|kit|snapshot|feedback|update|data|pin|unpin)(?:\s|$))/i


interface ToolLike {
  kind: string
  name?: string
  input?: Record<string, unknown>
}

/** A Bash / PowerShell tool call (Claude Code, Codex) that runs `quadflow show`. */
export function isShowTool(it: ToolLike): boolean {
  if (it.kind !== 'tool' || (it.name !== 'Bash' && it.name !== 'PowerShell')) return false
  const c = it.input?.command
  return typeof c === 'string' && isShowCommand(c)
}

export interface ShownPage {
  id: string
  title: string
  /** Absolute path of the copy, as the command printed it (may be missing). */
  file: string | null
}

/** The render the command's output names (human or `--json` output), or null. */
export function parseShowOutput(text: string): ShownPage | null {
  // --json: one object somewhere in the output (agents may pipe or prefix it).
  const brace = text.indexOf('{"ok"')
  if (brace >= 0) {
    const end = text.lastIndexOf('}')
    try {
      const doc = JSON.parse(text.slice(brace, end + 1)) as { ok?: boolean; data?: Record<string, unknown> }
      const d = doc.data
      if (doc.ok && d && typeof d.id === 'string' && isRenderId(d.id)) {
        return { id: d.id, title: typeof d.title === 'string' ? d.title : d.id, file: typeof d.file === 'string' ? d.file : null }
      }
    } catch {
      // Mangled on the way (a shell or tool that unescaped backslashes): pick the fields out.
      const id = /"id"\s*:\s*"([^"\\]+)"/.exec(text)?.[1]
      if (id && isRenderId(id) && /"ok"\s*:\s*true/.test(text)) {
        const title = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1]
        const file = /"file"\s*:\s*"((?:[^"\\]|\\.)*?)"\s*[,}]/.exec(text)?.[1]
        return { id, title: title ?? id, file: file ?? null }
      }
    }
  }
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim()
    if (!l.startsWith(SHOWN_PREFIX)) continue
    const m = /^(.*)\s\(([^()\s]+)\)$/.exec(l.slice(SHOWN_PREFIX.length))
    if (!m || !isRenderId(m[2])) continue
    const fileLine = lines.slice(i + 1, i + 3).find((x) => x.trim().startsWith('File: '))
    return { id: m[2], title: m[1].trim() || m[2], file: fileLine ? fileLine.trim().slice('File: '.length).trim() : null }
  }
  // Output cut down to the `Id: <id>` line (e.g. piped through `tail`): the copy is still found by id.
  for (const line of lines) {
    const m = /^Id:\s+(\S+)/.exec(line.trim())
    if (m && isRenderId(m[1])) return { id: m[1], title: m[1], file: null }
  }
  // Only the printed follow-up commands survived (`… | tail -4`): `quadflow show answer|update|data <id>`.
  for (const line of lines) {
    const m = /quadflow\s+show\s+(?:answer|update|data|snapshot|pin|unpin)\s+(\S+)/.exec(line)
    if (m && isRenderId(m[1])) return { id: m[1], title: m[1], file: null }
  }
  return null
}

/** Forward slashes, no trailing slash, for prefix comparisons. */
const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

function relUnder(abs: string, root: string): string | null {
  const a = norm(abs)
  const r = norm(root)
  const ci = /^[a-zA-Z]:\//.test(a) || /^[a-zA-Z]:\//.test(r)
  const [A, R] = ci ? [a.toLowerCase(), r.toLowerCase()] : [a, r]
  if (!A.startsWith(R + '/')) return null
  const rel = a.slice(r.length + 1)
  return rel.split('/').includes('..') ? null : rel
}

export type RenderScope = 'pluginData' | 'projectPluginLocal' | 'home'

/**
 * Where the chat can read a render, best first: the plugin's app-wide store (`pluginData`, every
 * page shown since 0.6, store.ts); then, for pages shown by 0.5, the `projectPluginLocal` scope
 * when the copy lies in this project (or its path is unknown), else the home scope (an agent
 * running in a worktree with its own `.quadflow/`), else the id in this project as a last try.
 */
export function renderCandidates(page: ShownPage, env: { projectRoot: string | null; home: string | null }, pluginId = 'agent-chat'): { scope: RenderScope; rel: string }[] {
  const store = { scope: 'pluginData' as const, rel: renderRelPath(page.id) }
  const own = { scope: 'projectPluginLocal' as const, rel: renderRelPath(page.id) }
  if (!page.file) return [store, own]
  const out: { scope: RenderScope; rel: string }[] = [store]
  if (env.projectRoot) {
    const rel = relUnder(page.file, env.projectRoot)
    const m = rel ? new RegExp(`^\\.quadflow(?:-dev)?/local/plugins/${pluginId.replace(/[.]/g, '\\.')}/(.+)$`, 'i').exec(rel) : null
    if (m) out.push({ scope: 'projectPluginLocal', rel: m[1] })
  }
  if (env.home) {
    const rel = relUnder(page.file, env.home)
    if (rel) out.push({ scope: 'home', rel })
  }
  if (!out.some((c) => c.scope === own.scope && c.rel === own.rel)) out.push(own)
  return out
}
