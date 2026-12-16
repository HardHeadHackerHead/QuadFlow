/**
 * Agent terminals waiting to be resumed: restored on a fresh PTY (after an app restart), so their
 * agent is not running. Switching projects keeps PTYs alive and reattaches to them on the way back;
 * a reattached terminal normally runs its agent still, but not one of these, so the set is what
 * keeps the Resume card up until the agent is (re)started or the binding dropped.
 *
 * Kept in `sessionStorage` too: it survives a reload of the window (the PTYs do as well) and is
 * empty after an app restart (when every PTY is fresh again).
 */
const KEY = 'qf:pending-resume'

let ids: Set<string> | null = null

function load(): Set<string> {
  if (ids) return ids
  ids = new Set()
  try {
    const raw = sessionStorage.getItem(KEY)
    if (raw) for (const id of JSON.parse(raw) as unknown[]) if (typeof id === 'string') ids.add(id)
  } catch {
    /* no storage: memory only */
  }
  return ids
}

function save(s: Set<string>): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...s]))
  } catch {
    /* memory only */
  }
}

/**
 * Has the agent of a terminal just restored on a PTY already started? A fresh PTY: no (and it
 * is remembered as waiting). A reattached one: yes, unless it was still waiting.
 */
export function restoredAgentRunning(terminalId: string, reattached: boolean, hasAgent: boolean): boolean {
  if (!hasAgent) return false
  const s = load()
  if (!reattached) {
    if (!s.has(terminalId)) {
      s.add(terminalId)
      save(s)
    }
    return false
  }
  return !s.has(terminalId)
}

/** The terminal's agent was (re)started, its binding dropped, or the terminal closed. */
export function clearPendingResume(terminalId: string): void {
  const s = load()
  if (s.delete(terminalId)) save(s)
}
