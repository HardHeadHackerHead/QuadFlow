/**
 * Grouping of consecutive tool calls into one "work" row ("Read 4 files · Edited 2 files · Ran 3
 * commands"). Pure and DOM-free (unit-tested in `test/rendering.test.ts`).
 */
import type { ChatItem } from '../parse'
import { isShowTool } from '../show/detect.ts'
import type { Turn } from '../nav/turns.ts'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>

/** A rendered row: one item, or a run of tool calls (with the thinking between them). */
export type ChatRow =
  | { kind: 'item'; id: string; item: ChatItem }
  | { kind: 'work'; id: string; items: ChatItem[]; tools: ToolItem[] }
  /** Subagents launched together: consecutive Agent / Task calls (thinking between them is dropped). */
  | { kind: 'agents'; id: string; tools: ToolItem[] }
  /** Main timeline only (`nav/timeline.ts`): a turn's fold — "Worked for 2m 13s · 4 files +45 −12". */
  | { kind: 'fold'; id: string; turn: Turn; open: boolean }
  /** A turn without work to fold: its duration / "You stopped after 12s" under the answer. */
  | { kind: 'foot'; id: string; turn: Turn }
  /** A time separator between turns far apart. */
  | { kind: 'gap'; id: string; at: number }

/**
 * Tools that always get their own row: rich cards and subagents carry content the user wants to
 * see without expanding a group. Shell calls running `quadflow show` (an inline page) too.
 */
export const STANDALONE_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ExitPlanMode', 'AskUserQuestion', 'Agent', 'Task', 'spawn_agent'])

const groupable = (it: ChatItem): it is ToolItem => it.kind === 'tool' && !STANDALONE_TOOLS.has(it.name) && !isShowTool(it)

/**
 * Rows for `items`: two or more groupable tool calls with nothing but thinking between them become
 * one `work` row; everything else stays a row of its own. Thinking after the last tool of a run
 * stays outside the group.
 */
export function groupItems(items: ChatItem[]): ChatRow[] {
  const rows: ChatRow[] = []
  let run: ChatItem[] = []
  const flush = () => {
    // Trailing thinking is not part of the run.
    let end = run.length
    while (end > 0 && run[end - 1].kind !== 'tool') end--
    const body = run.slice(0, end)
    const tools = body.filter((x): x is ToolItem => x.kind === 'tool')
    if (tools.length >= 2) rows.push({ kind: 'work', id: `work:${body[0].id}`, items: body, tools })
    else for (const it of body) rows.push({ kind: 'item', id: it.id, item: it })
    for (const it of run.slice(end)) rows.push({ kind: 'item', id: it.id, item: it })
    run = []
  }
  const isAgent = (it: ChatItem | undefined): it is ToolItem => it?.kind === 'tool' && (it.name === 'Agent' || it.name === 'Task')
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (isAgent(it)) {
      // Agents launched together: the calls of one message follow each other.
      const tools: ToolItem[] = [it]
      let j = i + 1
      for (; j < items.length; j++) {
        const x = items[j]
        if (isAgent(x)) tools.push(x)
        else if (x.kind !== 'thinking') break
      }
      while (j > i + 1 && !isAgent(items[j - 1])) j-- // trailing thinking stays outside
      if (tools.length >= 2) {
        if (run.length) flush()
        rows.push({ kind: 'agents', id: `agents:${it.id}`, tools })
        i = j - 1
        continue
      }
    }
    if (groupable(it)) run.push(it)
    else if (it.kind === 'thinking' && run.length > 0) run.push(it)
    else {
      if (run.length) flush()
      rows.push({ kind: 'item', id: it.id, item: it })
    }
  }
  if (run.length) flush()
  return rows
}

type Category = 'read' | 'edit' | 'create' | 'run' | 'search' | 'web' | 'mcp' | 'other'

function category(t: ToolItem): Category {
  switch (t.name) {
    case 'Read':
    case 'NotebookRead':
      return 'read'
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return 'edit'
    case 'Write':
      return 'create'
    case 'Bash':
    case 'PowerShell':
    case 'BashOutput':
      return 'run'
    case 'Grep':
    case 'Glob':
    case 'LS':
    case 'ToolSearch':
      return 'search'
    case 'WebFetch':
    case 'WebSearch':
      return 'web'
    default:
      return t.name.startsWith('mcp__') ? 'mcp' : 'other'
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Distinct file paths among tools (falls back to call count when a call has no path). */
function fileCount(tools: ToolItem[]): number {
  const paths = new Set<string>()
  let unnamed = 0
  for (const t of tools) {
    const p = t.input.file_path ?? t.input.notebook_path
    if (typeof p === 'string' && p) paths.add(p.replace(/\\/g, '/').toLowerCase())
    else unnamed++
  }
  return paths.size + unnamed
}

/** One-line summary of a run of tool calls. */
export function summarizeWork(tools: ToolItem[]): string {
  const by = new Map<Category, ToolItem[]>()
  for (const t of tools) {
    const c = category(t)
    const list = by.get(c)
    if (list) list.push(t)
    else by.set(c, [t])
  }
  const parts: string[] = []
  const get = (c: Category) => by.get(c) ?? []
  if (get('read').length) parts.push(`Read ${plural(fileCount(get('read')), 'file', 'files')}`)
  if (get('edit').length) parts.push(`Edited ${plural(fileCount(get('edit')), 'file', 'files')}`)
  if (get('create').length) parts.push(`Wrote ${plural(fileCount(get('create')), 'file', 'files')}`)
  if (get('run').length) parts.push(`Ran ${plural(get('run').length, 'command', 'commands')}`)
  if (get('search').length) parts.push(`Searched ${plural(get('search').length, 'time', 'times')}`)
  if (get('web').length) parts.push(`${plural(get('web').length, 'web request', 'web requests')}`)
  if (get('mcp').length) parts.push(`${plural(get('mcp').length, 'MCP call', 'MCP calls')}`)
  if (get('other').length) parts.push(`${plural(get('other').length, 'other tool', 'other tools')}`)
  return parts.join(' · ')
}

/** Aggregate state of a run: running while any call has no result. */
export function workState(tools: ToolItem[]): { state: 'running' | 'error' | 'done'; errors: number } {
  let errors = 0
  let running = false
  for (const t of tools) {
    if (!t.result) running = true
    else if (t.result.isError) errors++
  }
  return { state: running ? 'running' : errors ? 'error' : 'done', errors }
}

/** True when two arrays hold the same elements (by reference): memo comparison for rows. */
export function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
