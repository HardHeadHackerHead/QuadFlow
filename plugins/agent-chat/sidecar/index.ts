// `quadflow show <file.html> [--title <t>] [--json]` and its subcommands (answer, update, data,
// snapshot, pin, …) — served by Agent Chat's Node sidecar in CLI mode (docs/plugins/cli-commands.md).
// Copies the page into the plugin's app-wide data (`pluginData` scope, `renders/<id>.html`, written
// through the host) with the project it was shown from in its meta (src/show/store.ts), and prints
// where; Agent Chat then shows the copy inline in the chat. Every subcommand finds a page by id from
// any folder; pages shown by 0.5 (`projectPluginLocal` of the project) are found there as a
// fallback. Bundled to bin/sidecar.mjs by `npm run build`.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { createServer } from '@quadflow/sidecar-sdk-node'
import {
  fileStem,
  htmlTitle,
  MAX_PAGE_BYTES,
  newRenderId,
  parseShowArgs,
  projectDataDirName,
  renderRelPath,
  SHOW_USAGE,
  SHOWN_PREFIX,
  validatePage,
  isRenderId,
} from '../src/show/detect.ts'
import {
  agentName,
  ANSWER_USAGE,
  answerExitCode,
  answerRelPath,
  answerReport,
  formatAnswerReport,
  parseAnswerArgs,
  parseAnswerFile,
  waitForAnswer,
  waitingMarker,
  waitingRelPath,
  answerState,
  type AnswerFile,
} from '../src/show/answer.ts'
import { dedupeRender, formatWarnings, lintPage } from '../src/show/lint.ts'
import { DEFAULT_TOKENS, parseSavedTheme, snapshotDocument, THEME_FILE, type PageInit } from '../src/show/page.ts'
import { formatSnapshotReport, MAX_FRAME_HEIGHT, MAX_FULL_HEIGHT, parseSnapshotArgs, snapshotName, SNAPSHOT_USAGE } from '../src/show/snapshot.ts'
import { copyNames, entryText, FEEDBACK_DIR, FEEDBACK_USAGE, formatFeedbackList, parseFeedback, parseFeedbackArgs, selectFeedback, type FeedbackEntry } from '../src/show/feedback.ts'
import { PAGE_ASSETS } from '../src/show/kit/index.ts'
import CHECK_JS from '../src/show/kit/check.js?raw'
import { findBrowser, renderSnapshot } from './snapshot.ts'
import {
  DATA_USAGE,
  dataRelPath,
  metaRelPath,
  metaAfterData,
  metaText,
  newMeta,
  nextData,
  nextMeta,
  parseDataArgs,
  parseDataFile,
  parseMeta,
  parseUpdateArgs,
  prunableVersions,
  UPDATE_USAGE,
  versionRelPath,
} from '../src/show/live.ts'
import { parsePins, PINS_FILE, pinsText, setPinned } from '../src/show/pins.ts'
import { elsewhereNote, linkedWorktree, worktreeAwareRoot, notFoundMessage, pageCommands, pinsRelPath, STORE_SCOPE, type PageLoc } from '../src/show/store.ts'

const PLUGIN_ID = 'agent-chat'

interface RunParams {
  argv?: string[]
  cwd?: string
  json?: boolean
  projectRoot?: string | null
}

