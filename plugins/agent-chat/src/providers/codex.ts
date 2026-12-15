/**
 * Codex CLI session "rollout" (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`) → chat items.
 *
 * Every line is `{ timestamp, type, payload }` (newer versions add `ordinal`). Two streams are
 * interleaved:
 *  - `response_item`: what went to / came from the model (`message`, `reasoning`, `function_call`,
 *    `custom_tool_call`, `local_shell_call`, their `*_output`, `web_search_call`, …);
 *  - `event_msg`: what the UI shows. Newer Codex writes `item_completed` events whose `item` is a
 *    finished UI item (`UserMessage`, `AgentMessage`, `Reasoning`, `CommandExecution`, `FileChange`,
 *    `ImageView`, `McpToolCall`, `WebSearch`, `TodoList`, …); older Codex wrote `user_message`,
 *    `agent_message` and `agent_reasoning` events and the tool calls only as response items.
 *
 * So: once an `item_completed` is seen the rollout is in "items" mode and is rendered from those
 * alone (anything taken from the legacy streams before is dropped, so nothing shows twice).
 * Otherwise messages come from the legacy events and tool calls from the response items.
 * Shell commands become `Bash` / `PowerShell` tools and file changes `Write` / `Edit` / `Delete`
 * tools with a `patch`, so the generic rows and cards render them like Claude's.
 *
 * Unknown record and item types are skipped. Pure and DOM-free (`test/codex.test.ts`).
 */
import {
  addResult,
  addedHunk,
  hunksFromUnifiedDiff,
  isObj,
  pushItem,
  pushTool,
  rebuildIndex,
  safeImageUrl,
  str,
  type ChatItem,
  type DiffHunk,
  type Json,
  type ToolResult,
  type Transcript,
} from '../transcript.ts'
import type { ChatProvider } from './types'

interface CodexState {
  /** `items`: rendered from `item_completed` events only. */
  mode?: 'items'
  /** Ids of items taken from the legacy streams (dropped when switching to items mode). */
  legacy: string[]
  /** apply_patch calls: call id → the per-file tool ids it became. */
  groups: Record<string, { toolUseId: string; patch: DiffHunk[] }[]>
}

function stateOf(t: Transcript): CodexState {
  const s = t.state?.codex
  if (isObj(s)) return s as unknown as CodexState
  const fresh: CodexState = { legacy: [], groups: {} }
  t.state = { ...t.state, codex: fresh }
  return fresh
}

// ---- shell commands ----

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'fish'])
const POWERSHELLS = new Set(['powershell', 'pwsh'])

/** A command (argv or string) as the script the user would read, and which shell runs it. */
export function commandOf(cmd: unknown): { command: string; powershell: boolean } {
  if (typeof cmd === 'string') return { command: cmd, powershell: false }
  if (!Array.isArray(cmd)) return { command: '', powershell: false }
  const argv = cmd.filter((a): a is string => typeof a === 'string')
  if (argv.length === 0) return { command: '', powershell: false }
  const prog = argv[0].replace(/\\/g, '/').split('/').pop()!.toLowerCase().replace(/\.exe$/, '')
  const rest = argv.slice(1)
  if (SHELLS.has(prog) && rest.length >= 2 && /^-l?c$/.test(rest[0])) return { command: rest.slice(1).join(' '), powershell: false }
  if (POWERSHELLS.has(prog)) {
    const i = rest.findIndex((a) => /^-(c|command)$/i.test(a))
    if (i >= 0 && i < rest.length - 1) return { command: rest.slice(i + 1).join(' '), powershell: true }
  }
  if (prog === 'cmd' && rest.length >= 2 && rest[0].toLowerCase() === '/c') return { command: rest.slice(1).join(' '), powershell: false }
  return { command: argv.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' '), powershell: false }
}

function shellTool(id: string, at: string | null, toolUseId: string, cmd: unknown, cwd: unknown, result: ToolResult | null): Extract<ChatItem, { kind: 'tool' }> {
  const { command, powershell } = commandOf(cmd)
  const input: Record<string, unknown> = { command }
  if (typeof cwd === 'string' && cwd) input.cwd = cwd
  return { kind: 'tool', id, at, toolUseId, name: powershell ? 'PowerShell' : 'Bash', input, result }
}

