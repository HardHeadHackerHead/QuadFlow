/**
 * Session browser helpers: what a transcript file's head / tail says about the session. Pure
 * (unit-tested in `test/browser.test.ts`). Only the first / last few KB of a file are ever read.
 */

/** quadflow-core `nonalnum_dash`: every char outside `[A-Za-z0-9]` becomes `-` (Claude's project dirs). */
export const nonalnumDash = (s: string) => s.replace(/[^A-Za-z0-9]/g, '-')

const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i

/** The JSON records of a chunk; a line cut at either end does not parse and is skipped. */
function records(chunk: string): Record<string, unknown>[] {
  const lines = chunk.split('\n')
  const out: Record<string, unknown>[] = []
  for (const l of lines) {
    const s = l.trim()
    if (!s.startsWith('{')) continue
    try {
      const v = JSON.parse(s)
      if (v && typeof v === 'object' && !Array.isArray(v)) out.push(v as Record<string, unknown>)
    } catch {
      // partial / not JSON
    }
  }
  return out
}

const unescapeJson = (s: string) => {
  try {
    return JSON.parse(`"${s}"`) as string
  } catch {
    return s
  }
}

/** One line, at most `max` chars. */
export function oneLine(s: string, max = 120): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Text a person typed (not a tool result, command wrapper or injected context). */
function promptText(content: unknown): string | null {
  let text: string | null = null
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) {
    for (const b of content) {
      const o = b as { type?: unknown; text?: unknown }
      if ((o?.type === 'text' || o?.type === 'input_text') && typeof o.text === 'string') {
        text = o.text
        break
      }
      if (o?.type === 'tool_result') return null
    }
  }
  if (!text) return null
  const t = text.trim()
  if (!t || t.startsWith('<') || t.startsWith('Caveat:')) return null
  return t
}

/** Claude Code: the session title (`ai-title` / `summary` records), from the end of the file. */
export function claudeTitle(tail: string): string | null {
  const recs = records(tail)
  for (let i = recs.length - 1; i >= 0; i--) {
    const r = recs[i]
    if (r.type === 'ai-title' && typeof r.aiTitle === 'string' && r.aiTitle.trim()) return oneLine(r.aiTitle)
    if (r.type === 'summary' && typeof r.summary === 'string' && r.summary.trim()) return oneLine(r.summary)
  }
  // A long last line can hide the record from the line parser.
  const all = [...tail.matchAll(/"type":"ai-title","aiTitle":"((?:[^"\\]|\\.)*)"/g)]
  return all.length ? oneLine(unescapeJson(all[all.length - 1][1])) : null
}

/** Claude Code: the first prompt, from the start of the file. */
export function claudeFirstPrompt(head: string): string | null {
  for (const r of records(head)) {
    if (r.type !== 'user' || r.isMeta) continue
    const t = promptText((r.message as { content?: unknown } | undefined)?.content)
    if (t) return oneLine(t)
  }
  return null
}

/** Codex: the session's working directory (`session_meta` record, the first line). */
export function codexCwd(head: string): string | null {
  for (const r of records(head).slice(0, 3)) {
    const p = r.payload as { cwd?: unknown } | undefined
    if (r.type === 'session_meta' && typeof p?.cwd === 'string') return p.cwd
  }
  // The first line is long (instructions): find the field in the raw text.
  const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(head)
  return m ? unescapeJson(m[1]) : null
}

/** Codex: the session id (`session_meta`), else the UUID at the end of the rollout file name. */
export function codexSessionId(fileName: string, head: string): string | null {
  const m = /"type":"session_meta".*?"(?:session_)?id":"([^"]+)"/.exec(head)
  if (m) return m[1]
  const f = fileName.replace(/\.jsonl$/, '')
  const all = [...f.matchAll(new RegExp(UUID.source, 'gi'))]
  return all.length ? all[all.length - 1][1] : null
}

/** Codex: the first prompt (`event_msg` `user_message`, or a user `response_item`). */
export function codexFirstPrompt(head: string): string | null {
  for (const r of records(head)) {
    const p = r.payload as { type?: unknown; message?: unknown; role?: unknown; content?: unknown } | undefined
    if (!p) continue
    if (r.type === 'event_msg' && p.type === 'user_message' && typeof p.message === 'string') {
      const t = promptText(p.message)
      if (t) return oneLine(t)
    }
    if (r.type === 'response_item' && p.type === 'message' && p.role === 'user') {
      const t = promptText(p.content)
      if (t) return oneLine(t)
    }
  }
  return null
}

/** Human size: 12 KB, 3.4 MB. */
export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Directory names that are numbers (Codex `YYYY/MM/DD`), newest first. */
export const numericDesc = (names: string[]) => names.filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(b) - Number(a))