createServer()
  .onInitialize(() => ({ capabilities: { cli: true } }))
  .onRequest('cli/run', async ({ argv = [], cwd = process.cwd(), json = false, projectRoot: given = null }: RunParams = {}, host) => {
    // QuadFlow 2.7 does not resolve a git worktree to its project: do it here (reads .git files only).
    const projectRoot = worktreeProject(cwd, given)
    const write = (stream: 'stdout' | 'stderr', text: string) => host.notify('cli/output', { stream, text: text.endsWith('\n') ? text : `${text}\n` })
    const fail = (code: string, message: string, exitCode: number) => {
      if (json) write('stdout', JSON.stringify({ ok: false, error: { code, message } }))
      else write('stderr', `error: ${message}`)
      return { exitCode }
    }

    if (argv[0] === 'answer') return answer(argv.slice(1), { json, projectRoot, cwd, write, fail, host })
    if (argv[0] === 'kit') return kit(argv.slice(1), { json, write, fail })
    if (argv[0] === 'snapshot') return snapshot(argv.slice(1), { json, projectRoot, cwd, write, fail, host })
    if (argv[0] === 'feedback') return feedback(argv.slice(1), { json, projectRoot, cwd, write, fail, host })
    if (argv[0] === 'update') return update(argv.slice(1), { json, projectRoot, cwd, write, fail, host })
    if (argv[0] === 'data') return pushData(argv.slice(1), { json, projectRoot, cwd, write, fail, host })
    if (argv[0] === 'pin' || argv[0] === 'unpin') return pin(argv[0] === 'pin', argv.slice(1), { json, projectRoot, cwd, write, fail, host })

    const parsed = parseShowArgs(argv)
    if (!parsed.ok) {
      if (parsed.help) {
        write('stdout', SHOW_USAGE)
        return { exitCode: 0 }
      }
      if (!json) write('stderr', SHOW_USAGE)
      return fail('invalid_argument', parsed.error, 2)
    }
    const source = isAbsolute(parsed.args.file) ? parsed.args.file : resolve(cwd, parsed.args.file)
    const badName = validatePage(parsed.args.file, new Uint8Array([32]))
    if (badName) return fail('invalid_argument', badName, 2)
    let bytes: Uint8Array
    try {
      const st = statSync(source)
      if (!st.isFile()) return fail('invalid_argument', `${parsed.args.file}: not a file`, 2)
      if (st.size > MAX_PAGE_BYTES) return fail('invalid_argument', `${parsed.args.file}: larger than ${MAX_PAGE_BYTES / 1024 / 1024} MB; inline less data`, 2)
      bytes = readFileSync(source)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      return code === 'ENOENT' ? fail('not_found', `${parsed.args.file}: no such file`, 3) : fail('io', `${parsed.args.file}: ${(e as Error).message}`, 1)
    }
    const invalid = validatePage(parsed.args.file, bytes)
    if (invalid) return fail('invalid_argument', invalid, 2)

    const html = new TextDecoder('utf-8').decode(bytes)
    const title = parsed.args.title ?? htmlTitle(html) ?? fileStem(source)
    // Ids are unique by construction (time + random); a clash with an existing page draws again.
    let id = newRenderId(title)
    for (let i = 0; i < 5 && (await statFile(host, STORE, renderRelPath(id))); i++) id = newRenderId(title)
    const rel = renderRelPath(id)
    // The meta first: the chat finds the page by its .html, and then knows its project.
    const meta = newMeta(id, title, new Date(), { projectRoot: projectRoot ?? null, cwd })
    try {
      await host.call('fs.writeText', { path: metaRelPath(id), scope: STORE_SCOPE, content: metaText(meta) })
      await host.call('fs.writeBytes', { path: rel, scope: STORE_SCOPE, contentBase64: Buffer.from(bytes).toString('base64') })
    } catch (e) {
      return fail('io', `could not save the page: ${(e as Error).message}`, 1)
    }
    if (parsed.args.pin) await setPin(host, projectRoot, id, title, true).catch(() => undefined)
    const file = join(pluginDataDir(), ...rel.split('/'))
    const commands = pageCommands(id)

    // Checked, never refused: the agent fixes what it can and shows the page again.
    const warnings = lintPage(html, { title: parsed.args.title, bytes: bytes.length })
    if (json) write('stdout', JSON.stringify({ ok: true, data: { id, title, file, source, bytes: bytes.length, projectRoot: projectRoot ?? null, commands, warnings } }))
    else {
      const extra = warnings.length ? `\n${formatWarnings(warnings)}` : ''
      const where = projectRoot ? '' : '\nNote: not in a QuadFlow project; the page is kept app-wide (open the Gallery to see it).'
      write(
        'stdout',
        `${SHOWN_PREFIX}${title} (${id})\nFile: ${file}\nId: ${id}\n` +
          `  its answer:  ${commands.answer}\n  update it:   ${commands.update}\n  push data:   ${commands.data}\n` +
          `  (these work from any folder)${parsed.args.pin ? '\nPinned.' : ''}${where}${extra}`,
      )
    }
    return { exitCode: 0 }
  })
  .run()

interface HostLike {
  call(method: string, params?: unknown): Promise<unknown>
}
type AnswerCtx = Ctx

/** The app-wide page store. */
const STORE: PageLoc = { scope: STORE_SCOPE, projectRoot: null }
const at = (loc: PageLoc, path: string) => ({ path, scope: loc.scope, ...(loc.projectRoot ? { projectRoot: loc.projectRoot } : {}) })