// ---- patches ----

export interface FilePatch {
  kind: 'add' | 'update' | 'delete'
  path: string
  movePath?: string
  hunks: DiffHunk[]
}

/** Codex's `apply_patch` envelope (`*** Begin Patch` … `*** End Patch`) → per-file changes. */
export function parseApplyPatch(text: string): FilePatch[] {
  const files: FilePatch[] = []
  let cur: FilePatch | null = null
  let hunk: DiffHunk | null = null
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(raw)
    if (m) {
      cur = { kind: m[1].toLowerCase() as FilePatch['kind'], path: m[2].trim(), hunks: [] }
      files.push(cur)
      hunk = null
      continue
    }
    if (!cur || raw.startsWith('*** Begin Patch') || raw.startsWith('*** End Patch') || raw === '*** End of File') continue
    const mv = /^\*\*\* Move to: (.+)$/.exec(raw)
    if (mv) {
      cur.movePath = mv[1].trim()
      continue
    }
    if (raw.startsWith('@@')) {
      hunk = null // a new section
      continue
    }
    if (!/^[ +-]/.test(raw)) continue
    if (!hunk) {
      hunk = { oldStart: 0, newStart: cur.kind === 'add' ? 1 : 0, lines: [] }
      cur.hunks.push(hunk)
    }
    hunk.lines.push(raw)
  }
  return files
}

function fileTool(id: string, at: string | null, toolUseId: string, f: FilePatch, result: ToolResult | null): Extract<ChatItem, { kind: 'tool' }> {
  const name = f.kind === 'add' ? 'Write' : f.kind === 'delete' ? 'Delete' : 'Edit'
  const input: Record<string, unknown> = { file_path: f.path }
  if (f.movePath) input.move_path = f.movePath
  return { kind: 'tool', id, at, toolUseId, name, input, result }
}

// ---- tool outputs ----

/** A `*_call_output` payload's `output` → a result. */
export function outputResult(output: unknown): ToolResult {
  const r: ToolResult = { isError: false, text: '', images: [] }
  if (Array.isArray(output)) {
    const texts: string[] = []
    for (const x of output) {
      if (!isObj(x)) continue
      if (typeof x.text === 'string') texts.push(x.text)
      const u = safeImageUrl(x.image_url)
      if (u) r.images.push(u)
    }
    r.text = texts.join('\n')
    return r
  }
  if (isObj(output)) {
    // { content, success } (function_call_output payloads of some versions)
    if (output.success === false) r.isError = true
    return { ...outputResult(output.content ?? output.output ?? ''), isError: r.isError }
  }
  const s = str(output)
  try {
    const j: unknown = JSON.parse(s)
    if (isObj(j) && typeof j.output === 'string') {
      const code = isObj(j.metadata) ? j.metadata.exit_code : undefined
      return { isError: typeof code === 'number' && code !== 0, text: j.output, images: [] }
    }
  } catch {
    // plain text
  }
  const m = /^Exit code: (-?\d+)\n(?:[^\n]*\n)*?Output:\n([\s\S]*)$/.exec(s)
  if (m) return { isError: m[1] !== '0', text: m[2], images: [] }
  r.text = s
  return r
}

// ---- legacy streams ----

/** Context Codex injects as user messages (environment, AGENTS.md, permissions). */
function isInjected(text: string): boolean {
  const s = text.trimStart()
  return s === '' || /^<(environment_context|user_instructions|permissions instructions|user_shell_command|turn_aborted)\b/.test(s) || s.startsWith('# AGENTS.md instructions')
}

function legacyPush(t: Transcript, s: CodexState, item: ChatItem) {
  s.legacy.push(item.id)
  if (item.kind === 'tool') pushTool(t, item)
  else pushItem(t, item)
}

