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
  /** Claude: an Agent / Task call that was launched in the background (`toolUseResult.isAsync`): this result is only the launch. */
  async?: boolean
  /** Claude: a shell command that runs in the background (`toolUseResult.backgroundTaskId`; `run_in_background` or Ctrl+B). */
  backgroundTaskId?: string
  /** Claude: totals of a finished Agent / Task call (`totalDurationMs`, `totalTokens`, `totalToolUseCount`). */
  usage?: TaskUsage
  /** Claude: the model an Agent / Task call ran on (`resolvedModel`). */
  model?: string
  /** Claude task tools: the task a TaskCreate / TaskUpdate / TaskGet call made or touched (`toolUseResult.task`). */
  task?: TaskRef
  /** Claude TaskList: the whole list as the tool returned it (`toolUseResult.tasks`). */
  tasks?: TaskRef[]
}

/** A task of Claude Code's task list (TaskCreate / TaskUpdate / TaskList). */
export interface TaskRef {
  id: string
  subject?: string
  status?: string
  activeForm?: string
  owner?: string
  blockedBy?: string[]
}

export type ChatItem =
  | {
      kind: 'user'
      id: string
      at: string | null
      text: string
      images: string[]
      /** Typed while the agent was working; it read it mid-turn. */
      queued?: boolean
      /** Claude: a file checkpoint was taken for this prompt (`file-history-snapshot` with its id): rewinding here can restore files. */
      checkpoint?: boolean
    }
  | { kind: 'command'; id: string; at: string | null; name: string; args: string; output: string }
  | { kind: 'assistant'; id: string; at: string | null; text: string }
  | { kind: 'thinking'; id: string; at: string | null; text: string }
  | { kind: 'tool'; id: string; at: string | null; toolUseId: string; name: string; input: Record<string, unknown>; result: ToolResult | null }
  /** `muted`: system text that is not a message (interrupt markers, unknown wrapper tags); `detail` expands. */
  | { kind: 'notice'; id: string; at: string | null; tone: 'info' | 'error' | 'muted'; text: string; detail?: string; /** `detail` is Markdown (e.g. a compaction summary). */ detailMarkdown?: boolean }
  /** A background task finished (Claude `<task-notification>`). */
  | {
      kind: 'task'
      id: string
      at: string | null
      taskId: string
      status: string
      summary: string
      toolUseId?: string
      result?: string
      note?: string
      outputFile?: string
      usage?: TaskUsage
    }
  /** A message from another agent session (Claude `<agent-message>` / `<teammate-message>`). */
  | {
      kind: 'peer'
      id: string
      at: string | null
      from: string
      text: string
      color?: string
      /** A subagent's final report delivered to this session (record `origin.handback`). */
      handback?: boolean
      /** The sending task (a subagent's agent id; record `origin.senderTaskId`). */
      taskId?: string
      /** The report alone, without the hand-back frame (record `origin.handbackReportText`). */
      report?: string
    }
  /** A shell command the user ran directly (Claude `!cmd`); `done` once its output arrived. */
  | { kind: 'shell'; id: string; at: string | null; command: string; stdout: string; stderr: string; done: boolean }
  /** A note the user saved to memory (Claude `#note`). */
  | { kind: 'memory'; id: string; at: string | null; text: string }

export interface TaskUsage {
  tokens?: number
  toolUses?: number
  durationMs?: number
}

/** Session facts for the header (all optional; parsers fill what they know). */
export interface TranscriptMeta {
  /** Session title: Claude `custom-title` > `ai-title` > `summary`. */
  title?: string
  titleSource?: 'custom' | 'ai' | 'summary'
  /** Model of the latest assistant message, or what `/model` set since. */
  model?: string
  /** Id of the latest `/model` result (switched or kept): a model switch is answered. */
  modelCommand?: string
  /** Prompt size of the latest assistant message: input + cache read + cache creation tokens. */
  contextTokens?: number
  /** Context window, only when it is known for certain. */
  contextWindow?: number
  /** Composer: Claude Code's permission mode as last recorded (`permission-mode` records, `permissionMode` on prompts). */
  permissionMode?: string
  /** Composer: how often you took the queue back into the CLI's input (`queue-operation` `popAll`). */
  queuePops?: number
  /** Background agents still running when the latest turn ended (Claude `system/turn_duration`), and when. */
  pendingBackgroundAgents?: number
  pendingBackgroundAgentsAt?: string
  /** Git branch the session runs on (Claude: `gitBranch` on records). */
  gitBranch?: string
  /** Pull request the session opened or worked on (Claude `pr-link`). */
  pr?: { number?: number; url: string; repository?: string }
  /** Session totals (Claude `cost-state`): cost in USD (an estimate), lines added / removed. */
  costUSD?: number
  /** The cost leaves out a model Claude Code has no price for (`hasUnknownModelCost`). */
  costUnknown?: boolean
  linesAdded?: number
  linesRemoved?: number
}

/** How a turn ended, as the agent recorded it (Claude `system/turn_duration`). */
export interface TurnEnd {
  durationMs: number
  messageCount?: number
  at: string | null
}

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
  /** Session title, model, context use (the header). Replaced, never mutated, when it changes. */
  meta?: TranscriptMeta
  /** Messages typed while the agent works, waiting in its queue (oldest first). Replaced on change. */
  queued?: { text: string; at: string | null }[]
  /** Turn ends by the id of the prompt item that started the turn. Replaced on change. */
  turnEnds?: Record<string, TurnEnd>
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

/** Merge `patch` into `t.meta` (a new object, so memoized readers see the change). False when nothing changed. */
export function setMeta(t: Transcript, patch: TranscriptMeta): boolean {
  const cur = t.meta ?? {}
  const changed = (Object.keys(patch) as (keyof TranscriptMeta)[]).some((k) => patch[k] !== undefined && patch[k] !== cur[k])
  if (changed) t.meta = { ...cur, ...patch }
  return changed
}

const TITLE_RANK = { summary: 1, ai: 2, custom: 3 } as const

/** Meta of an older part + a newer part: newer wins, except a title of a stronger source. */
export function mergeMeta(older: TranscriptMeta | undefined, newer: TranscriptMeta | undefined): TranscriptMeta {
  const m: TranscriptMeta = { ...older, ...newer }
  const rank = (x?: TranscriptMeta) => (x?.title && x.titleSource ? TITLE_RANK[x.titleSource] : 0)
  if (older?.title && rank(older) > rank(newer)) {
    m.title = older.title
    m.titleSource = older.titleSource
  }
  return m
}

/** Set the title from `source` unless a stronger source already named the session. */
export function setTitle(t: Transcript, title: string, source: 'custom' | 'ai' | 'summary'): boolean {
  const text = title.trim()
  if (!text) return false
  const cur = t.meta?.titleSource ? TITLE_RANK[t.meta.titleSource] : 0
  if (cur > TITLE_RANK[source]) return false
  return setMeta(t, { title: text, titleSource: source })
}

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
  // The newer part's facts win; the older part fills what the newer part does not know.
  if (older.meta || t.meta) merged.meta = mergeMeta(older.meta, t.meta)
  if (older.turnEnds || t.turnEnds) merged.turnEnds = { ...older.turnEnds, ...t.turnEnds }
  if (t.queued) merged.queued = t.queued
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
