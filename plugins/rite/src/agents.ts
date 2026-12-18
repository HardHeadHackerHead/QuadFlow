/**
 * Rite agents in the layout (plugin API 1.13): the agents QuadFlow started with this plugin's
 * settings (`contributes.agentLaunch`, i.e. with rite's hooks) get a badge in their tile header —
 * their rite name, a green dot, amber while messages for them are unread. Clicking it opens
 * their direct messages in the Rite tile. When an agent's terminal goes away, its claims are
 * released and its status cleared, so files are not left blocked for an hour.
 *
 * Runs from activation (`onProject`), without the tile; rite itself is started only once there
 * is an agent to watch.
 *
 * It also wakes idle agents for new messages (wake.ts): hooks only run inside a turn, so an agent
 * that has finished its turn would otherwise never see a reply.
 */
import type { AgentLaunchedWith, PluginContext } from '@quadflow/plugin-api'
import { dmChannel, isMyDm, isSystem, mentions, type RiteMessage } from './model'
import { rite, start, useRite } from './store'
import { decide, memory, nudgeText, record, type Pending, type Phase, type WakeMemory } from './wake'

const POLL_MS = 5_000
/** Between typing the nudge and pressing Enter, so the agent's prompt takes the text first. */
const SUBMIT_DELAY_MS = 150

interface Tracked {
  agents: Map<string, AgentLaunchedWith>
  unread: Map<string, number>
  /** Per agent name (survives the agent moving to another terminal). */
  wake: Map<string, WakeMemory>
  timer: ReturnType<typeof setInterval> | null
}

const shared: Tracked = ((globalThis as Record<string, unknown>).__qfRiteAgents ??= {
  agents: new Map(),
  unread: new Map(),
  wake: new Map(),
  timer: null,
}) as Tracked
shared.wake ??= new Map()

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
  const waking = ready && ctx.settings.get<boolean>('wakeIdleAgents') !== false && ctx.api.has('terminals.write')
  const phases = waking ? await phasesOf(ctx, list.map((a) => a.agentName)) : {}
  for (const a of list) {
    const pending = ready ? await pendingFor(ctx, a.agentName) : []
    const unread = pending.length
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
    const p = phases[a.agentName]
    if (waking && p) await wake(ctx, a, p.phase, p.at, pending)
  }
}

/** Nudge `a` if it is idle with new messages for it (see wake.ts). */
async function wake(ctx: PluginContext, a: AgentLaunchedWith, phase: Phase, phaseAt: number, pending: Pending[]): Promise<void> {
  let mem = shared.wake.get(a.agentName)
  if (!mem) shared.wake.set(a.agentName, (mem = memory()))
  const now = Date.now()
  const d = decide(phase, phaseAt, pending, mem, now)
  if (d.kind === 'capped') {
    if (!mem.capped) {
      mem.capped = true
      ctx.log.warn(`rite: ${a.agentName} was woken for messages too often in the last hour; not waking it again for now`)
      ctx.notifications.toast({
        kind: 'warning',
        title: `Rite: stopped waking ${a.agentName}`,
        subtitle: `@${a.agentName}`,
        body: 'It was woken for messages too often in the last hour. Its messages wait until its next turn.',
        actions: [{ label: 'Open Rite', command: 'rite/open', icon: 'chat', primary: true }],
        duration: 8000,
      })
    }
    return
  }
  if (d.kind !== 'nudge') return
  record(mem, d.messages, now, phaseAt)
  try {
    await ctx.terminals.write(a.terminalId, nudgeText(a.agentName, d.messages))
    await new Promise((r) => setTimeout(r, SUBMIT_DELAY_MS))
    await ctx.terminals.write(a.terminalId, '\r')
    ctx.log.info(`rite: woke ${a.agentName} for ${d.messages.length} message(s)`)
  } catch (e) {
    ctx.log.warn(`rite: could not wake ${a.agentName}:`, e)
  }
}

/** Each agent's phase, as its hooks recorded it (sidecar `phase`). */
async function phasesOf(ctx: PluginContext, agents: string[]): Promise<Record<string, { phase: Phase; at: number }>> {
  if (agents.length === 0) return {}
  try {
    return await ctx.sidecar.request<Record<string, { phase: Phase; at: number }>>('phase', { agents }, { timeoutMs: 5_000 })
  } catch {
    return {}
  }
}

/** Unread direct messages and mentions for `agent`, oldest first. */
async function pendingFor(ctx: PluginContext, agent: string): Promise<Pending[]> {
  try {
    const inbox = await rite<{ channels?: { channel: string; messages?: RiteMessage[] }[] }>(
      ctx,
      ['inbox', '--all', '--limit-per-channel', '50'],
      { as: agent },
    )
    const out: Pending[] = []
    for (const ch of inbox.channels ?? []) {
      const dm = ch.channel.startsWith('_dm_')
      for (const m of ch.messages ?? []) {
        if (m.agent === agent || isSystem(m)) continue
        // rite lists every DM channel, other agents' too: only the agent's own count.
        if (dm ? isMyDm(ch.channel, agent) : mentions(m, agent)) out.push({ id: m.id, from: m.agent, channel: dm ? null : ch.channel })
      }
    }
    return out.sort((x, y) => (x.id < y.id ? -1 : 1))
  } catch {
    return []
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
