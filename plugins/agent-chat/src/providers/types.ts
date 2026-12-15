import type { PluginContext } from '@quadflow/plugin-api'
import type { LineParser, Transcript } from '../transcript'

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
}
