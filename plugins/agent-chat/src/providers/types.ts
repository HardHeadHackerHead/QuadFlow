import type { PluginContext } from '@quadflow/plugin-api'
import type { ChatItem, LineParser, Transcript } from '../transcript'

/** The session a chat follows. */
export interface SessionRef {
  providerId: string
  sessionId: string
  cwd: string
}

/**
 * Follows the agent PROCESS of a session: reports when it continues in another session
 * (Claude Code `/clear`, `/resume`), so the chat follows the terminal instead of a dead file.
 * `onSwitch` gets the new session id; the returned function stops watching. `homePath`: the
 * current session file's home-relative path, when known.
 */
export type SessionSwitchWatcher = (
  ctx: PluginContext,
  ref: SessionRef,
  onSwitch: (sessionId: string) => void,
  o?: { homePath?: string | null },
) => () => void

/** What Agent Chat knows about one agent provider (`providers/index.ts` registry). */
export interface ChatProvider {
  /** The agent provider id (`contributes.agentProvider.id` of its plugin). */
  id: string
  /** Transcript line → chat items. */
  parseLine: LineParser
  /** Provider state for a chunk that comes before `newer` ("load earlier"). */
  olderState?(newer: Transcript): Record<string, unknown> | undefined
  watchSessionSwitches?: SessionSwitchWatcher
  /** Subagent threads of the session whose file is `sessionHomePath` (null: none for this provider). */
  subagents?(ctx: PluginContext, sessionHomePath: string, onChange: () => void): SubagentSource | null
}

/** A subagent's transcript, by the parent's tool call (structurally `rows/Thread.tsx` `SubagentThread`). */
export interface SubagentThreadData {
  items: ChatItem[]
  agentType?: string
  running?: boolean
  /** The subagent's id (its file `agent-<id>.jsonl`; `SendMessage` / task-notification id). */
  agentId?: string
  /** Its name, when it was spawned with one (meta `name`; how the CLI's agent panel labels it). */
  name?: string
  description?: string
  /** 1 = spawned by the main session, 2 = by a subagent, … (meta `spawnDepth`). */
  spawnDepth?: number
  /** The subagent that spawned it (meta `parentAgentId`), for nested agents. */
  parentAgentId?: string
  /** Launched in the background (meta `requestShape: "background"`). */
  background?: boolean
  /** The model it runs on, from its own replies (unset until it replied). */
  model?: string
  /** The model it was asked to run on (meta `model`: an id or an alias like "sonnet"). */
  requestedModel?: string
}

/** Follows a session's subagents. A thread object is replaced (never mutated) when it changes. */
export interface SubagentSource {
  /** Re-list subagents and read what they appended (call when the parent transcript changed). */
  refresh(): Promise<void>
  /** A parent tool call → agent link learned from the parent transcript. */
  link(toolUseId: string, agentId: string): void
  /** Parent tool call id → thread. */
  threads(): ReadonlyMap<string, SubagentThreadData>
  stop(): void
  /**
   * Keep re-reading while someone watches closely (an open agent view, a conversation with a
   * subagent that may resume it), even when no subagent is running. Counted: call with `false`
   * once per `true`.
   */
  keepAlive?(on: boolean): void
}