function todosFromPlan(plan: unknown): Record<string, unknown> {
  const todos = (Array.isArray(plan) ? plan : []).filter(isObj).map((p) => ({
    content: str(p.step),
    activeForm: str(p.step),
    status: p.status === 'in_progress' || p.status === 'completed' ? p.status : 'pending',
  }))
  return { todos }
}

function callArgs(p: Json): Json {
  if (isObj(p.arguments)) return p.arguments
  try {
    const v: unknown = JSON.parse(str(p.arguments))
    return isObj(v) ? v : {}
  } catch {
    return {}
  }
}

function legacyCall(t: Transcript, s: CodexState, p: Json, id: string, at: string | null) {
  const callId = str(p.call_id) || str(p.id) || id
  const name = str(p.name)
  if (p.type === 'local_shell_call') {
    const a = isObj(p.action) ? p.action : {}
    legacyPush(t, s, shellTool(id, at, callId, a.command, a.working_directory, null))
    return
  }
  if (p.type === 'web_search_call') {
    const a = isObj(p.action) ? p.action : {}
    legacyPush(t, s, { kind: 'tool', id, at, toolUseId: callId, name: 'WebSearch', input: { query: str(a.query) }, result: { isError: false, text: '', images: [] } })
    return
  }
  const custom = p.type === 'custom_tool_call'
  const args = custom ? { input: str(p.input) } : callArgs(p)
  if (name === 'apply_patch') {
    const files = parseApplyPatch(str(args.input) || str(args.patch))
    if (files.length) {
      s.groups[callId] = files.map((f, n) => {
        const toolUseId = n === 0 ? callId : `${callId}#${n}`
        legacyPush(t, s, fileTool(`${id}:${n}`, at, toolUseId, f, null))
        return { toolUseId, patch: f.hunks }
      })
      return
    }
  }
  if (name === 'shell' || name === 'container.exec' || name === 'shell_command' || name === 'exec_command') {
    legacyPush(t, s, shellTool(id, at, callId, args.command ?? args.cmd, args.workdir, null))
    return
  }
  if (name === 'update_plan') {
    legacyPush(t, s, { kind: 'tool', id, at, toolUseId: callId, name: 'TodoWrite', input: todosFromPlan(args.plan), result: null })
    return
  }
  if (name === 'view_image') {
    legacyPush(t, s, { kind: 'tool', id, at, toolUseId: callId, name: 'ViewImage', input: { file_path: str(args.path) }, result: null })
    return
  }
  legacyPush(t, s, { kind: 'tool', id, at, toolUseId: callId, name: name || 'tool', input: args, result: null })
}

function legacyOutput(t: Transcript, s: CodexState, p: Json) {
  const callId = str(p.call_id)
  const r = outputResult(p.output)
  const group = s.groups[callId]
  if (!group) {
    addResult(t, callId, r)
    return
  }
  for (const g of group) addResult(t, g.toolUseId, { ...r, patch: g.patch.length ? g.patch : undefined })
  delete s.groups[callId]
}

// ---- items (newer Codex) ----

function textOf(content: unknown): { text: string; images: string[] } {
  const texts: string[] = []
  const images: string[] = []
  for (const c of Array.isArray(content) ? content : []) {
    if (typeof c === 'string') texts.push(c)
    if (!isObj(c)) continue
    if (typeof c.text === 'string') texts.push(c.text)
    const u = safeImageUrl(c.url ?? c.image_url)
    if (u) images.push(u)
  }
  return { text: texts.join('\n\n'), images }
}

function fileChanges(changes: unknown): FilePatch[] {
  const out: FilePatch[] = []
  if (Array.isArray(changes)) {
    // [{ path, kind: { type }, diff }]
    for (const c of changes) {
      if (!isObj(c)) continue
      const kind = isObj(c.kind) ? str(c.kind.type) : str(c.kind)
      out.push(fileChange(str(c.path), { ...c, type: kind }))
    }
    return out
  }
  if (!isObj(changes)) return out
  for (const [path, c] of Object.entries(changes)) if (isObj(c)) out.push(fileChange(path, c))
  return out
}