async function statFile(host: HostLike, loc: PageLoc, path: string): Promise<boolean> {
  try {
    const st = (await host.call('fs.stat', at(loc, path))) as { kind?: string } | null
    return !!st && st.kind === 'file'
  } catch {
    return false
  }
}
async function readAt(host: HostLike, loc: PageLoc, path: string): Promise<string | null> {
  try {
    if (!(await statFile(host, loc, path))) return null
    return (await host.call('fs.readText', at(loc, path))) as string
  } catch {
    return null
  }
}
const writeTextAt = (host: HostLike, loc: PageLoc, path: string, content: string) => host.call('fs.writeText', { ...at(loc, path), content })
const writeBytesAt = (host: HostLike, loc: PageLoc, path: string, bytes: Uint8Array) => host.call('fs.writeBytes', { ...at(loc, path), contentBase64: Buffer.from(bytes).toString('base64') })
const removeAt = (host: HostLike, loc: PageLoc, path: string) => host.call('fs.remove', at(loc, path))

/** The plugin's app-wide data folder (the host sets it; the sidecar starts in it). */
function pluginDataDir(): string {
  return process.env.QUADFLOW_PLUGIN_DATA || process.cwd()
}

/** The project of the command: the CLI's, or the main tree's when `cwd` is in a linked git worktree (store.ts). */
function worktreeProject(cwd: string, given: string | null): string | null {
  try {
    const wt = linkedWorktree(cwd, {
      readFile: (p) => {
        try {
          return statSync(p).isFile() ? readFileSync(p, 'utf8') : null
        } catch {
          return null
        }
      },
      isDir: (p) => {
        try {
          return statSync(p).isDirectory()
        } catch {
          return false
        }
      },
    })
    const isProject = !!wt && existsSync(join(wt.main, projectDataDirName(process.env.QUADFLOW_PROFILE), 'config.json'))
    const root = worktreeAwareRoot(given, wt, isProject)
    return root && root !== given ? resolve(root) : root
  } catch {
    return given
  }
}

interface Found {
  loc: PageLoc
  html: string
  meta: ReturnType<typeof parseMeta>
  /** "(page lives in …)" when it belongs to another project, else null. */
  note: string | null
}

/**
 * A page by id, wherever it lives: the app-wide store first, then (pages shown by 0.5) the
 * `projectPluginLocal` renders of the project the command runs in. Null with where it looked.
 */
async function findPage(host: HostLike, id: string, projectRoot: string | null): Promise<Found | { looked: string[] }> {
  const html = await readAt(host, STORE, renderRelPath(id))
  if (html !== null) {
    const meta = parseMeta(await readAt(host, STORE, metaRelPath(id)))
    return { loc: STORE, html, meta, note: elsewhereNote(meta?.projectRoot, projectRoot) }
  }
  const looked = [`Agent Chat's page store (${join(pluginDataDir(), 'renders')})`]
  if (projectRoot) {
    const legacy: PageLoc = { scope: 'projectPluginLocal', projectRoot }
    const old = await readAt(host, legacy, renderRelPath(id))
    if (old !== null) return { loc: legacy, html: old, meta: parseMeta(await readAt(host, legacy, metaRelPath(id))), note: null }
    looked.push(`the pages of ${projectRoot} shown before Agent Chat 0.6`)
  } else looked.push('no project (this folder is not in a QuadFlow project, so older per-project pages were not searched)')
  return { looked }
}
const isFound = (f: Found | { looked: string[] }): f is Found => 'loc' in f

/** The project a page's pins belong to. */
const pinRoot = (f: Found, cliRoot: string | null): string | null => (f.loc.scope === 'projectPluginLocal' ? f.loc.projectRoot : f.meta?.projectRoot !== undefined ? f.meta.projectRoot : cliRoot)

