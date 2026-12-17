// `quadflow show <file.html> [--title <t>] [--json]` and `quadflow show answer <id> [--wait <s>]
// [--draft] [--json]` — served by Agent Chat's Node sidecar in CLI mode (docs/plugins/cli-commands.md). Copies the page into the project's
// `<data dir>/local/plugins/agent-chat/renders/` (the plugin's `projectPluginLocal` fs scope, written
// through the host so the data folder follows the profile) and prints where; Agent Chat then shows
// the copy inline in the chat. `show answer` reads the answer the chat saved next to it
// (src/show/answer.ts). Bundled to bin/sidecar.mjs by `npm run build`.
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

const PLUGIN_ID = 'agent-chat'

interface RunParams {
  argv?: string[]
  cwd?: string
  json?: boolean
  projectRoot?: string | null
}

createServer()
  .onInitialize(() => ({ capabilities: { cli: true } }))
  .onRequest('cli/run', async ({ argv = [], cwd = process.cwd(), json = false, projectRoot = null }: RunParams = {}, host) => {
    const write = (stream: 'stdout' | 'stderr', text: string) => host.notify('cli/output', { stream, text: text.endsWith('\n') ? text : `${text}\n` })
    const fail = (code: string, message: string, exitCode: number) => {
      if (json) write('stdout', JSON.stringify({ ok: false, error: { code, message } }))
      else write('stderr', `error: ${message}`)
      return { exitCode }
    }

    if (argv[0] === 'answer') return answer(argv.slice(1), { json, projectRoot, write, fail, host })
    if (argv[0] === 'kit') return kit(argv.slice(1), { json, write, fail })
    if (argv[0] === 'snapshot') return snapshot(argv.slice(1), { json, projectRoot, cwd, write, fail, host })
    if (argv[0] === 'feedback') return feedback(argv.slice(1), { json, projectRoot, write, fail, host })
    if (argv[0] === 'update') return update(argv.slice(1), { json, projectRoot, cwd, write, fail, host })
    if (argv[0] === 'data') return pushData(argv.slice(1), { json, projectRoot, cwd, write, fail, host })
    if (argv[0] === 'pin' || argv[0] === 'unpin') return pin(argv[0] === 'pin', argv.slice(1), { json, projectRoot, write, fail, host })

    const parsed = parseShowArgs(argv)
    if (!parsed.ok) {
      if (parsed.help) {
        write('stdout', SHOW_USAGE)
        return { exitCode: 0 }
      }
      if (!json) write('stderr', SHOW_USAGE)
      return fail('invalid_argument', parsed.error, 2)
    }
    if (!projectRoot) return fail('not_in_project', 'not in a QuadFlow project (no .quadflow/config.json above this folder); use --project <dir>', 5)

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
    const id = newRenderId(title)
    const rel = renderRelPath(id)
    try {
      await host.call('fs.writeBytes', { path: rel, scope: 'projectPluginLocal', contentBase64: Buffer.from(bytes).toString('base64') })
    } catch (e) {
      return fail('io', `could not save the page: ${(e as Error).message}`, 1)
    }

    // Live pages and pins (best effort: the page is shown either way).
    await host.call('fs.writeText', { path: metaRelPath(id), scope: 'projectPluginLocal', content: metaText(newMeta(id, title)) }).catch(() => undefined)
    if (parsed.args.pin) await setPin(host, id, title, true).catch(() => undefined)
    const file = absPath(projectRoot, rel)

    // Checked, never refused: the agent fixes what it can and shows the page again.
    const warnings = lintPage(html, { title: parsed.args.title, bytes: bytes.length })
    if (json) write('stdout', JSON.stringify({ ok: true, data: { id, title, file, source, bytes: bytes.length, warnings } }))
    else {
      const extra = warnings.length ? `\n${formatWarnings(warnings)}` : ''
      write('stdout', `${SHOWN_PREFIX}${title} (${id})\nFile: ${file}\nId: ${id}  (its answer: quadflow show answer ${id}; update it: quadflow show update ${id} <file>)${parsed.args.pin ? '\nPinned.' : ''}${extra}`)
    }
    return { exitCode: 0 }
  })
  .run()

interface HostLike {
  call(method: string, params?: unknown): Promise<unknown>
}
interface AnswerCtx {
  json: boolean
  projectRoot: string | null
  write: (stream: 'stdout' | 'stderr', text: string) => void
  fail: (code: string, message: string, exitCode: number) => { exitCode: number }
  host: HostLike
}

