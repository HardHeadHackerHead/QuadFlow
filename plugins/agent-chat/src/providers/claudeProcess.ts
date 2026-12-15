/**
 * Follow a Claude Code PROCESS across sessions.
 *
 * `/clear` and `/resume` make the running CLI continue in another session file, while the terminal
 * stays bound to the session it was launched with. Claude Code keeps one small registry file per
 * running interactive process, `~/.claude/sessions/<pid>.json` (`{ pid, sessionId, cwd, startedAt,
 * status, … }`), whose `sessionId` is the session that process is in NOW. So: find the registry
 * entry that holds our session id, remember its pid, and when that entry's `sessionId` changes,
 * the same process — the same terminal — moved on. Keying on the process makes this safe with
 * several Claude terminals in one project folder; nothing is guessed from file times.
 *
 * The registry is Claude Code's internal state: missing or unreadable files simply mean no
 * switch is ever reported.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { isObj } from '../transcript.ts'
import type { SessionRef } from './types'

export interface ClaudeProcessEntry {
  pid: number
  sessionId: string
  cwd: string | null
  /** Process start (epoch ms) — tells a reused pid apart. */
  startedAt: number | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ENTRY_FILE = /^\d+\.json$/

/** One `~/.claude/sessions/<pid>.json`; null when it is not (yet) a complete entry. */
export function parseProcessEntry(text: string): ClaudeProcessEntry | null {
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(o) || typeof o.pid !== 'number' || typeof o.sessionId !== 'string' || !UUID.test(o.sessionId)) return null
  return {
    pid: o.pid,
    sessionId: o.sessionId,
    cwd: typeof o.cwd === 'string' ? o.cwd : null,
    startedAt: typeof o.startedAt === 'number' ? o.startedAt : null,
  }
}

/**
 * Claude's config folder (home-relative) from a session file's home path
 * (`.claude/projects/<dir>/<id>.jsonl` → `.claude`); `.claude` when unknown.
 */
export function configDirOf(homePath: string | null | undefined): string {
  const i = homePath ? homePath.lastIndexOf('/projects/') : -1
  return i > 0 ? homePath!.slice(0, i) : '.claude'
}

export interface WatchOptions {
  /** Re-read the process's entry this often once found. */
  pollMs?: number
  /** Look for the entry holding our session this often until found. */
  searchMs?: number
  /** Session file home path (where Claude's config folder is). */
  homePath?: string | null
}

/** `ChatProvider.watchSessionSwitches` for Claude Code. */
export function watchClaudeProcess(ctx: PluginContext, ref: SessionRef, onSwitch: (sessionId: string) => void, o: WatchOptions = {}): () => void {
  const pollMs = o.pollMs ?? 2000
  const searchMs = o.searchMs ?? 5000
  const dir = `${configDirOf(o.homePath)}/sessions`
  let current = ref.sessionId
  let proc: (ClaudeProcessEntry & { file: string }) | null = null
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const read = async (file: string): Promise<ClaudeProcessEntry | 'gone' | null> => {
    let text: string
    try {
      text = await ctx.fs.readText(file, 'home')
    } catch {
      return 'gone'
    }
    return parseProcessEntry(text) // null: being rewritten — try again next tick
  }

  const search = async () => {
    const entries = await ctx.fs.list(dir, 'home').catch(() => [])
    const files = entries.filter((e) => e.kind === 'file' && ENTRY_FILE.test(e.name)).sort((a, b) => b.modifiedAt - a.modifiedAt)
    for (const e of files) {
      if (stopped) return null
      const file = `${dir}/${e.name}`
      const p = await read(file)
      if (p && p !== 'gone' && p.sessionId === current) return { ...p, file }
    }
    return null
  }

  const tick = async () => {
    if (stopped) return
    try {
      if (!proc) proc = await search()
      else {
        const p = await read(proc.file)
        if (p === 'gone' || (p && (p.pid !== proc.pid || (proc.startedAt !== null && p.startedAt !== proc.startedAt)))) {
          // The process ended (or its pid was reused): look for one holding our session again.
          proc = null
        } else if (p && p.sessionId !== current) {
          current = p.sessionId
          if (!stopped) onSwitch(current)
        }
      }
    } catch {
      // Next tick.
    } finally {
      if (!stopped) timer = setTimeout(() => void tick(), proc ? pollMs : searchMs)
    }
  }
  void tick()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