/** `quadflow show answer <id> [--wait <seconds>] [--draft]`. */
async function answer(argv: string[], c: AnswerCtx): Promise<{ exitCode: number }> {
  const parsed = parseAnswerArgs(argv)
  if (!parsed.ok) {
    if (parsed.help) {
      c.write('stdout', ANSWER_USAGE)
      return { exitCode: 0 }
    }
    if (!c.json) c.write('stderr', ANSWER_USAGE)
    return c.fail('invalid_argument', parsed.error, 2)
  }
  const { id, wait, waitCapped, draft } = parsed.args
  if (!isRenderId(id)) return c.fail('invalid_argument', badId(id), 2)
  const found = await findPage(c.host, id, c.projectRoot)
  if (!isFound(found)) return c.fail('not_found', notFoundMessage(id, found.looked), 3)
  const { loc, html, meta } = found
  if (found.note && !c.json) c.write('stderr', found.note)
  const title = htmlTitle(html) ?? id
  const read = async (): Promise<AnswerFile | null> => parseAnswerFile(await readAt(c.host, loc, answerRelPath(id)))
  const attentionRoot = loc.projectRoot ?? meta?.projectRoot ?? c.projectRoot

  let file = await read()
  let timedOut = false
  if (wait !== null && wait > 0 && (!file || file.status === 'draft')) {
    // Tell the chat (and, through the project attention item, the shell) that an agent waits.
    const pid = process.pid
    let attention = false
    try {
      await c.host.call('notifications.projectAttention', {
        id,
        item: {
          title: `${agentName(process.env)} in {project} is waiting for your answer: ${title}`.slice(0, 300),
          action: { command: 'agent-chat/reveal-page', args: { id } },
          expiresInMs: Math.ceil(wait * 1000) + 15_000,
          pid,
        },
        ...(attentionRoot ? { projectRoot: attentionRoot } : {}),
      })
      attention = true
    } catch {
      // An older QuadFlow: the chat still sees the marker.
    }
    const marker = { ...waitingMarker(id, title, pid, wait), ...(attention ? { attention: true } : {}) }
    const clear = async () => {
      try {
        await removeAt(c.host, loc, waitingRelPath(id))
      } catch {
        /* already gone */
      }
      if (attention) await c.host.call('notifications.projectAttention', { id, item: null, ...(attentionRoot ? { projectRoot: attentionRoot } : {}) }).catch(() => undefined)
    }
    try {
      await writeTextAt(c.host, loc, waitingRelPath(id), JSON.stringify(marker))
      const alive = await callerAlive()
      const r = await waitForAnswer({ read, timeoutMs: wait * 1000, alive })
      // The shell that ran the command was killed (the user stopped the agent's tool call): nobody
      // reads this output, so stop without reading the answer for it.
      if (r.abandoned) return { exitCode: 130 }
      file = r.file
      timedOut = r.timedOut
    } finally {
      await clear()
    }
  }
  const report = answerReport(id, title, file, { draft, pageRevision: meta?.revision ?? 1 })
  if (timedOut && !report.answered) {
    report.timedOut = true
    report.waitedSeconds = wait ?? 0
  }
  if (waitCapped && !c.json) c.write('stderr', `note: --wait is capped at ${wait} s`)
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: report }))
  else c.write('stdout', formatAnswerReport(report))
  return { exitCode: answerExitCode(report) }
}

/**
 * A check that the shell which ran `quadflow show answer --wait` still exists. The sidecar runs
 * under the `quadflow` process, which runs under that shell; on Windows a killed Git Bash leaves
 * `quadflow` running, so the wait would outlive the agent's stopped tool call. Looks the shell's
 * pid up once (the parent of our parent); when that fails, the wait just runs to its timeout.
 */
async function callerAlive(): Promise<(() => boolean) | undefined> {
  const parent = process.ppid
  const run = (cmd: string, args: string[]) =>
    new Promise<string>((res) => execFile(cmd, args, { timeout: 5000, windowsHide: true }, (err, out) => res(err ? '' : String(out))))
  const out =
    process.platform === 'win32'
      ? await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${parent}').ParentProcessId`])
      : await run('ps', ['-o', 'ppid=', '-p', String(parent)])
  const shell = Number.parseInt(out.trim(), 10)
  if (!Number.isInteger(shell) || shell <= 1) return undefined
  const isAlive = (pid: number) => {
    try {
      process.kill(pid, 0)
      return true
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EPERM'
    }
  }
  if (!isAlive(shell)) return undefined
  return () => isAlive(shell) && isAlive(parent)
}

/** Example pages `quadflow show kit <name>` prints (docs/examples/<name>.html). */
const KIT_EXAMPLES = ['form', 'steps', 'question', 'options', 'dashboard', 'live', 'progress'] as const

/**
 * `quadflow show kit [<example>]`: the page-writing reference (docs/show-kit.md) or an example
 * page, read from the plugin folder (this file is bin/sidecar.mjs). Kept out of the agent context
 * file so it costs nothing until an agent is about to write a page.
 */