async function readScoped(host: HostLike, path: string): Promise<string | null> {
  try {
    const st = (await host.call('fs.stat', { path, scope: 'projectPluginLocal' })) as { kind?: string } | null
    if (!st || st.kind !== 'file') return null
    return (await host.call('fs.readText', { path, scope: 'projectPluginLocal' })) as string
  } catch {
    return null
  }
}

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
  if (!isRenderId(id)) return c.fail('invalid_argument', `${id}: not a page id (the id \`quadflow show\` printed, e.g. 20261215-143012-k3f9-layout)`, 2)
  if (!c.projectRoot) return c.fail('not_in_project', 'not in a QuadFlow project (no .quadflow/config.json above this folder); use --project <dir>', 5)
  const html = await readScoped(c.host, renderRelPath(id))
  if (html === null) return c.fail('not_found', `no page ${id} in this project (was it shown from another folder? run the command there, or pass --project)`, 3)
  const title = htmlTitle(html) ?? id
  const meta = parseMeta(await readScoped(c.host, metaRelPath(id)))
  const read = async (): Promise<AnswerFile | null> => parseAnswerFile(await readScoped(c.host, answerRelPath(id)))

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
      })
      attention = true
    } catch {
      // An older QuadFlow: the chat still sees the marker.
    }
    const marker = { ...waitingMarker(id, title, pid, wait), ...(attention ? { attention: true } : {}) }
    const clear = async () => {
      try {
        await c.host.call('fs.remove', { path: waitingRelPath(id), scope: 'projectPluginLocal' })
      } catch {
        /* already gone */
      }
      if (attention) await c.host.call('notifications.projectAttention', { id, item: null }).catch(() => undefined)
    }
    try {
      await c.host.call('fs.writeText', { path: waitingRelPath(id), scope: 'projectPluginLocal', content: JSON.stringify(marker) })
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
const KIT_EXAMPLES = ['form', 'steps', 'question', 'options', 'dashboard', 'live'] as const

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
async function snapshot(argv: string[], c: Ctx & { cwd: string }): Promise<{ exitCode: number }> {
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
    if (!c.projectRoot) return c.fail('not_in_project', 'not in a QuadFlow project (no .quadflow/config.json above this folder); use --project <dir>', 5)
    html = await readScope(c.host, renderRelPath(a.target), 'projectPluginLocal')
    if (html === null) return c.fail('not_found', `no page ${a.target} in this project (was it shown from another folder? run the command there, or pass --project)`, 3)
    const f = parseAnswerFile(await readScope(c.host, answerRelPath(a.target), 'projectPluginLocal'))
    if (f) init = { ...init, answer: { status: f.status, revision: f.revision, data: f.data }, editing: answerState(f) === 'editing' }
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

/**
 * Pin or unpin a page in the project's pins.json (read, change, write). Pins made here are the
 * agent's: they unpin themselves once the user answers the page (a pin the user made stays theirs).
 */
async function setPin(host: HostLike, id: string, title: string, on: boolean): Promise<void> {
  const pins = parsePins(await readScoped(host, PINS_FILE))
  const mine = pins.find((p) => p.id === id)
  await host.call('fs.writeText', { path: PINS_FILE, scope: 'projectPluginLocal', content: pinsText(setPinned(pins, id, on, title, new Date(), { by: mine && mine.by !== 'agent' ? 'user' : 'agent' })) })
}

const NOT_IN_PROJECT = 'not in a QuadFlow project (no .quadflow/config.json above this folder); use --project <dir>'
const noPage = (id: string) => `no page ${id} in this project (was it shown from another folder? run the command there, or pass --project)`
const badId = (id: string) => `${id}: not a page id (the id \`quadflow show\` printed, e.g. 20261215-143012-k3f9-layout)`

/** `quadflow show update <id> <file.html> [--title <t>]`: replace a shown page in place. */
async function update(argv: string[], c: Ctx & { cwd: string }): Promise<{ exitCode: number }> {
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
  if (!c.projectRoot) return c.fail('not_in_project', NOT_IN_PROJECT, 5)
  const old = await readScoped(c.host, renderRelPath(id))
  if (old === null) return c.fail('not_found', noPage(id), 3)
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
  const prev = parseMeta(await readScoped(c.host, metaRelPath(id)))
  const title = parsed.args.title ?? htmlTitle(html) ?? prev?.title ?? htmlTitle(old) ?? id
  const meta = nextMeta(prev, id, title)
  const b64 = (t: string) => Buffer.from(t).toString('base64')
  try {
    // The previous version first (an answer may refer to it), then the page, then the meta (the
    // chat reloads the page when the meta's revision changes).
    await c.host.call('fs.writeBytes', { path: versionRelPath(id, meta.revision - 1), scope: 'projectPluginLocal', contentBase64: b64(old) })
    await c.host.call('fs.writeBytes', { path: renderRelPath(id), scope: 'projectPluginLocal', contentBase64: Buffer.from(bytes).toString('base64') })
    await c.host.call('fs.writeText', { path: metaRelPath(id), scope: 'projectPluginLocal', content: metaText(meta) })
  } catch (e) {
    return c.fail('io', `could not save the page: ${(e as Error).message}`, 1)
  }
  for (const r of prunableVersions(meta.revision)) await c.host.call('fs.remove', { path: versionRelPath(id, r), scope: 'projectPluginLocal' }).catch(() => undefined)
  const warnings = lintPage(html, { title: parsed.args.title, bytes: bytes.length })
  const file = absPath(c.projectRoot, renderRelPath(id))
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { id, title, revision: meta.revision, file, source, bytes: bytes.length, warnings } }))
  else c.write('stdout', `Updated in Agent Chat: ${title} (${id}), revision ${meta.revision}${warnings.length ? `\n${formatWarnings(warnings)}` : ''}`)
  return { exitCode: 0 }
}

