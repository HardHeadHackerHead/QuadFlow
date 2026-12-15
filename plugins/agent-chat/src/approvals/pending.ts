/**
 * The tool call the agent is waiting on, from the transcript. Pure (unit-tested).
 *
 * Claude Code writes the assistant message with its `tool_use` before it asks for permission (or
 * shows a question / plan dialog), and the `tool_result` only once that is answered — so a call
 * without a result at the end of the current turn is what a dialog on screen is about.
 */
import type { ChatItem } from '../transcript.ts'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>

export type PendingKind = 'ask' | 'plan' | 'tool'

export interface PendingInteraction {
  kind: PendingKind
  item: ToolItem
}

const ASK = new Set(['AskUserQuestion'])
const PLAN = new Set(['ExitPlanMode'])

/** Tool calls of the current turn (after the last prompt) still without a result, oldest first. */
export function pendingTools(items: readonly ChatItem[]): ToolItem[] {
  const out: ToolItem[] = []
  let last = true
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'notice' && it.tone === 'info') continue
    // The turn ended with a reply (or a local command): nothing is waiting any more.
    if (last && (it.kind === 'assistant' || it.kind === 'command')) return []
    last = false
    if (it.kind === 'user') break
    if (it.kind === 'tool' && it.result === null) out.unshift(it)
  }
  return out
}

/** The call a dialog would be about: a question or a plan first, else the newest pending call. */
export function pendingInteraction(items: readonly ChatItem[]): PendingInteraction | null {
  const tools = pendingTools(items)
  if (tools.length === 0) return null
  const ask = tools.find((t) => ASK.has(t.name))
  if (ask) return { kind: 'ask', item: ask }
  const plan = tools.find((t) => PLAN.has(t.name))
  if (plan) return { kind: 'plan', item: plan }
  // Prefer a call that can prompt over a running subagent (whose own calls are not in this list).
  const direct = [...tools].reverse().find((t) => t.name !== 'Agent' && t.name !== 'Task')
  return { kind: 'tool', item: direct ?? tools[tools.length - 1] }
}