function kit(
  argv: string[],
  c: { json: boolean; write: (s: 'stdout' | 'stderr', t: string) => void; fail: (code: string, msg: string, exit: number) => { exitCode: number } },
) {
  const name = argv.find((a) => !a.startsWith('-')) ?? null
  if (argv.includes('-h') || argv.includes('--help')) {
    c.write('stdout', `Usage: quadflow show kit [${KIT_EXAMPLES.join('|')}]

Without a name: how to write a page (rules, forms, components, theme). With a name: an example page to start from.`)
    return { exitCode: 0 }
  }
  if (name !== null && !(KIT_EXAMPLES as readonly string[]).includes(name)) {
    return c.fail('invalid_argument', `no example "${name}" (examples: ${KIT_EXAMPLES.join(', ')})`, 2)
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const file = name === null ? join(root, 'docs', 'show-kit.md') : join(root, 'docs', 'examples', `${name}.html`)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return c.fail('not_found', `${file} is missing from the Agent Chat plugin`, 3)
  }
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { name: name ?? 'reference', text } }))
  else c.write('stdout', text)
  return { exitCode: 0 }
}

interface Ctx {
  json: boolean
  projectRoot: string | null
  cwd: string
  write: (stream: 'stdout' | 'stderr', text: string) => void
  fail: (code: string, message: string, exitCode: number) => { exitCode: number }
  host: HostLike
}

async function readScope(host: HostLike, path: string, scope: string): Promise<string | null> {
  try {
    const st = (await host.call('fs.stat', { path, scope })) as { kind?: string } | null
    if (!st || st.kind !== 'file') return null
    return (await host.call('fs.readText', { path, scope })) as string
  } catch {
    return null
  }
}

/** `quadflow show snapshot <id|file.html> [--out] [--width] [--theme] [--scale] [--full]`. */
async function snapshot(argv: string[], c: Ctx): Promise<{ exitCode: number }> {
  const parsed = parseSnapshotArgs(argv)
  if (!parsed.ok) {
    if (parsed.help) {
      c.write('stdout', SNAPSHOT_USAGE)
      return { exitCode: 0 }
    }
    if (!c.json) c.write('stderr', SNAPSHOT_USAGE)
    return c.fail('invalid_argument', parsed.error, 2)
  }
  const a = parsed.args
  let html: string | null = null
  let init: PageInit = { answer: null, editing: false, scrollY: 0, readOnly: null }
  let source: string
  if (a.isId) {
    const found = await findPage(c.host, a.target, c.projectRoot)
    if (!isFound(found)) return c.fail('not_found', notFoundMessage(a.target, found.looked), 3)
    if (found.note && !c.json) c.write('stderr', found.note)
    html = found.html
    const f = parseAnswerFile(await readAt(c.host, found.loc, answerRelPath(a.target)))
    if (f) init = { ...init, answer: { status: f.status, revision: f.revision, data: f.data }, editing: answerState(f) === 'editing' }
    // A live page as it is now: with the data pushed to it.
    const pushed = parseDataFile(await readAt(c.host, found.loc, dataRelPath(a.target)))
    if (pushed) init = { ...init, data: pushed.data }
    source = a.target
  } else {
    source = isAbsolute(a.target) ? a.target : resolve(c.cwd, a.target)
    try {
      if (statSync(source).size > MAX_PAGE_BYTES) return c.fail('invalid_argument', `${a.target}: larger than ${MAX_PAGE_BYTES / 1024 / 1024} MB`, 2)
      html = readFileSync(source, 'utf8')
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? c.fail('not_found', `${a.target}: no such file`, 3) : c.fail('io', `${a.target}: ${(e as Error).message}`, 1)
    }
  }
  const browser = findBrowser()
  if (!browser)
    return c.fail('no_browser', 'no Microsoft Edge, Google Chrome or Chromium found to render the page with (headless). Install one, or set QUADFLOW_SHOW_BROWSER to its executable.', 1)
  const saved = parseSavedTheme(await readScope(c.host, THEME_FILE, 'pluginData'))
  const mode = a.theme ?? saved?.mode ?? 'dark'
  const tokens = saved?.tokens[mode] ?? DEFAULT_TOKENS[mode]
  const maxHeight = a.full ? MAX_FULL_HEIGHT : MAX_FRAME_HEIGHT
  const doc = snapshotDocument(html, mode, tokens, init, PAGE_ASSETS, MAX_FRAME_HEIGHT)
  const out = a.out ? (isAbsolute(a.out) ? a.out : resolve(c.cwd, a.out)) : join(tmpdir(), 'quadflow-show', snapshotName(a.target, mode, a.width))
  try {
    mkdirSync(dirname(out), { recursive: true })
  } catch (e) {
    return c.fail('io', `cannot write ${out}: ${(e as Error).message}`, 1)
  }
  let r
  try {
    r = await renderSnapshot({ doc, width: a.width, maxHeight, out, mode, check: CHECK_JS, browser, scale: a.scale })
  } catch (e) {
    return c.fail('render_failed', `could not render the page: ${(e as Error).message}`, 1)
  }
  const lint = lintPage(html, { title: htmlTitle(html) })
  const warnings = [...lint, ...dedupeRender(r.problems, lint)]
  const report = { file: out, title: htmlTitle(html) ?? fileStem(source), source, id: a.isId ? a.target : null, theme: mode, width: r.width, height: r.height, contentHeight: r.contentHeight, warnings }
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: report }))
  else c.write('stdout', formatSnapshotReport(report, (w) => formatWarnings(w, 'Problems', 'fix them, then snapshot or show the page again')))
  return { exitCode: 0 }
}

