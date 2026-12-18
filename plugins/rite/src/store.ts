/**
 * Shared state of the Rite views (tile, flyout, mini widget), filled through the sidecar
 * (`sidecar/`, which runs the bundled `rite --format json`). One live stream per app: the sidecar
 * keeps `rite watch --all` running and forwards each record as `ui/message`; every record
 * triggers a (debounced) reload of what changed, and a new mention of you raises a toast.
 */
import type { JsonValue, PluginContext } from '@quadflow/plugin-api'
import { create } from 'zustand'
import {
  isMyDm,
  mentions,
  myName,
  type RiteAgent,
  type RiteChannel,
  type RiteClaim,
  type RiteMessage,
  type RiteStatus,
} from './model'

export interface RiteInfo {
  rite: string | null
  bundled: boolean
  version: string | null
  osUser: string
}

interface RiteStore {
  info: RiteInfo | null
  me: string
  error: string | null
  live: boolean
  channels: RiteChannel[]
  agents: RiteAgent[]
  statuses: RiteStatus[]
  claims: RiteClaim[]
  /** Unread messages that mention you, newest last. */
  mentionsOfMe: RiteMessage[]
  /** Unread messages per channel for you (DMs included). */
  unread: Record<string, number>
  /** Loaded history per channel. */
  history: Record<string, RiteMessage[]>
  /** A channel something outside the tile asked it to show (a click on an agent's badge). */
  focus: string | null
  set(p: Partial<RiteStore>): void
}

export const useRite = create<RiteStore>((set) => ({
  info: null,
  me: 'me',
  error: null,
  live: false,
  channels: [],
  agents: [],
  statuses: [],
  claims: [],
  mentionsOfMe: [],
  unread: {},
  history: {},
  focus: null,
  set: (p) => set(p),
}))

export function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return String(e)
}

/** `rite [--agent me] --format json <args>` through the sidecar. */
export function rite<T = JsonValue>(ctx: PluginContext, args: string[], o: { asMe?: boolean; as?: string; cwd?: string } = {}): Promise<T> {
  const params: Record<string, JsonValue> = { args }
  if (o.as) params.agent = o.as
  else if (o.asMe) params.agent = useRite.getState().me
  if (o.cwd) params.cwd = o.cwd
  return ctx.sidecar.request<T>('run', params, { timeoutMs: 20_000 })
}

/**
 * State that must survive the module being loaded again (a plugin update or a dev hot reload runs
 * this file anew while the old copy's listeners are still registered): the previous copy's
 * disposers, run on start, and the ids of messages already shown as a toast, so one message is
 * never toasted twice.
 */
const shared: { dispose: (() => void)[]; toasted: Set<string> } = ((globalThis as Record<string, unknown>).__qfRiteStore ??= {
  dispose: [],
  toasted: new Set<string>(),
}) as { dispose: (() => void)[]; toasted: Set<string> }

let started: Promise<void> | null = null
/** When this window first started rite: messages before it are history, never toasts. */
const startupAt: number = ((globalThis as Record<string, unknown>).__qfRiteStartup ??= Date.now()) as number
const openChannels = new Set<string>()
/** Channels when the stream started; a new one restarts it (older rite `watch --all` misses new channels). */
let watchedChannels = -1
/** Background refresh: catches what the stream cannot see (a first claim, a new channel). */
const POLL_MS = 10_000

/** Connect once: read `info`, settle who you are, start the live stream, load everything. */
export function start(ctx: PluginContext): Promise<void> {
  if (!started) {
    for (const d of shared.dispose.splice(0)) d()
    started = (async () => {
      try {
        const info = await ctx.sidecar.request<RiteInfo>('info')
        const me = myName(ctx.settings.get<string>('postAs'), info.osUser)
        useRite.getState().set({ info, me, error: null })
        if (!info.rite) return
        listen(ctx)
        await watch(ctx)
        await refresh(ctx)
        const poll = setInterval(() => void refresh(ctx), POLL_MS)
        shared.dispose.push(() => clearInterval(poll))
      } catch (e) {
        useRite.getState().set({ error: errorText(e) })
        started = null
      }
    })()
    const settings = ctx.settings.onDidChange((key) => {
      if (key !== 'postAs') return
      const info = useRite.getState().info
      useRite.getState().set({ me: myName(ctx.settings.get<string>('postAs'), info?.osUser) })
      void watch(ctx).then(() => refresh(ctx))
    })
    shared.dispose.push(settings)
  }
  return started
}

async function watch(ctx: PluginContext, restart = false): Promise<void> {
  watchedChannels = -1
  await ctx.sidecar.request('watch', { agent: useRite.getState().me, restart })
  useRite.getState().set({ live: true })
}

