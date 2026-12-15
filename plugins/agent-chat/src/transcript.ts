/**
 * The chat model every provider parser produces (`ChatItem`s in a `Transcript`) and the helpers
 * the parsers share. Pure and DOM-free (unit-tested under plain node).
 *
 * Provider parsers live in `providers/` (one per agent provider id); `parse.ts` re-exports this
 * module plus the Claude Code parser under the names the rest of the plugin has always used.
 */

export interface DiffHunk {
  oldStart: number
  newStart: number
  /** Lines prefixed with ' ', '-' or '+'. */
  lines: string[]
}

export interface ToolResult {
  isError: boolean
  /** Text output (joined). */
  text: string
  /** Images returned by the tool (data URLs). */
  images: string[]
  /** File edits: the change as hunks (Claude: the record's `toolUseResult`; Codex: the patch / file change). */
  patch?: DiffHunk[]
  /** Claude: the subagent an Agent / Task call ran (`toolUseResult.agentId`). */
  agentId?: string
}

export type ChatItem =
  | { kind: 'user'; id: string; at: string | null; text: string; images: string[] }
  | { kind: 'command'; id: string; at: string | null; name: string; args: string; output: string }
  | { kind: 'assistant'; id: string; at: string | null; text: string }
  | { kind: 'thinking'; id: string; at: string | null; text: string }
  | { kind: 'tool'; id: string; at: string | null; toolUseId: string; name: string; input: Record<string, unknown>; result: ToolResult | null }
  | { kind: 'notice'; id: string; at: string | null; tone: 'info' | 'error'; text: string }

/** Parser state across chunks: items so far plus the index of tool calls awaiting results. */
export interface Transcript {
  items: ChatItem[]
  /** `tool_use` id → index in `items`. */
  tools: Map<string, number>
  /** Results that arrived before their call (out-of-order chunks): applied when the call shows up. */
  orphans: Map<string, ToolResult>
  /** Bumped on every change (React key / memo). */
  rev: number
  /** Provider parser's own state across chunks (opaque to everything else). */
  state?: Record<string, unknown>
  /** A subagent's own transcript: its records are all sidechain records and are kept. */
  sidechain?: boolean
}

/** Apply one transcript line. Returns false for lines that changed nothing. */
export type LineParser = (t: Transcript, line: string) => boolean

export function emptyTranscript(o?: { sidechain?: boolean }): Transcript {
  const t: Transcript = { items: [], tools: new Map(), orphans: new Map(), rev: 0 }
  if (o?.sidechain) t.sidechain = true
  return t
}

export type Json = Record<string, unknown>
export const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
export const str = (v: unknown): string => (typeof v === 'string' ? v : '')

export function pushItem(t: Transcript, item: ChatItem) {
  t.items.push(item)
}

/** Push a tool call and index it; a result that arrived first is applied. */
export function pushTool(t: Transcript, item: Extract<ChatItem, { kind: 'tool' }>) {
  const orphan = t.orphans.get(item.toolUseId)
  if (orphan) t.orphans.delete(item.toolUseId)
  t.tools.set(item.toolUseId, t.items.length)
  t.items.push(orphan && !item.result ? { ...item, result: orphan } : item)
}

/** Attach a result to its call (or keep it until the call shows up). */
export function addResult(t: Transcript, toolUseId: string, r: ToolResult) {
  const i = t.tools.get(toolUseId)
  if (i === undefined) {
    t.orphans.set(toolUseId, r)
    return
  }
  const item = t.items[i]
  if (item.kind === 'tool') t.items[i] = { ...item, result: r }
}

/** Recompute `tools` from `items` (after removing or reordering items). */
export function rebuildIndex(t: Transcript) {
  t.tools.clear()
  t.items.forEach((it, i) => {
    if (it.kind === 'tool') t.tools.set(it.toolUseId, i)
  })
}

/** Apply a chunk of complete lines (`fs.readRange` / `fs.tail` with `lines: true`). */
export function applyChunkWith(parse: LineParser, t: Transcript, text: string): boolean {
  let changed = false
  for (const line of text.split('\n')) if (parse(t, line)) changed = true
  if (changed) t.rev++
  return changed
}