function fileChange(path: string, c: Json): FilePatch {
  const type = str(c.type ?? c.kind)
  const diff = str(c.unified_diff ?? c.diff)
  if (type === 'add') return { kind: 'add', path, hunks: addedHunk(str(c.content) || diff.replace(/^\+/gm, '')) }
  if (type === 'delete') return { kind: 'delete', path, hunks: str(c.content) ? [{ oldStart: 1, newStart: 0, lines: str(c.content).replace(/\n$/, '').split('\n').map((l) => `-${l}`) }] : [] }
  const movePath = str(c.move_path) || undefined
  return { kind: 'update', path, movePath, hunks: hunksFromUnifiedDiff(diff) }
}

function failed(status: unknown): boolean {
  return status === 'failed' || status === 'declined' || status === 'Failed' || status === 'Declined'
}

function itemCompleted(t: Transcript, item: Json, fallbackId: string, at: string | null) {
  const id = str(item.id) || fallbackId
  switch (item.type) {
    case 'UserMessage': {
      const { text, images } = textOf(item.content)
      if ((text && !isInjected(text)) || images.length) pushItem(t, { kind: 'user', id, at, text, images })
      return
    }
    case 'AgentMessage': {
      const text = textOf(item.content).text || str(item.text)
      if (text.trim()) pushItem(t, { kind: 'assistant', id, at, text })
      return
    }
    case 'Reasoning': {
      const parts = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [])
      const text = (parts(item.summary_text).length ? parts(item.summary_text) : parts(item.raw_content)).join('\n\n')
      if (text.trim()) pushItem(t, { kind: 'thinking', id, at, text })
      return
    }
    case 'CommandExecution': {
      const code = typeof item.exit_code === 'number' ? item.exit_code : null
      const result: ToolResult = { isError: failed(item.status) || (code !== null && code !== 0), text: str(item.aggregated_output), images: [] }
      pushTool(t, shellTool(id, at, id, item.command, item.cwd, result))
      return
    }
    case 'FileChange': {
      const err = failed(item.status)
      const text = [str(item.stdout), str(item.stderr)].filter(Boolean).join('\n')
      fileChanges(item.changes).forEach((f, n) =>
        pushTool(t, fileTool(`${id}:${n}`, at, `${id}:${n}`, f, { isError: err, text: err ? text : '', images: [], patch: f.hunks.length ? f.hunks : undefined })),
      )
      return
    }
    case 'ImageView':
      pushTool(t, { kind: 'tool', id, at, toolUseId: id, name: 'ViewImage', input: { file_path: str(item.path) }, result: { isError: false, text: '', images: [] } })
      return
    case 'WebSearch':
      pushTool(t, { kind: 'tool', id, at, toolUseId: id, name: 'WebSearch', input: { query: str(item.query) }, result: { isError: false, text: '', images: [] } })
      return
    case 'McpToolCall': {
      const name = `mcp__${str(item.server)}__${str(item.tool)}`
      const input = isObj(item.arguments) ? item.arguments : {}
      const res = isObj(item.result) ? outputResult(item.result.content) : outputResult('')
      const error = isObj(item.error) ? str(item.error.message) : str(item.error)
      pushTool(t, { kind: 'tool', id, at, toolUseId: id, name, input, result: error ? { isError: true, text: error, images: [] } : { ...res, isError: failed(item.status) } })
      return
    }
    case 'TodoList': {
      const todos = (Array.isArray(item.items) ? item.items : []).filter(isObj).map((x) => ({
        content: str(x.text),
        activeForm: str(x.text),
        status: x.completed === true ? 'completed' : 'pending',
      }))
      pushTool(t, { kind: 'tool', id, at, toolUseId: id, name: 'TodoWrite', input: { todos }, result: { isError: false, text: '', images: [] } })
      return
    }
    case 'Extension': {
      // e.g. a web search done by an extension: { kind, query, action, results }
      const name = str(item.kind) || 'Extension'
      const input: Record<string, unknown> = {}
      if (typeof item.query === 'string') input.query = item.query
      if (item.action !== undefined) input.action = item.action
      const text = item.results === undefined ? '' : typeof item.results === 'string' ? item.results : JSON.stringify(item.results, null, 2)
      pushTool(t, { kind: 'tool', id, at, toolUseId: id, name, input, result: { isError: false, text, images: [] } })
      return
    }
    case 'ContextCompaction':
    case 'Compacted':
      compacted(t, id, at)
      return
  }
}

