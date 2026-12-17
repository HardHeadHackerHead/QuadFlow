/**
 * Pure helpers over rite's JSON output (`rite --format json …`): no host calls, no React, so
 * they are tested with `node --test`. Shapes follow rite 0.37; fields this plugin does not use
 * are ignored and missing optional fields are tolerated.
 */

/** The context module that turns rite on for a project (`agentContextDocs[0]` → `rite.chat`). */
export const MODULE = 'rite.chat'

export interface RiteChannel {
  name: string
  is_dm?: boolean
  message_count?: number
  last_activity?: string | null
}

export interface RiteMessage {
  id: string
  ts: string
  agent: string
  channel: string
  body: string
  mentions?: string[]
  labels?: string[]
  reply_to?: string | null
  meta?: { type?: string; patterns?: string[] } | null
}

export interface RiteClaim {
  agent: string
  patterns: string[]
  active?: boolean
  expires_in_secs?: number | null
  message?: string | null
  stale?: boolean
}

export interface RiteAgent {
  name: string
  last_seen?: string | null
  message_count?: number
  active?: boolean
}

export interface RiteStatus {
  agent: string
  message: string
  active?: boolean
}

/** rite's DM channel for two agents: `_dm_<a>_<b>`, names sorted. */
export function dmChannel(a: string, b: string): string {
  const [x, y] = [a, b].sort()
  return `_dm_${x}_${y}`
}

/** The other party of DM channel `name` as seen by `me`; `null` for a regular channel. */
export function dmPeer(name: string, me: string): string | null {
  if (!name.startsWith('_dm_')) return null
  const rest = name.slice(4)
  if (rest.startsWith(`${me}_`)) return rest.slice(me.length + 1)
  if (rest.endsWith(`_${me}`)) return rest.slice(0, -(me.length + 1))
  return rest.replace('_', ' ↔ ')
}

/** The two agents of DM channel `name` (`_dm_<a>_<b>`), `null` for a regular channel. */
export function dmPair(name: string): [string, string] | null {
  if (!name.startsWith('_dm_')) return null
  const parts = name.slice(4).split('_')
  return parts.length === 2 && parts[0] && parts[1] ? [parts[0], parts[1]] : null
}

/** Is `name` a DM that `me` takes part in? */
export function isMyDm(name: string, me: string): boolean {
  return name.startsWith('_dm_') && (name.startsWith(`_dm_${me}_`) || name.endsWith(`_${me}`))
}

/** Where to send to reach channel `name` as `me`: `@peer` for a DM, else the channel. */
export function sendTarget(name: string, me: string): string {
  const peer = dmPeer(name, me)
  return peer && isMyDm(name, me) ? `@${peer}` : name
}

/**
 * The project's channel name: rite channel names are lowercase letters, digits and hyphens
 * (`#quadcode`, `#my-app`). `null` when nothing usable is left.
 */
export function projectChannel(projectName: string | null | undefined): string | null {
  const slug = (projectName ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return slug || null
}

/** Does `m` mention `name` (rite's own list, or an `@name` in the body as a fallback)? */
export function mentions(m: Pick<RiteMessage, 'body' | 'mentions'>, name: string): boolean {
  if (m.mentions?.includes(name)) return true
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^A-Za-z0-9_-])@${esc}(?![A-Za-z0-9_-])`, 'i').test(m.body)
}

/** A claim, release or other system record rite writes into a channel (`meta.type`). */
export function isSystem(m: RiteMessage): boolean {
  return !!m.meta?.type
}

/**
 * The channels to list, in order: the project's channel, `general`, other channels by recent
 * activity; then `me`'s DMs by activity; then the DMs between other agents (`others`), which the
 * person running QuadFlow can read but not post in. rite's own `claims` log is left out (the
 * people panel shows claims).
 */
export function sortChannels(
  channels: RiteChannel[],
  me: string,
  project: string | null,
): { channels: RiteChannel[]; dms: RiteChannel[]; others: RiteChannel[] } {
  const recent = (a: RiteChannel, b: RiteChannel) => (b.last_activity ?? '').localeCompare(a.last_activity ?? '')
  const rank = (c: RiteChannel) => (c.name === project ? 0 : c.name === 'general' ? 1 : 2)
  const regular = channels
    .filter((c) => !c.name.startsWith('_dm_') && c.name !== 'claims')
    .sort((a, b) => rank(a) - rank(b) || recent(a, b))
  const dms = channels.filter((c) => isMyDm(c.name, me)).sort(recent)
  const others = channels.filter((c) => c.name.startsWith('_dm_') && !isMyDm(c.name, me)).sort(recent)
  return { channels: regular, dms, others }
}

export interface Thread {
  root: RiteMessage
  replies: RiteMessage[]
}

/**
 * Group a channel's messages into threads: a reply goes under the message it answers when that
 * message is in `messages`, else it stands on its own (its parent is older than the page loaded
 * or not synced). Roots keep their order; replies are oldest first.
 */
export function threads(messages: RiteMessage[]): Thread[] {
  const byId = new Map(messages.map((m) => [m.id, m]))
  const rootOf = (m: RiteMessage): RiteMessage => {
    let cur = m
    const seen = new Set<string>()
    while (cur.reply_to && byId.has(cur.reply_to) && !seen.has(cur.id)) {
      seen.add(cur.id)
      cur = byId.get(cur.reply_to)!
    }
    return cur
  }
  const out: Thread[] = []
  const index = new Map<string, Thread>()
  for (const m of messages) {
    const root = rootOf(m)
    if (root.id === m.id) {
      const t = { root: m, replies: [] }
      index.set(m.id, t)
      out.push(t)
    } else {
      index.get(root.id)?.replies.push(m)
    }
  }
  return out
}

/** A claim pattern shown relative to the project root when it lies inside it. */
export function shortPattern(pattern: string, projectRoot: string | null | undefined): string {
  if (!projectRoot || /^[a-z][a-z0-9]*:\/\//i.test(pattern)) return pattern
  const root = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '')
  const windows = /^[A-Za-z]:\//.test(root)
  const p = windows ? pattern.toLowerCase() : pattern
  const r = windows ? root.toLowerCase() : root
  if (p === r) return '.'
  if (p.startsWith(`${r}/`)) return pattern.slice(root.length + 1)
  return pattern
}

/** "3 min", "2 h", "1 d": a compact duration for a claim's time left. */
export function shortDuration(secs: number | null | undefined): string {
  if (secs == null) return ''
  const s = Math.max(0, Math.round(secs))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.round(s / 60)} min`
  if (s < 86400) return `${Math.round(s / 3600)} h`
  return `${Math.round(s / 86400)} d`
}