/**
 * Parse a chunk that comes before everything parsed so far ("load earlier"). `olderState` seeds
 * the older parse's provider state (e.g. a format detected in the newer part).
 */
export function prependChunkWith(parse: LineParser, t: Transcript, text: string, olderState?: Record<string, unknown>): Transcript {
  const older = emptyTranscript({ sidechain: t.sidechain })
  if (olderState) older.state = olderState
  applyChunkWith(parse, older, text)
  // Replay the newer items' tool calls against the older parse so results stay linked.
  const merged: Transcript = { items: [...older.items], tools: new Map(older.tools), orphans: older.orphans, rev: t.rev + 1, state: t.state }
  if (t.sidechain) merged.sidechain = true
  const offset = older.items.length
  merged.items.push(...t.items)
  t.tools.forEach((i, k) => merged.tools.set(k, i + offset))
  // Results in the newer part whose calls are in the older part.
  t.orphans.forEach((r, k) => {
    const i = merged.tools.get(k)
    const item = i === undefined ? undefined : merged.items[i]
    if (item?.kind === 'tool') merged.items[i!] = { ...item, result: r }
    else merged.orphans.set(k, r)
  })
  return merged
}

/** A data URL for an image, only for the raster types the view renders. */
export function imageDataUrl(media: string, base64: string): string | null {
  return /^image\/(png|jpe?g|gif|webp)$/.test(media) ? `data:${media};base64,${base64}` : null
}

/** `data:image/...` URLs as they are; anything else (remote URLs, paths) is dropped. */
export function safeImageUrl(u: unknown): string | null {
  return typeof u === 'string' && /^data:image\/(png|jpe?g|gif|webp);base64,/.test(u) ? u : null
}

/**
 * Hunks of a unified diff (`@@ -a,b +c,d @@` sections; `---`/`+++` headers skipped). Lines keep
 * their ' ' / '-' / '+' prefix; "\ No newline at end of file" is dropped.
 */
export function hunksFromUnifiedDiff(diff: string): DiffHunk[] {
  const hunks: DiffHunk[] = []
  let cur: DiffHunk | null = null
  for (const line of diff.replace(/\r\n/g, '\n').split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (m) {
      cur = { oldStart: Number(m[1]), newStart: Number(m[2]), lines: [] }
      hunks.push(cur)
      continue
    }
    if (line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('\\')) continue
    if (!cur) {
      if (!/^[ +-]/.test(line)) continue
      // A diff without @@ headers (Codex patch hunks): one hunk without line numbers.
      cur = { oldStart: 0, newStart: 0, lines: [] }
      hunks.push(cur)
    }
    if (/^[ +-]/.test(line)) cur.lines.push(line)
    else if (line === '') cur.lines.push(' ')
  }
  // A trailing empty context line comes from the diff's final newline.
  for (const h of hunks) while (h.lines.length && h.lines[h.lines.length - 1] === ' ') h.lines.pop()
  return hunks.filter((h) => h.lines.length > 0)
}

/** A new file's content as one all-added hunk. */
export function addedHunk(content: string): DiffHunk[] {
  const lines = content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').map((l) => `+${l}`)
  return [{ oldStart: 0, newStart: 1, lines }]
}

/** One-line summary of a tool call's input, for its collapsed header. */
export function toolSummary(name: string, input: Record<string, unknown>, cwd?: string): string {
  const rel = (p: unknown) => {
    const s = str(p).replace(/\\/g, '/')
    const base = (cwd ?? '').replace(/\\/g, '/').replace(/\/$/, '')
    return base && s.toLowerCase().startsWith(base.toLowerCase() + '/') ? s.slice(base.length + 1) : s
  }
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return str(input.description) || str(input.command)
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'Delete':
    case 'ViewImage':
      return rel(input.file_path ?? input.notebook_path)
    case 'Grep':
      return `${str(input.pattern)}${input.path ? ` in ${rel(input.path)}` : ''}`
    case 'Glob':
      return str(input.pattern)
    case 'WebFetch':
      return str(input.url)
    case 'WebSearch':
      return str(input.query)
    case 'Agent':
    case 'Task':
      return str(input.description)
    case 'TodoWrite':
      return 'Update todos'
    default: {
      const first = Object.values(input).find((v) => typeof v === 'string')
      return typeof first === 'string' ? first : ''
    }
  }
}