/** `quadflow show data <id> <file.json | json> [--replace]`: push data to a shown page. */
async function pushData(argv: string[], c: Ctx & { cwd: string }): Promise<{ exitCode: number }> {
  const parsed = parseDataArgs(argv)
  if (!parsed.ok) {
    if (parsed.help) {
      c.write('stdout', DATA_USAGE)
      return { exitCode: 0 }
    }
    if (!c.json) c.write('stderr', DATA_USAGE)
    return c.fail('invalid_argument', parsed.error, 2)
  }
  const { id, file, json, replace } = parsed.args
  if (!isRenderId(id)) return c.fail('invalid_argument', badId(id), 2)
  if (!c.projectRoot) return c.fail('not_in_project', NOT_IN_PROJECT, 5)
  const st = (await c.host.call('fs.stat', { path: renderRelPath(id), scope: 'projectPluginLocal' }).catch(() => null)) as { kind?: string } | null
  if (!st || st.kind !== 'file') return c.fail('not_found', noPage(id), 3)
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
  const prev = parseDataFile(await readScoped(c.host, dataRelPath(id)))
  const next = nextData(prev, data, { replace })
  if (!next.ok) return c.fail('invalid_argument', next.error, 2)
  try {
    await c.host.call('fs.writeText', { path: dataRelPath(id), scope: 'projectPluginLocal', content: next.text })
  } catch (e) {
    return c.fail('io', `could not save the data: ${(e as Error).message}`, 1)
  }
  const keys = next.file.data && typeof next.file.data === 'object' && !Array.isArray(next.file.data) ? Object.keys(next.file.data) : []
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { id, revision: next.file.revision, keys } }))
  else c.write('stdout', `Data sent to ${id} (revision ${next.file.revision}${keys.length ? `; keys: ${keys.slice(0, 12).join(', ')}` : ''})`)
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
  if (!c.projectRoot) return c.fail('not_in_project', NOT_IN_PROJECT, 5)
  const html = await readScoped(c.host, renderRelPath(id))
  if (html === null) return c.fail('not_found', noPage(id), 3)
  const title = parseMeta(await readScoped(c.host, metaRelPath(id)))?.title ?? htmlTitle(html) ?? id
  try {
    await setPin(c.host, id, title, on)
  } catch (e) {
    return c.fail('io', `could not save the pins: ${(e as Error).message}`, 1)
  }
  if (c.json) c.write('stdout', JSON.stringify({ ok: true, data: { id, pinned: on } }))
  else c.write('stdout', `${on ? 'Pinned' : 'Unpinned'}: ${title} (${id})`)
  return { exitCode: 0 }
}
