/**
 * Rite agents in the layout (plugin API 1.13): the agents QuadFlow started with this plugin's
 * settings (`contributes.agentLaunch`, i.e. with rite's hooks) get a badge in their tile header —
 * their rite name, a green dot, amber while messages for them are unread. Clicking it opens
 * their direct messages in the Rite tile. When an agent's terminal goes away, its claims are
 * released and its status cleared, so files are not left blocked for an hour.
 *
 * Runs from activation (`onProject`), without the tile; rite itself is started only once there
 * is an agent to watch.
 */
import type { AgentLaunchedWith, PluginContext } from '@quadflow/plugin-api'
import { dmChannel, isMyDm, isSystem, mentions, type RiteMessage } from './model'
import { rite, start, useRite } from './store'

const POLL_MS = 10_000

interface Tracked {
  agents: Map<string, AgentLaunchedWith>
  unread: Map<string, number>
  timer: ReturnType<typeof setInterval> | null
}

const shared: Tracked = ((globalThis as Record<string, unknown>).__qfRiteAgents ??= {
  agents: new Map(),
  unread: new Map(),
  timer: null,
}) as Tracked

/** Start following the plugin's agents (idempotent; replaces a previous copy's timer). */
export function trackAgents(ctx: PluginContext): () => void {
  if (!ctx.api.has('agents.launchedWith') || !ctx.api.has('ui.decorate')) return () => undefined
  if (shared.timer) clearInterval(shared.timer)
  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      await sync(ctx)
    } finally {
      busy = false
    }
  }
  shared.timer = setInterval(() => void tick(), POLL_MS)
  void tick()
  return () => {
    if (shared.timer) clearInterval(shared.timer)
    shared.timer = null
  }
}

async function sync(ctx: PluginContext): Promise<void> {
  const list = await ctx.agents.launchedWith().catch(() => null)
  if (!list) return
  if (list.length > 0) await start(ctx)
  const ready = !!useRite.getState().info?.rite
  const live = new Map(list.map((a) => [a.terminalId, a]))
  for (const [terminalId, a] of shared.agents) {
    if (live.has(terminalId)) continue
    ctx.ui.decorate(terminalId, null, 'agent')
    shared.unread.delete(terminalId)
    // The same session may live on in another terminal (resumed): keep its claims then.
    if (ready && ![...live.values()].some((x) => x.agentName === a.agentName)) void release(ctx, a.agentName)
  }
  shared.agents = live
  for (const a of list) {
    const unread = ready ? await unreadFor(ctx, a.agentName) : 0
    shared.unread.set(a.terminalId, unread)
    ctx.ui.decorate(
      a.terminalId,
      {
        dot: unread > 0 ? 'warning' : 'success',
        label: a.agentName,
        tooltip:
          `rite agent ${a.agentName} · message hooks on` +
          (unread > 0 ? `\n${unread} unread message${unread === 1 ? '' : 's'} for it` : '') +
          '\nClick to open its direct messages',
        command: 'open',
      },
      'agent',
    )
  }
}

/** Unread direct messages and mentions for `agent`. */
async function unreadFor(ctx: PluginContext, agent: string): Promise<number> {
  try {
    const inbox = await rite<{ channels?: { channel: string; messages?: RiteMessage[] }[] }>(
      ctx,
      ['inbox', '--all', '--limit-per-channel', '50'],
      { as: agent },
    )
    let n = 0
    for (const ch of inbox.channels ?? []) {
      for (const m of ch.messages ?? []) {
        if (m.agent === agent || isSystem(m)) continue
        // rite lists every DM channel, other agents' too: only the agent's own count.
        if (isMyDm(ch.channel, agent) || (!ch.channel.startsWith('_dm_') && mentions(m, agent))) n++
      }
    }
    return n
  } catch {
    return 0
  }
}

async function release(ctx: PluginContext, agent: string): Promise<void> {
  await rite(ctx, ['claims', 'release', '--all'], { as: agent }).catch(() => undefined)
  await rite(ctx, ['statuses', 'clear'], { as: agent }).catch(() => undefined)
}

/** `open` with `{ tileId }` from a badge: show that agent's direct messages. */
export function focusAgent(tileId: unknown): void {
  const a = typeof tileId === 'string' ? shared.agents.get(tileId) : undefined
  if (!a) return
  useRite.getState().set({ focus: dmChannel(useRite.getState().me, a.agentName) })
}
