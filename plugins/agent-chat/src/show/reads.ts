/**
 * What this chat's own transcript says about the agent and a page's answer: is the agent running
 * `quadflow show answer <id> --wait` right now, did such a wait end (it returned, or the user
 * stopped it), which answer revision did the agent read, did the user mention the page in a
 * message. Pure and DOM-free (unit-tested in `test/show-reads.test.ts`).
 *
 * The waiting marker on disk alone is not enough: stopping a tool call does not always stop the
 * command (on Windows a `quadflow` started from Git Bash outlives its killed shell), so an
 * orphaned `--wait` keeps the marker live and reads the answer while the agent never sees it. When
 * this chat ran a wait for the page and every such call has ended, the marker is not the agent.
 */
import { codeOnly, isRenderId } from './detect.ts'

export interface AgentReads {
  /** A `show answer <id> --wait` call of this chat has no result yet. */
  waiting: boolean
  /** This chat ran a `--wait` for the page and it ended (returned, failed or was stopped). */
  waitEnded: boolean
  /** The highest answer revision a `show answer <id>` call of this chat printed, or null. */
  readRevision: number | null
  /** When a user message of this chat last named the page id (e.g. "I answered … (show <id>)"), ISO; '' = unknown time; null = never. */
  mentionedAt: string | null
}

export const NO_READS: AgentReads = { waiting: false, waitEnded: false, readRevision: null, mentionedAt: null }

const ANSWER_RE =
  /(?:^|[\s;&|("'`/\\])quadflow(?:-cli|-tauri)?(?:\.exe)?["']?(?:\s+(?:--json|--project(?:=\S+|\s+(?:"[^"]*"|'[^']*'|\S+))))*\s+show\s+answer((?:\s+[^\s;&|]+)+)/gi

/** The `show answer` calls in a shell command: the page id and whether it waits. */
export function answerCalls(command: string): { id: string; wait: boolean }[] {
  const out: { id: string; wait: boolean }[] = []
  const code = codeOnly(command)
  for (const m of code.matchAll(ANSWER_RE)) {
    const args = m[1].trim().split(/\s+/)
    let id: string | null = null
    let wait = false
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '--wait') {
        const v = Number(args[i + 1])
        wait = Number.isFinite(v) && v > 0
        i++
      } else if (a.startsWith('--wait=')) wait = Number(a.slice(7)) > 0
      else if (!a.startsWith('-') && id === null && isRenderId(a)) id = a
    }
    if (id) out.push({ id, wait })
  }
  return out
}

/** The answer revision a `show answer` output reports as answered (submitted or skipped), or null. */
export function answeredRevision(text: string, id: string): number | null {
  if (!text.includes(id)) return null
  const brace = text.indexOf('{"ok"')
  if (brace >= 0) {
    try {
      const v = JSON.parse(text.slice(brace, text.lastIndexOf('}') + 1)) as { data?: { answered?: boolean; revision?: number; id?: string } }
      if (v.data?.answered && typeof v.data.revision === 'number' && v.data.id === id) return v.data.revision
    } catch {
      /* fall back to the text */
    }
    const m = /"answered"\s*:\s*true[\s\S]*?"revision"\s*:\s*(\d+)/.exec(text)
    if (m) return Number(m[1])
  }
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes(id)) continue
    const m = /^(?:Answer to .*, revision (\d+),|The user skipped .*\(revision (\d+),)/.exec(line.trim())
    if (m) return Number(m[1] ?? m[2])
  }
  return null
}

interface ItemLike {
  kind: string
  text?: string
  name?: string
  input?: Record<string, unknown>
  result?: unknown
  taskId?: string
  status?: string
  at?: string | null
}

/** Every page's reads in one pass over the transcript items. */
export function agentReads(items: readonly ItemLike[]): Map<string, AgentReads> {
  const out = new Map<string, AgentReads>()
  const get = (id: string) => {
    let r = out.get(id)
    if (!r) out.set(id, (r = { ...NO_READS }))
    return r
  }
  // Background shell calls finish with a task item.
  const finished = new Set<string>()
  for (const it of items) if (it.kind === 'task' && it.taskId && it.status && it.status !== 'running') finished.add(it.taskId)
  for (const it of items) {
    if (it.kind === 'user' && typeof it.text === 'string') {
      for (const m of it.text.matchAll(/\b\d{8}-\d{6}-[0-9a-z]{4}(?:-[0-9a-z-]{1,40})?\b/g)) if (isRenderId(m[0])) {
          const r = get(m[0])
          const at = it.at ?? ''
          if (r.mentionedAt === null || at > r.mentionedAt) r.mentionedAt = at
        }
      continue
    }
    if (it.kind !== 'tool' || (it.name !== 'Bash' && it.name !== 'PowerShell')) continue
    const command = it.input?.command
    if (typeof command !== 'string') continue
    for (const c of answerCalls(command)) {
      const r = get(c.id)
      const res = (it.result ?? null) as { text: string; backgroundTaskId?: string } | null
      const running = !res || (!!res.backgroundTaskId && !finished.has(res.backgroundTaskId))
      if (c.wait) {
        if (running) r.waiting = true
        else r.waitEnded = true
      }
      if (res && !res.backgroundTaskId) {
        const rev = answeredRevision(res.text, c.id)
        if (rev !== null && (r.readRevision === null || rev > r.readRevision)) r.readRevision = rev
      }
    }
  }
  return out
}

/**
 * Does an agent wait for the page? The marker must be live, and when this chat ran waits for the
 * page, one of them must still be running (else the marker belongs to an orphaned command).
 */
export function agentWaits(markerLive: boolean, reads: AgentReads | null | undefined): boolean {
  if (!markerLive) return false
  if (reads && reads.waitEnded && !reads.waiting) return false
  return true
}

/** What the card says after a submit / skip. */
export type AfterAnswer =
  /** The agent read this revision (its `show answer` output is in the chat). */
  | 'delivered'
  /** An agent waits: it gets the answer now. */
  | 'sent'
  /** The user already wrote to the agent about the page. */
  | 'told'
  /** Nobody waits: offer "Tell the agent" (a note in the composer). */
  | 'tell'
  /** Nobody waits and there is no composer (the session browser): just saved. */
  | 'saved'

export function afterAnswer(o: { status: 'submitted' | 'declined'; revision: number; answeredAt: string; waiting: boolean; reads: AgentReads | null | undefined; canTell: boolean; dismissed: boolean }): AfterAnswer {
  const r = o.reads ?? NO_READS
  if (r.readRevision !== null && r.readRevision >= o.revision) return 'delivered'
  if (o.waiting) return 'sent'
  // A message about the page after this answer (timestamps are ISO; an unknown time counts).
  if (r.mentionedAt !== null && (r.mentionedAt === '' || !o.answeredAt || r.mentionedAt >= o.answeredAt)) return 'told'
  return o.canTell && !o.dismissed && o.status === 'submitted' ? 'tell' : 'saved'
}
