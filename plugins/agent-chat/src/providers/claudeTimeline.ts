/**
 * Claude Code records behind the timeline features (turn folds, checkpoints, header stats, task
 * cards, rewinds). Called from `claude.ts`; pure and DOM-free (unit-tested in
 * `test/timeline.test.ts`). Every field is Claude Code's internal format: each one is optional
 * and silently absent when a version does not write it.
 *
 * - `system/turn_duration` (`durationMs`, `messageCount`) → `Transcript.turnEnds` by the turn's prompt.
 * - `file-history-snapshot` (`messageId`, not `isSnapshotUpdate`) → `checkpoint` on that prompt.
 * - `cost-state` (`totalCostUSD`, `totalLinesAdded`, `totalLinesRemoved`, `hasUnknownModelCost`),
 *   `pr-link` (`prNumber`, `prUrl`, `prRepository`) and `gitBranch` on any record → `meta`.
 * - `toolUseResult.task` / `.tasks` of the task tools → `ToolResult.task` / `.tasks`.
 * - Rewinds: Claude Code keeps rewound messages in the file. The next prompt is chained
 *   (`parentUuid`) to the record before the rewound one, so a prompt whose parent comes before an
 *   earlier prompt drops the abandoned branch.
 */
import { isObj, pushItem, rebuildIndex, setMeta, str, type ChatItem, type Json, type TaskRef, type ToolResult, type Transcript } from '../transcript.ts'

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

interface TimelineState {
  /** Record uuid → number of items after it was applied. */
  uuids: Map<string, number>
  /** Checkpoints seen before their prompt. */
  checkpoints: Set<string>
}

function tl(t: Transcript): TimelineState {
  const s = (t.state ??= {})
  let v = s.timeline as TimelineState | undefined
  if (!v || !(v.uuids instanceof Map)) {
    v = { uuids: new Map(), checkpoints: new Set() }
    s.timeline = v
  }
  return v
}

/** The prompt that started the current turn: the last prompt you typed (not a mid-turn message) or slash command. */
export function turnPromptIndex(items: readonly ChatItem[], before = items.length): number {
  for (let i = Math.min(before, items.length) - 1; i >= 0; i--) {
    const it = items[i]
    if ((it.kind === 'user' && !it.queued) || it.kind === 'command') return i
  }
  return -1
}

function recordTurnEnd(t: Transcript, o: Json, at: string | null): boolean {
  const d = finite(o.durationMs)
  if (d === undefined) return false
  const i = turnPromptIndex(t.items)
  if (i < 0) return false
  const id = t.items[i].id
  const prev = t.turnEnds?.[id]
  const end = { durationMs: d, messageCount: finite(o.messageCount), at }
  if (prev && prev.durationMs === end.durationMs && prev.at === end.at) return false
  t.turnEnds = { ...t.turnEnds, [id]: end }
  return true
}

function markCheckpoint(t: Transcript, messageId: string): boolean {
  // Usually written before the prompt; sometimes after it.
  for (let i = t.items.length - 1, n = 0; i >= 0 && n < 400; i--, n++) {
    const it = t.items[i]
    if (it.id !== messageId) continue
    if (it.kind !== 'user' || it.checkpoint) return false
    t.items[i] = { ...it, checkpoint: true }
    return true
  }
  tl(t).checkpoints.add(messageId)
  return false
}

/**
 * A timeline record (no chat item of its own). Returns null when `o` is not one of them, else
 * whether something changed.
 */