function compacted(t: Transcript, id: string, at: string | null) {
  const last = t.items[t.items.length - 1]
  if (last?.kind === 'notice' && last.text === 'Conversation compacted') return
  pushItem(t, { kind: 'notice', id, at, tone: 'info', text: 'Conversation compacted' })
}

function enterItemsMode(t: Transcript, s: CodexState) {
  s.mode = 'items'
  if (s.legacy.length) {
    const drop = new Set(s.legacy)
    t.items = t.items.filter((i) => !drop.has(i.id))
    t.orphans.clear()
    rebuildIndex(t)
  }
  s.legacy = []
  s.groups = {}
}

/** Apply one Codex rollout line. Returns false for lines that changed nothing. */
export function applyCodexLine(t: Transcript, line: string): boolean {
  if (!line.trim()) return false
  let o: unknown
  try {
    o = JSON.parse(line)
  } catch {
    return false
  }
  if (!isObj(o)) return false
  const p = isObj(o.payload) ? o.payload : null
  const at = typeof o.timestamp === 'string' ? o.timestamp : null
  const id = typeof o.ordinal === 'number' ? `o${o.ordinal}` : `${at ?? 'line'}:${t.items.length}`
  const s = stateOf(t)

  if (o.type === 'compacted') {
    compacted(t, id, at)
  } else if (o.type === 'event_msg' && p) {
    switch (p.type) {
      case 'item_completed':
        if (!isObj(p.item)) return false
        if (s.mode !== 'items') enterItemsMode(t, s)
        itemCompleted(t, p.item, id, at)
        return true
      case 'user_message': {
        if (s.mode === 'items') return false
        const text = str(p.message)
        const images = (Array.isArray(p.images) ? p.images : []).map(safeImageUrl).filter((u): u is string => !!u)
        if ((text && !isInjected(text)) || images.length) legacyPush(t, s, { kind: 'user', id, at, text, images })
        break
      }
      case 'agent_message':
        if (s.mode === 'items') return false
        if (str(p.message).trim()) legacyPush(t, s, { kind: 'assistant', id, at, text: str(p.message) })
        break
      case 'agent_reasoning':
        if (s.mode === 'items') return false
        if (str(p.text).trim()) legacyPush(t, s, { kind: 'thinking', id, at, text: str(p.text) })
        break
      case 'error':
        pushItem(t, { kind: 'notice', id, at, tone: 'error', text: str(p.message) || 'Error' })
        break
      case 'task_complete':
        if (isObj(p.error)) pushItem(t, { kind: 'notice', id, at, tone: 'error', text: str(p.error.message) || 'The turn failed' })
        break
      case 'turn_aborted':
        pushItem(t, { kind: 'notice', id, at, tone: 'info', text: p.reason === 'interrupted' || !p.reason ? 'Interrupted' : `Turn aborted (${str(p.reason)})` })
        break
      default:
        return false
    }
  } else if (o.type === 'response_item' && p) {
    if (s.mode === 'items') return false
    switch (p.type) {
      case 'function_call':
      case 'custom_tool_call':
      case 'local_shell_call':
      case 'web_search_call':
        legacyCall(t, s, p, str(p.id) || id, at)
        break
      case 'function_call_output':
      case 'custom_tool_call_output':
        legacyOutput(t, s, p)
        break
      default:
        return false
    }
  } else return false
  return true
}

export const codexProvider: ChatProvider = {
  id: 'codex',
  parseLine: applyCodexLine,
  // A page loaded before items-mode content is items mode too.
  olderState: (newer) => {
    const s = newer.state?.codex
    return isObj(s) && s.mode === 'items' ? { codex: { mode: 'items', legacy: [], groups: {} } } : undefined
  },
}