/** Clock time of an ISO timestamp, with the date when it is not today. */
export function shortTime(ts: string, now: Date = new Date()): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${time}`
}

/** Two letters for an avatar: `swift-falcon` → `SF`. */
export function initials(name: string): string {
  const parts = name.split(/[-_.\s]+/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)
  return letters.toUpperCase()
}

/** A stable colour slot (0–7) for an agent name. */
export function colorSlot(name: string): number {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return h % 8
}

/** A valid rite name for `me`: the setting, else the OS user name the sidecar reports. */
export function myName(setting: string | null | undefined, osUser: string | null | undefined): string {
  const s = (setting ?? '').trim()
  return s || osUser || 'me'
}

/** The last segment of a folder path, `\` or `/` separated (`C:\work\My App` → `My App`). */
export function folderName(root: string | null | undefined): string | null {
  const parts = (root ?? '').split(/[\\/]+/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : null
}

/** Distinct colour slots (0–7) for a set of names: sorted, so two agents never share one until
 *  there are more than eight. */
export function colorSlots(names: Iterable<string>): Map<string, number> {
  const sorted = [...new Set(names)].sort()
  return new Map(sorted.map((n, i) => [n, i % 8]))
}

export type Presence = 'active' | 'idle' | 'gone'

/** How recently an agent was seen: active within 15 min, idle within 2 h, else gone. */
export function presence(lastSeen: string | null | undefined, now: number = Date.now()): Presence {
  const t = lastSeen ? Date.parse(lastSeen) : NaN
  if (Number.isNaN(t)) return 'gone'
  const ago = now - t
  if (ago < 15 * 60_000) return 'active'
  if (ago < 2 * 3600_000) return 'idle'
  return 'gone'
}

export interface Person {
  name: string
  status: string | null
  lastSeen: string | null
  claims: RiteClaim[]
}

/** Agents (and anyone holding a claim), each with their status and claims; you left out.
 *  Ordered: holders of claims first, then by most recently seen. */
export function people(agents: RiteAgent[], statuses: RiteStatus[], claims: RiteClaim[], me: string): Person[] {
  const names = new Set<string>()
  for (const a of agents) if (a.active !== false) names.add(a.name)
  for (const c of claims) names.add(c.agent)
  names.delete(me)
  const list = [...names].map((name) => ({
    name,
    status: statuses.find((s) => s.agent === name && s.active !== false)?.message ?? null,
    lastSeen: agents.find((a) => a.name === name)?.last_seen ?? null,
    claims: claims.filter((c) => c.agent === name),
  }))
  return list.sort(
    (a, b) =>
      Number(b.claims.length > 0) - Number(a.claims.length > 0) ||
      (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '') ||
      a.name.localeCompare(b.name),
  )
}

/** A message with whether it continues the previous one (same author within 5 min: no repeated
 *  avatar or name) and whether a new day starts before it. */
export interface Row {
  m: RiteMessage
  continues: boolean
  day: string | null
}

/** Rows for a list of messages in order (one thread level). */
export function rows(messages: RiteMessage[], now: Date = new Date()): Row[] {
  let prev: RiteMessage | null = null
  return messages.map((m) => {
    const d = new Date(m.ts)
    const p = prev ? new Date(prev.ts) : null
    const newDay = !p || d.toDateString() !== p.toDateString()
    const continues = !!prev && !newDay && prev.agent === m.agent && !isSystem(prev) && !isSystem(m) && d.getTime() - p!.getTime() < 5 * 60_000
    prev = m
    return { m, continues, day: newDay ? dayLabel(d, now) : null }
  })
}

/** "Today", "Yesterday", or "Mon, Dec 14". */
export function dayLabel(d: Date, now: Date = new Date()): string {
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === now.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

export type Token = { kind: 'text' | 'mention' | 'code'; text: string }

/** A message body split into plain text, `@mentions` and `code` (backticks) for display. */
export function tokens(body: string): Token[] {
  const out: Token[] = []
  const re = /(`[^`\n]+`)|((?:^|(?<=[\s(]))@[a-z0-9][a-z0-9_-]*)/gi
  let last = 0
  for (const m of body.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push({ kind: 'text', text: body.slice(last, at) })
    if (m[1]) out.push({ kind: 'code', text: m[1].slice(1, -1) })
    else out.push({ kind: 'mention', text: m[2] })
    last = at + m[0].length
  }
  if (last < body.length) out.push({ kind: 'text', text: body.slice(last) })
  return out
}
