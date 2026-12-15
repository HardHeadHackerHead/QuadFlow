/**
 * Claude Code `user` records the user did not type: background task notifications, messages from
 * other Claude sessions, `!` shell runs, `#` memory notes, interrupt markers and other tag-wrapped
 * system text. Recognised here so they render as compact notices / cards instead of user bubbles.
 * Pure and DOM-free (unit-tested in `test/style-kinds.test.ts`).
 *
 * Shapes as Claude Code writes them (a user record with a string `message.content`):
 *
 * - `<task-notification><task-id>…</task-id><tool-use-id>…</tool-use-id><output-file>…</output-file>
 *   <status>completed</status><summary>…</summary><note>…</note><result>…</result>
 *   <usage><subagent_tokens>…</subagent_tokens><tool_uses>…</tool_uses><duration_ms>…</duration_ms></usage>
 *   </task-notification>` (later fields optional).
 * - `Another Claude session sent a message:\n<agent-message from="name">body</agent-message>\n\n<explanation>`
 *   (may be `isMeta`), or the same with `<teammate-message teammate_id="name" color="…">body</teammate-message>`.
 * - `!cmd`: `<bash-input>cmd</bash-input>`, then a second record
 *   `<bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>`.
 * - `#note` (older versions): `<user-memory-input>note</user-memory-input>`.
 * - `[Request interrupted by user]` / `[Request interrupted by user for tool use]` (text block).
 */
import type { ChatItem, TaskUsage } from '../transcript.ts'

/** What a special user text becomes. */
export type SpecialText =
  /** New items to push. */
  | { kind: 'items'; items: ChatItem[] }
  /** Shell output for the preceding `!` command. */
  | { kind: 'shellOutput'; stdout: string; stderr: string }
  /** Not a special message: a normal user message. */
  | null

const unescape = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

/** Text of the first `<name>…</name>` in `text` (trimmed), or null. */
export function tagText(text: string, name: string): string | null {
  const open = new RegExp(`<${name}(?:\\s[^>]*)?>`).exec(text)
  if (!open) return null
  const start = open.index + open[0].length
  const end = text.indexOf(`</${name}>`, start)
  if (end < 0) return null
  return text.slice(start, end).trim()
}

/** Attribute `attr` of the opening tag `<name …>`. */
function attrOf(text: string, name: string, attr: string): string | null {
  const open = new RegExp(`<${name}\\s[^>]*?\\b${attr}="([^"]*)"`).exec(text)
  return open ? unescape(open[1]) : null
}

const num = (s: string | null): number | undefined => {
  if (s === null || s.trim() === '') return undefined
  const n = Number(s.trim())
  return Number.isFinite(n) ? n : undefined
}

/** All `<task-notification>` blocks of a text, parsed. */
export function parseTaskNotifications(text: string, id: string, at: string | null): Extract<ChatItem, { kind: 'task' }>[] {
  const out: Extract<ChatItem, { kind: 'task' }>[] = []
  const re = /<task-notification>([\s\S]*?)<\/task-notification>/g
  let m: RegExpExecArray | null
  let n = 0
  while ((m = re.exec(text))) {
    const body = m[1]
    const usageBody = tagText(body, 'usage')
    let usage: TaskUsage | undefined
    if (usageBody !== null) {
      usage = {}
      const tokens = num(tagText(usageBody, 'subagent_tokens') ?? tagText(usageBody, 'total_tokens'))
      const toolUses = num(tagText(usageBody, 'tool_uses'))
      const durationMs = num(tagText(usageBody, 'duration_ms'))
      if (tokens !== undefined) usage.tokens = tokens
      if (toolUses !== undefined) usage.toolUses = toolUses
      if (durationMs !== undefined) usage.durationMs = durationMs
    }
    const item: Extract<ChatItem, { kind: 'task' }> = {
      kind: 'task',
      id: n === 0 ? id : `${id}:${n}`,
      at,
      taskId: tagText(body, 'task-id') ?? '',
      status: tagText(body, 'status') ?? '',
      summary: tagText(body, 'summary') ?? '',
    }
    const toolUseId = tagText(body, 'tool-use-id')
    const result = tagText(body, 'result')
    const note = tagText(body, 'note')
    const outputFile = tagText(body, 'output-file')
    if (toolUseId) item.toolUseId = toolUseId
    if (result) item.result = result
    if (note) item.note = note
    if (outputFile) item.outputFile = outputFile
    if (usage && Object.keys(usage).length) item.usage = usage
    out.push(item)
    n++
  }
  return out
}