/** Every feedback entry of the app-wide index (pluginData `feedback/`). */
async function readFeedbackIndex(host: HostLike): Promise<FeedbackEntry[]> {
  let names: { name: string; kind?: string }[] = []
  try {
    names = ((await host.call('fs.list', { path: FEEDBACK_DIR, scope: 'pluginData' })) as { name: string; kind?: string }[]) ?? []
  } catch {
    return []
  }
  const out: FeedbackEntry[] = []
  for (const n of names) {
    if (!n.name.endsWith('.json')) continue
    const e = parseFeedback(await readScope(host, `${FEEDBACK_DIR}/${n.name}`, 'pluginData'))
    if (e) out.push(e)
  }
  return out
}

/** `quadflow show feedback [--all] [--bad|--good] [--limit n]` and `… feedback copy <id> <dir>`. */
async function feedback(argv: string[], c: Ctx): Promise<{ exitCode: number }> {
  const cmd = parseFeedbackArgs(argv)
  if (cmd.kind === 'help') {
    c.write('stdout', FEEDBACK_USAGE)
    return { exitCode: 0 }
  }
  if (cmd.kind === 'error') {
    if (!c.json) c.write('stderr', FEEDBACK_USAGE)
    return c.fail('invalid_argument', cmd.error, 2)
  }
  const entries = await readFeedbackIndex(c.host)
  if (cmd.kind === 'list') {
    if (!cmd.args.all && !c.projectRoot) return c.fail('not_in_project', 'not in a QuadFlow project; use --all for every project', 5)
    const total = selectFeedback(entries, { ...cmd.args, limit: Number.MAX_SAFE_INTEGER }, c.projectRoot).length
    const list = selectFeedback(entries, cmd.args, c.projectRoot)
    if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { total, feedback: list.map((e) => ({ ...e, pageExists: !!e.file && existsSync(e.file) })) } }))
    else c.write('stdout', formatFeedbackList(list, { all: cmd.args.all, total }))
    return { exitCode: 0 }
  }
  // copy <id> <dir>: the newest entry with that id (any project).
  const e = entries.filter((x) => x.id === cmd.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  if (!e) return c.fail('not_found', `no feedback on page ${cmd.id} (see quadflow show feedback --all)`, 3)
  if (!e.file || !existsSync(e.file)) return c.fail('not_found', `the page of ${cmd.id} is gone (${e.file ?? 'no path recorded'})`, 3)
  const dir = resolve(cmd.dir)
  let names
  try {
    mkdirSync(dir, { recursive: true })
    names = copyNames(e, new Set(readdirSync(dir)))
    copyFileSync(e.file, join(dir, names.html))
    writeFileSync(join(dir, names.json), entryText(e))
  } catch (err) {
    return c.fail('io', `could not copy into ${dir}: ${(err as Error).message}`, 1)
  }
  const copied = { html: join(dir, names.html), feedback: join(dir, names.json) }
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { id: e.id, ...copied } }))
  else c.write('stdout', `Copied "${e.title}" (${e.rating === 'up' ? 'good' : 'bad'}):\n  ${copied.html}\n  ${copied.feedback}`)
  return { exitCode: 0 }
}