export function timelineRecord(t: Transcript, o: Json, at: string | null): boolean | null {
  switch (o.type) {
    case 'file-history-snapshot': {
      if (o.isSnapshotUpdate === true) return false
      const id = str(o.messageId) || (isObj(o.snapshot) ? str(o.snapshot.messageId) : '')
      return id ? markCheckpoint(t, id) : false
    }
    case 'cost-state': {
      const cost = finite(o.totalCostUSD)
      return setMeta(t, {
        costUSD: cost,
        costUnknown: o.hasUnknownModelCost === true ? true : undefined,
        linesAdded: finite(o.totalLinesAdded),
        linesRemoved: finite(o.totalLinesRemoved),
      })
    }
    case 'pr-link': {
      const url = str(o.prUrl)
      if (!/^https?:\/\//.test(url)) return false
      const cur = t.meta?.pr
      if (cur && cur.url === url) return false
      return setMeta(t, { pr: { url, number: finite(o.prNumber), repository: str(o.prRepository) || undefined } })
    }
  }
  if (o.type === 'system' && o.subtype === 'turn_duration') return recordTurnEnd(t, o, at)
  return null
}

/** `gitBranch` on any record (not a detached `HEAD`). True when it changed. */
export function branchOf(t: Transcript, o: Json): boolean {
  const b = str(o.gitBranch)
  return b && b !== 'HEAD' ? setMeta(t, { gitBranch: b }) : false
}

const isHumanPrompt = (o: Json): boolean => {
  if (o.type !== 'user' || o.isMeta === true || o.isCompactSummary === true) return false
  const c = isObj(o.message) ? o.message.content : undefined
  if (typeof c === 'string') return c.trim() !== '' && !c.includes('<command-name>') && !c.startsWith('<local-command-')
  if (!Array.isArray(c)) return false
  return !c.some((b) => isObj(b) && b.type === 'tool_result') && c.some((b) => isObj(b) && b.type === 'text')
}

/**
 * Before applying a prompt: when it continues from before an earlier prompt (a rewind), drop the
 * rewound items. True when items were dropped.
 */
export function pruneRewound(t: Transcript, o: Json): boolean {
  if (t.sidechain || !isHumanPrompt(o)) return false
  const parent = str(o.parentUuid)
  if (!parent) return false
  const at = tl(t).uuids.get(parent)
  if (at === undefined || at >= t.items.length) return false
  // Only when a prompt of yours is cut: a parent pointing a few records back is ordinary.
  let cut = false
  for (let i = at; i < t.items.length && !cut; i++) {
    const it = t.items[i]
    cut = (it.kind === 'user' && !it.queued) || it.kind === 'command'
  }
  if (!cut) return false
  const dropped = t.items.length - at
  t.items.length = at
  rebuildIndex(t)
  pushItem(t, {
    kind: 'notice',
    id: `${str(o.uuid) || `rewind-${at}`}:rewound`,
    at: typeof o.timestamp === 'string' ? o.timestamp : null,
    tone: 'muted',
    text: 'Rewound — the conversation continues from here',
    detail: `${dropped} later ${dropped === 1 ? 'item was' : 'items were'} rewound in Claude Code.`,
  })
  return true
}

/** After applying a record: remember where it ended, and flag a prompt whose checkpoint came first. */
export function afterRecord(t: Transcript, o: Json, from: number): boolean {
  const s = tl(t)
  const uuid = str(o.uuid)
  if (uuid && !(o.isSidechain === true && !t.sidechain)) s.uuids.set(uuid, t.items.length)
  if (s.checkpoints.size === 0) return false
  let changed = false
  for (let i = from; i < t.items.length; i++) {
    const it = t.items[i]
    if (it.kind === 'user' && s.checkpoints.has(it.id)) {
      s.checkpoints.delete(it.id)
      if (!it.checkpoint) {
        t.items[i] = { ...it, checkpoint: true }
        changed = true
      }
    }
  }
  return changed
}

function taskRef(v: unknown): TaskRef | null {
  if (!isObj(v)) return null
  const id = typeof v.id === 'number' ? String(v.id) : str(v.id) || str(v.taskId)
  if (!id) return null
  const r: TaskRef = { id }
  if (str(v.subject)) r.subject = str(v.subject)
  if (str(v.status)) r.status = str(v.status)
  if (str(v.activeForm)) r.activeForm = str(v.activeForm)
  if (str(v.owner)) r.owner = str(v.owner)
  if (Array.isArray(v.blockedBy)) r.blockedBy = v.blockedBy.map((x) => String(x))
  return r
}

/** Task tool results (`toolUseResult.task`, `.tasks`). */
export function taskFacts(r: ToolResult, u: Json) {
  const one = taskRef(u.task)
  if (one) r.task = one
  if (Array.isArray(u.tasks)) {
    const list = u.tasks.map(taskRef).filter((x): x is TaskRef => x !== null)
    if (list.length || u.tasks.length === 0) r.tasks = list
  }
}
