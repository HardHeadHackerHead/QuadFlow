/**
 * What an approval prompt's options mean and what the prompt is about. Pure (unit-tested).
 *
 * The options come from the terminal screen (`interaction/prompt.ts`) and their wording changes
 * between agent versions and dialogs (see README.md in this folder), so they are classified by
 * their leading words rather than matched exactly:
 *
 * - `allow`        "Yes", "Yes, just this once", "Yes, proceed", "Yes, manually approve edits"
 * - `allowAlways`  "Yes, and don't ask again for …", "Yes, allow all edits during this session",
 *                  "Yes, and use auto mode", "Yes, auto-accept edits", "… for this session"
 * - `deny`         "No", "No, keep planning", "No, continue without running it"
 * - `denyFeedback` "No, and tell Claude what to do differently (esc)" / "… tell Codex …" — the
 *                  card asks for the feedback first (an empty one is a plain "No")
 * - `text`         an option that IS a text field in the TUI ("Tell Claude what to change",
 *                  "Type something."): its digit focuses the field, then the text and Enter
 */

export type OptionRole = 'allow' | 'allowAlways' | 'deny' | 'denyFeedback' | 'text'

export function optionRole(label: string): OptionRole {
  const l = cleanLabel(label).toLowerCase()
  if (/^(no|deny|reject)\b.*\btell\b/.test(l)) return 'denyFeedback'
  if (/^(no|deny|reject|cancel|don'?t)\b/.test(l)) return 'deny'
  if (/^(tell (claude|codex|the agent)|type (something|here|your)|other\b|something else)/.test(l) || /…$|\.\.\.$/.test(l)) return 'text'
  if (/^(yes|allow|approve|accept)\b/.test(l)) {
    if (/(don.?t ask again|always|for this session|during this session|for the session|allow all|auto-accept|auto mode|switch to|in the future|for this conversation|bypass)/.test(l)) return 'allowAlways'
    return 'allow'
  }
  return 'allow'
}

/** The option text without the TUI's key hints ("(esc)", "(y)", "(shift+tab)"). */
export function cleanLabel(label: string): string {
  return label
    .replace(/\s*\((?:esc|enter|tab|shift\+tab|ctrl\+[a-z]|[a-z])\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The option that denies (for Esc): "No, and tell …" or "No …", else null. */
export function denyIndex(labels: readonly string[]): number {
  const roles = labels.map(optionRole)
  const fb = roles.indexOf('denyFeedback')
  return fb >= 0 ? fb : roles.indexOf('deny')
}

export type PromptKind = 'command' | 'edit' | 'create' | 'read' | 'fetch' | 'search' | 'mcp' | 'plan' | 'network' | 'agent' | 'tool' | 'dialog'

export interface PromptSubject {
  kind: PromptKind
  /** Card heading ("Run command", "Edit file"). */
  title: string
  /** The thing itself in one line: the command, the file, the URL. */
  target: string | null
  /** A short explanation (the Bash call's description). */
  note: string | null
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : null)

/**
 * What a prompt is about, from the pending tool call (transcript) when there is one, else from the
 * dialog's own heading on screen.
 */
export function promptSubject(tool: { name: string; input: Record<string, unknown> } | null, screenTitle: string): PromptSubject {
  if (tool) {
    const { name, input } = tool
    const n = name.toLowerCase()
    if (n === 'bash' || n === 'powershell' || n === 'shell' || n === 'exec_command' || n === 'local_shell') {
      const cmd = str(input.command) ?? (Array.isArray(input.command) ? input.command.join(' ') : null) ?? str(input.cmd)
      return { kind: 'command', title: 'Run command', target: cmd, note: str(input.description) }
    }
    if (n === 'edit' || n === 'multiedit' || n === 'notebookedit' || n === 'apply_patch') {
      return { kind: 'edit', title: 'Edit file', target: str(input.file_path) ?? str(input.notebook_path) ?? str(input.path), note: null }
    }
    if (n === 'write') return { kind: 'create', title: 'Write file', target: str(input.file_path), note: null }
    if (n === 'read' || n === 'glob' || n === 'grep') return { kind: 'read', title: `${name} outside the project`, target: str(input.file_path) ?? str(input.path) ?? str(input.pattern), note: null }
    if (n === 'webfetch') return { kind: 'fetch', title: 'Fetch web page', target: str(input.url), note: str(input.prompt) }
    if (n === 'websearch') return { kind: 'search', title: 'Search the web', target: str(input.query), note: null }
    if (n === 'exitplanmode') return { kind: 'plan', title: 'Plan ready for review', target: null, note: null }
    if (n === 'agent' || n === 'task') return { kind: 'agent', title: screenTitle || 'Subagent needs approval', target: null, note: str(input.description) }
    const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
    if (mcp) return { kind: 'mcp', title: `Use ${mcp[2]}`, target: `${mcp[1]} (MCP server)`, note: null }
    return { kind: 'tool', title: `Use ${name}`, target: null, note: null }
  }
  const t = screenTitle.trim()
  if (/network|host|connection/i.test(t)) return { kind: 'network', title: t, target: null, note: null }
  return { kind: 'tool', title: t || 'Approval needed', target: null, note: null }
}
