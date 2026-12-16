// `quadflow show snapshot`: render a page the way Agent Chat does and write a PNG the agent can
// look at. The document is the one the chat writes into its frame (page.ts `buildPageHtml` with
// the same kit, theme tokens and Content-Security-Policy); it is rendered by a headless Chromium
// (Microsoft Edge on Windows: the engine of WebView2, QuadFlow's view) with a throwaway profile,
// no window and no focus, driven over the DevTools protocol. Nothing goes to the network (the
// policy blocks it, as in the chat). The browser process tree is ours and is closed afterwards.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export interface RenderProblem {
  code: string
  message: string
  hint: string
}
export interface SnapshotResult {
  /** The frame width and the height captured (the chat caps a frame at `maxHeight`). */
  width: number
  height: number
  /** The page's full content height. */
  contentHeight: number
  problems: RenderProblem[]
}

/** Chromium-based browsers to render with, best first (`QUADFLOW_SHOW_BROWSER` wins). */
export function browserCandidates(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const out: string[] = []
  if (env.QUADFLOW_SHOW_BROWSER) out.push(env.QUADFLOW_SHOW_BROWSER)
  if (platform === 'win32') {
    const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean) as string[]
    for (const r of roots) out.push(join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    for (const r of roots) out.push(join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    for (const r of roots) out.push(join(r, 'Chromium', 'Application', 'chrome.exe'))
  } else if (platform === 'darwin') {
    for (const app of ['Microsoft Edge', 'Google Chrome', 'Chromium', 'Brave Browser'])
      out.push(`/Applications/${app}.app/Contents/MacOS/${app}`)
  } else {
    for (const bin of ['microsoft-edge', 'microsoft-edge-stable', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser']) {
      for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) out.push(join(dir, bin))
    }
  }
  return out
}

export function findBrowser(env: NodeJS.ProcessEnv = process.env): string | null {
  return browserCandidates(env).find((p) => existsSync(p)) ?? null
}

/** Minimal DevTools protocol client over one WebSocket (Node 22's global WebSocket). */
class Cdp {
  private next = 1
  private waits = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>()
  private listeners: ((m: { method: string; params: Record<string, unknown> }) => void)[] = []
  private ws: WebSocket
  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown> }
      if (m.id !== undefined) {
        const w = this.waits.get(m.id)
        this.waits.delete(m.id)
        if (m.error) w?.fail(new Error(m.error.message))
        else w?.ok(m.result)
      } else if (m.method) for (const l of this.listeners) l({ method: m.method, params: m.params ?? {} })
    })
    ws.addEventListener('close', () => {
      for (const w of this.waits.values()) w.fail(new Error('the browser closed the connection'))
      this.waits.clear()
    })
  }
  static open(url: string, timeoutMs: number): Promise<Cdp> {
    return new Promise((ok, fail) => {
      const ws = new WebSocket(url)
      const t = setTimeout(() => fail(new Error('timed out connecting to the browser')), timeoutMs)
      ws.addEventListener('open', () => {
        clearTimeout(t)
        ok(new Cdp(ws))
      })
      ws.addEventListener('error', () => {
        clearTimeout(t)
        fail(new Error('could not connect to the browser'))
      })
    })
  }
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.next++
    return new Promise<T>((ok, fail) => {
      this.waits.set(id, { ok: ok as (v: unknown) => void, fail })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  on(fn: (m: { method: string; params: Record<string, unknown> }) => void) {
    this.listeners.push(fn)
  }
  once(method: string, timeoutMs: number): Promise<Record<string, unknown>> {
    return new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error(`timed out waiting for ${method}`)), timeoutMs)
      this.listeners.push((m) => {
        if (m.method !== method) return
        clearTimeout(t)
        ok(m.params)
      })
    })
  }
  close() {
    try {
      this.ws.close()
    } catch {
      /* closed */
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function killTree(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
  }
}

/**
 * Render `doc` (a complete document: the page with the chat's injections) at `width` CSS px and
 * write a PNG of up to `maxHeight` px to `out`. `check` is the layout check (kit/check.js), run in
 * the page once it settled.
 */
export async function renderSnapshot(o: {
  doc: string
  width: number
  maxHeight: number
  out: string
  mode: 'dark' | 'light'
  check: string
  browser: string
  scale?: number
  timeoutMs?: number
}): Promise<SnapshotResult> {
  if (typeof WebSocket !== 'function') throw new Error('rendering a snapshot needs Node.js 22 or later (for its WebSocket)')
  const timeout = o.timeoutMs ?? 30_000
  const dir = mkdtempSync(join(tmpdir(), 'qf-show-snap-'))
  const page = join(dir, 'page.html')
  writeFileSync(page, o.doc)
  const profile = join(dir, 'profile')
  const child = spawn(
    o.browser,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-default-apps',
      '--disable-features=Translate,MediaRouter,OptimizationHints',
      '--mute-audio',
      '--hide-scrollbars',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' },
  )
  let cdp: Cdp | null = null
  try {
    const exited = new Promise<never>((_, fail) => child.once('exit', (c) => fail(new Error(`the browser exited (code ${c})`))))
    exited.catch(() => undefined)
    // The browser writes its port to DevToolsActivePort in the profile.
    const portFile = join(profile, 'DevToolsActivePort')
    let port = 0
    for (const end = Date.now() + timeout; !port; ) {
      if (Date.now() > end) throw new Error('the browser did not start in time')
      if (child.exitCode !== null) throw new Error(`the browser exited (code ${child.exitCode})`)
      if (existsSync(portFile)) port = Number.parseInt(readFileSync(portFile, 'utf8').split(/\r?\n/)[0], 10) || 0
      if (!port) await sleep(100)
    }
    let target: { webSocketDebuggerUrl?: string; type?: string } | undefined
    for (const end = Date.now() + timeout; !target; ) {
      const list = (await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => [])) as { webSocketDebuggerUrl?: string; type?: string }[]
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (!target) {
        if (Date.now() > end) throw new Error('the browser has no page to render in')
        await sleep(100)
      }
    }
    cdp = await Cdp.open(target.webSocketDebuggerUrl!, timeout)
    await cdp.send('Page.enable')
    const scale = o.scale ?? 1
    const metrics = (height: number) => cdp!.send('Emulation.setDeviceMetricsOverride', { width: o.width, height, deviceScaleFactor: scale, mobile: false })
    await metrics(Math.min(o.maxHeight, 900))
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: o.mode }] })
    const loaded = cdp.once('Page.loadEventFired', timeout)
    await cdp.send('Page.navigate', { url: pathToFileURL(page).href })
    await Promise.race([loaded, exited])
    const settle = `new Promise((r) => (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300)))))`
    await cdp.send('Runtime.evaluate', { expression: settle, awaitPromise: true })
    const run = async () => {
      const r = await cdp!.send<{ result: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression: o.check, returnByValue: true, awaitPromise: true })
      const v = r.result.value as { width: number; height: number; problems: RenderProblem[] } | undefined
      if (!v || typeof v.height !== 'number') throw new Error(`the layout check failed: ${r.exceptionDetails?.exception?.description ?? r.exceptionDetails?.text ?? 'no result'}`)
      return v
    }
    let res = await run()
    const height = Math.max(24, Math.min(o.maxHeight, res.height))
    await metrics(height)
    // Fluid pages reflow at the final height (vh units, charts): measure again.
    await cdp.send('Runtime.evaluate', { expression: settle, awaitPromise: true })
    res = await run()
    const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    writeFileSync(o.out, Buffer.from(shot.data, 'base64'))
    const problems = [...res.problems]
    return { width: o.width, height, contentHeight: res.height, problems }
  } finally {
    if (cdp) {
      await cdp.send('Browser.close').catch(() => undefined)
      cdp.close()
    }
    for (let i = 0; i < 20 && child.exitCode === null; i++) await sleep(100)
    killTree(child)
    for (let i = 0; i < 10; i++) {
      try {
        rmSync(dir, { recursive: true, force: true })
        break
      } catch {
        await sleep(200)
      }
    }
  }
}
