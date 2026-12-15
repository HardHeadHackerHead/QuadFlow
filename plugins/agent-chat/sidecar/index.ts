// `quadflow show <file.html> [--title <t>] [--json]` — served by Agent Chat's Node sidecar in CLI
// mode (docs/plugins/cli-commands.md). Copies the page into the project's
// `<data dir>/local/plugins/agent-chat/renders/` (the plugin's `projectPluginLocal` fs scope, written
// through the host so the data folder follows the profile) and prints where; Agent Chat then shows
// the copy inline in the chat. Bundled to bin/sidecar.mjs by `npm run build`.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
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
} from '../src/show/detect.ts'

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
    else write('stdout', `${SHOWN_PREFIX}${title} (${id})\nFile: ${file}`)
    return { exitCode: 0 }
  })
  .run()