/** Where the host keeps a file of the `projectPluginLocal` scope (the data folder depends on the profile). */
function absPath(projectRoot: string, rel: string): string {
  const candidates = [process.env.QUADFLOW_PROFILE, 'release', 'dev'].map((p) => join(projectRoot, projectDataDirName(p), 'local', 'plugins', PLUGIN_ID, ...rel.split('/')))
  return candidates.find((c) => existsSync(c)) ?? candidates[0]
}
const fileOf = (loc: PageLoc, rel: string) => (loc.projectRoot ? absPath(loc.projectRoot, rel) : join(pluginDataDir(), ...rel.split('/')))

/**
 * Pin or unpin a page in its project's pin file (`pluginData pins/<project>.json`; a project
 * without one yet starts from its 0.5 `renders/pins.json`). Pins made here are the agent's: they
 * unpin themselves once the user answers the page (a pin the user made stays theirs).
 */
async function setPin(host: HostLike, root: string | null, id: string, title: string, on: boolean): Promise<void> {
  const rel = pinsRelPath(root)
  let text = await readAt(host, STORE, rel)
  if (text === null && root) text = await readAt(host, { scope: 'projectPluginLocal', projectRoot: root }, PINS_FILE)
  const pins = parsePins(text)
  const mine = pins.find((p) => p.id === id)
  await writeTextAt(host, STORE, rel, pinsText(setPinned(pins, id, on, title, new Date(), { by: mine && mine.by !== 'agent' ? 'user' : 'agent' })))
}

const badId = (id: string) => `${id}: not a page id (the id \`quadflow show\` printed, e.g. 20261215-143012-k3f9-layout)`

/** `quadflow show update <id> <file.html> [--title <t>]`: replace a shown page in place. */
async function update(argv: string[], c: Ctx): Promise<{ exitCode: number }> {
  const parsed = parseUpdateArgs(argv)
  if (!parsed.ok) {
    if (parsed.help) {
      c.write('stdout', UPDATE_USAGE)
      return { exitCode: 0 }
    }
    if (!c.json) c.write('stderr', UPDATE_USAGE)
    return c.fail('invalid_argument', parsed.error, 2)
  }
  const { id } = parsed.args
  if (!isRenderId(id)) return c.fail('invalid_argument', badId(id), 2)
  const found = await findPage(c.host, id, c.projectRoot)
  if (!isFound(found)) return c.fail('not_found', notFoundMessage(id, found.looked), 3)
  const { loc, html: old } = found
  const source = isAbsolute(parsed.args.file) ? parsed.args.file : resolve(c.cwd, parsed.args.file)
  let bytes: Uint8Array
  try {
    if (statSync(source).size > MAX_PAGE_BYTES) return c.fail('invalid_argument', `${parsed.args.file}: larger than ${MAX_PAGE_BYTES / 1024 / 1024} MB; inline less data`, 2)
    bytes = readFileSync(source)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? c.fail('not_found', `${parsed.args.file}: no such file`, 3) : c.fail('io', `${parsed.args.file}: ${(e as Error).message}`, 1)
  }
  const invalid = validatePage(parsed.args.file, bytes)
  if (invalid) return c.fail('invalid_argument', invalid, 2)
  const html = new TextDecoder('utf-8').decode(bytes)
  const prev = found.meta
  const title = parsed.args.title ?? htmlTitle(html) ?? prev?.title ?? htmlTitle(old) ?? id
  const meta = nextMeta(prev, id, title)
  try {
    // The previous version first (an answer may refer to it), then the page, then the meta (the
    // chat reloads the page when the meta's revision changes).
    await writeBytesAt(c.host, loc, versionRelPath(id, meta.revision - 1), new TextEncoder().encode(old))
    await writeBytesAt(c.host, loc, renderRelPath(id), bytes)
    await writeTextAt(c.host, loc, metaRelPath(id), metaText(meta))
  } catch (e) {
    return c.fail('io', `could not save the page: ${(e as Error).message}`, 1)
  }
  for (const r of prunableVersions(meta.revision)) await removeAt(c.host, loc, versionRelPath(id, r)).catch(() => undefined)
  const warnings = lintPage(html, { title: parsed.args.title, bytes: bytes.length })
  const file = fileOf(loc, renderRelPath(id))
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { id, title, revision: meta.revision, file, source, bytes: bytes.length, projectRoot: meta.projectRoot ?? loc.projectRoot, commands: pageCommands(id), warnings } }))
  else c.write('stdout', `Updated in Agent Chat: ${title} (${id}), revision ${meta.revision}${found.note ? ` ${found.note}` : ''}${warnings.length ? `\n${formatWarnings(warnings)}` : ''}`)
  return { exitCode: 0 }
}

