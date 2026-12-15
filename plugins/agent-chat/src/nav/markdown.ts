/**
 * A session, a turn or one item as Markdown (Copy turn, Export as Markdown). Tool calls become one
 * line each; outputs are left out (they are what the terminal is for). Pure (unit-tested).
 */
import { toolSummary, type ChatItem, type TranscriptMeta } from '../transcript.ts'
import { formatDuration, type Turn } from './turns.ts'

const quote = (s: string) =>
  s
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n')

export function itemMarkdown(it: ChatItem, cwd?: string): string | null {
  switch (it.kind) {
    case 'user':
      return `**You${it.queued ? ' (while it worked)' : ''}:**\n\n${quote(it.text || '(image)')}${it.images.length ? `\n>\n> _${it.images.length} image${it.images.length === 1 ? '' : 's'}_` : ''}`
    case 'command':
      return `\`${it.name}${it.args ? ` ${it.args}` : ''}\``
    case 'assistant':
      return it.text
    case 'tool': {
      const s = toolSummary(it.name, it.input, cwd).replace(/\s+/g, ' ').trim()
      const status = !it.result ? ' _(running)_' : it.result.isError ? ' _(failed)_' : ''
      return `- \`${it.name}\`${s ? ` ${s.length > 140 ? `${s.slice(0, 139)}…` : s}` : ''}${status}`
    }
    case 'notice':
      return it.tone === 'error' ? `> **Error:** ${it.text}` : `_${it.text}_`
    case 'task':
      return `_Background task ${it.status}: ${it.summary}_`
    case 'peer':
      return `**${it.from}:**\n\n${quote(it.text)}`
    case 'shell':
      return `\`! ${it.command}\``
    case 'memory':
      return `_Memory: ${it.text}_`
    case 'thinking':
      return null
  }
}

/** Items as Markdown: consecutive tool lines stay one list. */
export function itemsMarkdown(items: readonly ChatItem[], cwd?: string): string {
  const out: string[] = []
  let prevTool = false
  for (const it of items) {
    const md = itemMarkdown(it, cwd)
    if (md === null) continue
    const tool = it.kind === 'tool'
    if (tool && prevTool) out[out.length - 1] += `\n${md}`
    else out.push(md)
    prevTool = tool
  }
  return out.join('\n\n')
}

export function turnMarkdown(items: readonly ChatItem[], t: Turn, cwd?: string): string {
  const body = itemsMarkdown(items.slice(t.start, t.end), cwd)
  const facts: string[] = []
  if (t.durationMs !== null) facts.push(`${t.state === 'interrupted' ? 'Stopped after' : 'Worked for'} ${formatDuration(t.durationMs)}`)
  if (t.files.length) facts.push(`${t.files.length} file${t.files.length === 1 ? '' : 's'} +${t.added} −${t.removed}`)
  return facts.length ? `${body}\n\n_${facts.join(' · ')}_` : body
}

export function sessionMarkdown(items: readonly ChatItem[], meta: TranscriptMeta | undefined, o: { sessionId?: string; cwd?: string; agent?: string } = {}): string {
  const head: string[] = [`# ${meta?.title || 'Agent session'}`]
  const facts: string[] = []
  if (o.agent) facts.push(o.agent)
  if (meta?.model) facts.push(meta.model)
  if (meta?.gitBranch) facts.push(`branch \`${meta.gitBranch}\``)
  if (o.sessionId) facts.push(`session \`${o.sessionId}\``)
  if (facts.length) head.push(facts.join(' · '))
  return `${head.join('\n\n')}\n\n---\n\n${itemsMarkdown(items, o.cwd)}\n`
}