const PEER_TAGS = ['agent-message', 'teammate-message']

/** Messages from other Claude sessions (`<agent-message>` / `<teammate-message>`). */
export function parsePeerMessages(text: string, id: string, at: string | null): Extract<ChatItem, { kind: 'peer' }>[] {
  const out: Extract<ChatItem, { kind: 'peer' }>[] = []
  const re = /<(agent-message|teammate-message)(\s[^>]*)?>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const name = m[1]
    const start = m.index + m[0].length
    const end = text.indexOf(`</${name}>`, start)
    if (end < 0) break
    const head = m[0]
    const from = attrOf(head, name, 'from') ?? attrOf(head, name, 'teammate_id') ?? attrOf(head, name, 'name') ?? ''
    const color = attrOf(head, name, 'color')
    const item: Extract<ChatItem, { kind: 'peer' }> = { kind: 'peer', id: out.length ? `${id}:${out.length}` : id, at, from, text: text.slice(start, end).trim() }
    if (color) item.color = color
    out.push(item)
    re.lastIndex = end + name.length + 3
  }
  return out
}

/** Interrupt markers Claude Code writes as a user message. */
const INTERRUPTS: Record<string, string> = {
  '[Request interrupted by user]': 'Interrupted',
  '[Request interrupted by user for tool use]': 'Interrupted',
}

/** A whole-message wrapper tag (`<some-tag …>…</some-tag>`): only kebab/snake names, never plain HTML. */
const WRAPPED = /^<([a-z][a-z0-9]*[-_][a-z0-9_-]*)(?:\s[^>]*)?>([\s\S]*)<\/\1>$/

/** "local-command-caveat" → "Local command caveat". */
export function humanizeTag(name: string): string {
  const s = name.replace(/[-_]+/g, ' ').trim()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/**
 * Classify the text of a Claude Code user message. `null` = an ordinary message the user typed.
 */
export function classifyUserText(raw: string, id: string, at: string | null): SpecialText {
  const text = raw.trim()
  if (!text) return null
  if (INTERRUPTS[text]) return { kind: 'items', items: [{ kind: 'notice', id, at, tone: 'muted', text: INTERRUPTS[text] }] }

  if (text.startsWith('<task-notification>')) {
    const items = parseTaskNotifications(text, id, at)
    if (items.length) return { kind: 'items', items }
  }

  if (text.startsWith('Another Claude session sent a message') || PEER_TAGS.some((t) => text.startsWith(`<${t}`))) {
    const items = parsePeerMessages(text, id, at)
    if (items.length) return { kind: 'items', items }
  }

  if (text.startsWith('<bash-input>')) {
    const command = tagText(text, 'bash-input')
    if (command !== null) {
      // Older versions put the output in the same record.
      const stdout = tagText(text, 'bash-stdout') ?? ''
      const stderr = tagText(text, 'bash-stderr') ?? ''
      const done = text.includes('<bash-stdout') || text.includes('<bash-stderr')
      return { kind: 'items', items: [{ kind: 'shell', id, at, command, stdout, stderr, done }] }
    }
  }
  if (text.startsWith('<bash-stdout') || text.startsWith('<bash-stderr')) {
    return { kind: 'shellOutput', stdout: tagText(text, 'bash-stdout') ?? '', stderr: tagText(text, 'bash-stderr') ?? '' }
  }

  if (text.startsWith('<user-memory-input>')) {
    const note = tagText(text, 'user-memory-input')
    if (note !== null) return { kind: 'items', items: [{ kind: 'memory', id, at, text: note }] }
  }

  const w = WRAPPED.exec(text)
  if (w) {
    const body = w[2].trim()
    const item: Extract<ChatItem, { kind: 'notice' }> = { kind: 'notice', id, at, tone: 'muted', text: humanizeTag(w[1]) }
    if (body) item.detail = body
    return { kind: 'items', items: [item] }
  }
  return null
}
