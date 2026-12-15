/**
 * `usage` hook (agent-providers.md §9): run the detected `claude` in a hidden
 * plugin terminal, open `/usage`, replay the terminal output onto a virtual
 * screen (./screen.ts), read every rate-limit window off it (./usageParse.ts),
 * `/exit`. No prompt is sent.
 *
 * Every run leaves a small session file (`/usage`, `/exit`) in Claude Code's
 * folder for the directory it ran in. It runs in the home folder, so those
 * files collect in one place instead of in the user's project histories
 * (thousands a month with a 5-minute background refresh). If Claude Code asks
 * to trust the home folder, the check falls back to the active project's
 * folder, as before, for the rest of the app session.
 */
import type { AgentUsageSnapshot, PluginContext } from '@quadflow/plugin-api'
import { PROVIDER_ID, homeFromSessionRoot, isWindows } from './paths'
import { renderScreen } from './screen'
import { USAGE_LOADING, parseUsageScreen } from './usageParse'

/** Tall enough that the whole panel stays on screen (redraws cannot reach scrolled-off lines). */
const COLS = 120
const ROWS = 100

const TRUST_PROMPT = /trust this folder/i
const PCT = /\d+(?:\.\d+)?\s*%\s*used\b/i

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Set once Claude Code asked to trust the home folder: use the project folder until restart. */
let homeNeedsTrust = false

async function homeDir(ctx: PluginContext): Promise<string | null> {
  const roots = await ctx.agents.sessionRoots().catch(() => [])
  const r = roots.find((x) => x.providerId === PROVIDER_ID)
  return r ? homeFromSessionRoot(r.root) : null
}

/** Resolves once no output arrived for `idleMs` (or after `maxMs`), or `until()` holds. */
async function waitIdle(lastData: () => number, idleMs: number, maxMs: number, until?: () => boolean) {
  const start = Date.now()
  while (Date.now() - start < maxMs) {
    if (until?.()) return
    if (Date.now() - lastData() >= idleMs) return
    await sleep(100)
  }
}

export async function fetchUsage(ctx: PluginContext): Promise<AgentUsageSnapshot | null> {
  const det = await ctx.agents.detect(PROVIDER_ID)
  if (!det.installed || !det.path) return null
  const home = homeNeedsTrust ? null : await homeDir(ctx)
  if (home) {
    const r = await runUsage(ctx, det.path, home)
    if (r !== 'trust') return r
    homeNeedsTrust = true
    ctx.log.info('usage: Claude Code asks whether to trust the home folder; checking usage from the project folder instead')
  }
  const r = await runUsage(ctx, det.path, undefined)
  return r === 'trust' ? null : r
}

/** One `/usage` read with `claude` started in `cwd` (default: the active project). `'trust'`: the trust dialog came up (and was cancelled). */
async function runUsage(ctx: PluginContext, claudePath: string, cwd: string | undefined): Promise<AgentUsageSnapshot | null | 'trust'> {
  const win = isWindows()
  // cmd runs npm `.cmd` shims and native exes alike; the path comes from the
  // core's detection, which rejects quotes and shell metacharacters.
  const term = await ctx.terminals.spawn({
    placement: 'none',
    shell: win ? 'cmd' : 'sh',
    cols: COLS,
    rows: ROWS,
    env: { TERM: 'dumb', NO_COLOR: '1' },
    title: 'Claude usage',
    ...(cwd ? { cwd } : {}),
  })
  let out = ''
  let last = Date.now()
  const off = ctx.terminals.onData(term.id, (chunk) => {
    out += chunk
    last = Date.now()
  })
  const screenText = () => renderScreen(out, COLS, ROWS)
  try {
    await waitIdle(() => last, 600, 3000)
    const cmd = win ? `"${claudePath}"` : `'${claudePath}'`
    await ctx.terminals.write(term.id, `${cmd}\r`)
    // Startup: wait for the TUI to settle.
    await sleep(2500)
    await waitIdle(() => last, 1200, 8000)
    // Never answer Claude Code's folder-trust dialog on the user's behalf:
    // cancel it (= exit) and report "no data".
    if (TRUST_PROMPT.test(screenText().join('\n'))) {
      if (!cwd) ctx.log.warn('usage: Claude Code asks whether to trust this folder; open a Claude session here once to enable usage')
      await ctx.terminals.write(term.id, '\x1b')
      await sleep(500)
      return 'trust'
    }
    await ctx.terminals.write(term.id, '/usage\r')
    await sleep(1500)
    // The panel first shows cached numbers with "Refreshing…", then redraws
    // only the changed cells. Wait for a quiet screen without a loading marker.
    const settled = () => {
      if (Date.now() - last < 1000) return false
      const text = screenText().join('\n')
      return PCT.test(text) && !USAGE_LOADING.test(text)
    }
    await waitIdle(() => last, 4000, 15000, settled)
    const parsed = parseUsageScreen(screenText(), Date.now())
    await ctx.terminals.write(term.id, '\x1b')
    await sleep(200)
    await ctx.terminals.write(term.id, '/exit\r')
    await sleep(800)
    if (parsed.windows.length === 0) {
      ctx.log.warn('usage: no windows found in /usage output', { tail: screenText().slice(-30).join('\n') })
      return null
    }
    return {
      providerId: PROVIDER_ID,
      fetchedAt: Date.now(),
      ...(parsed.plan ? { plan: parsed.plan } : {}),
      windows: parsed.windows,
    }
  } finally {
    off()
    await ctx.terminals.kill(term.id).catch(() => {})
  }
}
