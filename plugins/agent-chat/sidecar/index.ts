// `quadflow show <file.html> [--title <t>] [--json]` and `quadflow show answer <id> [--wait <s>]
// [--draft] [--json]` — served by Agent Chat's Node sidecar in CLI mode (docs/plugins/cli-commands.md). Copies the page into the project's
// `<data dir>/local/plugins/agent-chat/renders/` (the plugin's `projectPluginLocal` fs scope, written
// through the host so the data folder follows the profile) and prints where; Agent Chat then shows
// the copy inline in the chat. `show answer` reads the answer the chat saved next to it
// (src/show/answer.ts). Bundled to bin/sidecar.mjs by `npm run build`.
import { existsSync, readFileSync, statSync } from 'node:fs'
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
  type AnswerFile,
} from '../src/show/answer.ts'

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

    // Where the host put it (the data folder depends on the profile).
    const candidates = [process.env.QUADFLOW_PROFILE, 'release', 'dev'].map((p) =>
      join(projectRoot, projectDataDirName(p), 'local', 'plugins', PLUGIN_ID, ...rel.split('/')),
    )
    const file = candidates.find((c) => existsSync(c)) ?? candidates[0]

    if (json) write('stdout', JSON.stringify({ ok: true, data: { id, title, file, source, bytes: bytes.length } }))
    else write('stdout', `${SHOWN_PREFIX}${title} (${id})\nFile: ${file}\nId: ${id}  (its answer: quadflow show answer ${id})`)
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
  const report = answerReport(id, title, file, { draft })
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
const KIT_EXAMPLES = ['form', 'options', 'dashboard'] as const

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