let timer: ReturnType<typeof setTimeout> | null = null
let listening = false

function listen(ctx: PluginContext): void {
  if (listening) return
  listening = true
  const onMessage = ctx.sidecar.onNotification('message', (params) => {
    const m = params as unknown as RiteMessage
    const me = useRite.getState().me
    // `rite watch` replays recent history when it (re)starts: only records newer than this
    // session are news, and each message is shown at most once.
    const fresh = Date.parse(m.ts) >= startupAt
    const forMe = m.agent !== me && (mentions(m, me) || isMyDm(m.channel, me))
    if (fresh && forMe && !shared.toasted.has(m.id) && ctx.settings.get<boolean>('notifyMentions') !== false) {
      shared.toasted.add(m.id)
      const dm = isMyDm(m.channel, me)
      ctx.notifications.toast({
        kind: 'info',
        label: dm ? 'Direct message' : 'Mention',
        title: dm ? `${m.agent} sent you a message` : `${m.agent} mentioned you in #${m.channel}`,
        subtitle: dm ? `@${m.agent}` : `#${m.channel}`,
        body: m.body.length > 160 ? `${m.body.slice(0, 157)}…` : m.body,
        icon: 'chat',
        action: { label: 'Open', command: 'rite/open' },
      })
    }
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void refresh(ctx), 250)
  })
  const onEnded = ctx.sidecar.onNotification('watchEnded', () => {
    useRite.getState().set({ live: false })
    setTimeout(() => void watch(ctx).catch((e) => useRite.getState().set({ error: errorText(e) })), 5_000)
  })
  shared.dispose.push(
    onMessage,
    onEnded,
    () => {
      listening = false
      if (timer) clearTimeout(timer)
    },
  )
}

/** Reload channels, agents, statuses, claims, your mentions and the open channels' history. */
export async function refresh(ctx: PluginContext): Promise<void> {
  if (!useRite.getState().info?.rite) return
  try {
    const [ch, ag, st, cl, inbox, all] = await Promise.all([
      rite<{ channels?: RiteChannel[] }>(ctx, ['channels', 'list']),
      rite<{ agents?: RiteAgent[] }>(ctx, ['agents']),
      rite<{ statuses?: RiteStatus[] }>(ctx, ['statuses', 'list']),
      rite<{ claims?: RiteClaim[] }>(ctx, ['claims', 'list']),
      rite<{ mentions?: { message: RiteMessage }[] }>(ctx, ['inbox', '--mentions'], { asMe: true }),
      rite<{ channels?: { channel: string; unread_count?: number }[] }>(ctx, ['inbox', '--all', '--limit-per-channel', '1'], { asMe: true }),
    ])
    const count = (ch.channels ?? []).length
    if (watchedChannels >= 0 && count > watchedChannels) void watch(ctx, true).catch(() => undefined)
    watchedChannels = count
    useRite.getState().set({
      channels: ch.channels ?? [],
      agents: ag.agents ?? [],
      statuses: st.statuses ?? [],
      claims: (cl.claims ?? []).filter((c) => c.active !== false),
      mentionsOfMe: (inbox.mentions ?? []).map((x) => x.message),
      unread: Object.fromEntries((all.channels ?? []).map((c) => [c.channel, c.unread_count ?? 0])),
      error: null,
    })
    await Promise.all([...openChannels].map((c) => loadHistory(ctx, c)))
  } catch (e) {
    useRite.getState().set({ error: errorText(e) })
  }
}

/** Load (and keep following) channel `name`'s last messages. */
export async function loadHistory(ctx: PluginContext, name: string): Promise<void> {
  openChannels.add(name)
  const h = await rite<{ messages?: RiteMessage[] }>(ctx, ['history', name, '-n', '200'])
  useRite.getState().set({ history: { ...useRite.getState().history, [name]: h.messages ?? [] } })
}

export function closeChannel(name: string): void {
  openChannels.delete(name)
}

/** Post `body` as you to `target` (`general`, `@agent`), optionally as a reply. */
export async function send(ctx: PluginContext, target: string, body: string, replyTo?: string): Promise<void> {
  const args = ['send', target, body]
  if (replyTo) args.push('--reply-to', replyTo)
  await rite(ctx, args, { asMe: true })
  await refresh(ctx)
}

/** Mark channel `name` read for you (clears its mentions from the badge). */
export async function markRead(ctx: PluginContext, name: string): Promise<void> {
  await rite(ctx, ['mark-read', name], { asMe: true })
  const me = useRite.getState().me
  const st = useRite.getState()
  st.set({
    mentionsOfMe: st.mentionsOfMe.filter((m) => m.channel !== name || m.agent === me),
    unread: { ...st.unread, [name]: 0 },
  })
}