/** `quadflow show data <id> <file.json | json> [--replace]`: push data to a shown page. */
async function pushData(argv: string[], c: Ctx): Promise<{ exitCode: number }> {
  const parsed = parseDataArgs(argv)
  if (!parsed.ok) {
    if (parsed.help) {
      c.write('stdout', DATA_USAGE)
      return { exitCode: 0 }
    }
    if (!c.json) c.write('stderr', DATA_USAGE)
    return c.fail('invalid_argument', parsed.error, 2)
  }
  const { id, file, json, replace, append } = parsed.args
  if (!isRenderId(id)) return c.fail('invalid_argument', badId(id), 2)
  const found = await findPage(c.host, id, c.projectRoot)
  if (!isFound(found)) return c.fail('not_found', notFoundMessage(id, found.looked), 3)
  const { loc } = found
  let text = json
  if (file !== null) {
    try {
      text = readFileSync(isAbsolute(file) ? file : resolve(c.cwd, file), 'utf8')
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? c.fail('not_found', `${file}: no such file`, 3) : c.fail('io', `${file}: ${(e as Error).message}`, 1)
    }
  }
  let data: unknown
  try {
    data = JSON.parse((text ?? '').replace(/^﻿/, ''))
  } catch (e) {
    return c.fail('invalid_argument', `${file ?? 'the data'}: not valid JSON (${(e as Error).message})`, 2)
  }
  const prev = parseDataFile(await readAt(c.host, loc, dataRelPath(id)))
  const next = nextData(prev, data, { replace, append })
  if (!next.ok) return c.fail('invalid_argument', next.error, 2)
  try {
    await writeTextAt(c.host, loc, dataRelPath(id), next.text)
  } catch (e) {
    return c.fail('io', `could not save the data: ${(e as Error).message}`, 1)
  }
  // The meta follows (dataRevision, updatedAt): galleries, cards and agents reading metadata see it.
  const meta = metaAfterData(found.meta, id, next.file, htmlTitle(found.html) ?? id)
  await writeTextAt(c.host, loc, metaRelPath(id), metaText(meta)).catch(() => undefined)
  const keys = next.file.data && typeof next.file.data === 'object' && !Array.isArray(next.file.data) ? Object.keys(next.file.data) : []
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { id, revision: next.file.revision, keys, projectRoot: meta.projectRoot ?? loc.projectRoot } }))
  else c.write('stdout', `Data sent to ${id} (revision ${next.file.revision}${keys.length ? `; keys: ${keys.slice(0, 12).join(', ')}` : ''})${found.note ? ` ${found.note}` : ''}`)
  return { exitCode: 0 }
}

/** `quadflow show pin <id>` / `unpin <id>`. */
async function pin(on: boolean, argv: string[], c: Ctx): Promise<{ exitCode: number }> {
  const id = argv.find((a) => !a.startsWith('-'))
  if (argv.includes('-h') || argv.includes('--help') || !id) {
    const usage = `Usage: quadflow show ${on ? 'pin' : 'unpin'} <id> [--json]\n\n${on ? 'Pin a shown page: it floats over the chat that showed it (picture-in-picture) and comes first in the galleries. It unpins itself once the user answers the page; unpin a dashboard yourself when your task is done.' : 'Unpin a page (do it when the task a pinned dashboard followed is done).'}`
    if (id || argv.includes('-h') || argv.includes('--help')) {
      c.write('stdout', usage)
      return { exitCode: 0 }
    }
    if (!c.json) c.write('stderr', usage)
    return c.fail('invalid_argument', 'missing <id>', 2)
  }
  if (!isRenderId(id)) return c.fail('invalid_argument', badId(id), 2)
  const found = await findPage(c.host, id, c.projectRoot)
  if (!isFound(found)) return c.fail('not_found', notFoundMessage(id, found.looked), 3)
  const title = found.meta?.title ?? htmlTitle(found.html) ?? id
  try {
    await setPin(c.host, pinRoot(found, c.projectRoot), id, title, on)
  } catch (e) {
    return c.fail('io', `could not save the pins: ${(e as Error).message}`, 1)
  }
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { id, pinned: on } }))
  else c.write('stdout', `${on ? 'Pinned' : 'Unpinned'}: ${title} (${id})${found.note ? ` ${found.note}` : ''}`)
  return { exitCode: 0 }
}
