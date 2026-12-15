/**
 * The `/` menu: what can follow a slash at the start of a message. Pure (unit-tested).
 *
 * The menu is an approximation of the CLI's own: built-in commands from a static documented list,
 * plus skills and custom commands found on disk (`commands.ts`). The live CLI also knows MCP
 * prompts and plugin commands we cannot see, so text that matches nothing is still sent verbatim.
 */

export type CommandSource = 'builtin' | 'project' | 'personal'

export interface SlashCommand {
  /** Without the slash: `compact`, `deploy`, `prompts:review`. */
  name: string
  description: string
  /** Shown after the name (`[instructions]`). */
  argHint?: string
  source: CommandSource
  /** A skill (`.claude/skills/<name>/SKILL.md`) rather than a command. */
  skill?: boolean
  /** Runs at once without arguments (Enter on it sends it). */
  noArgs?: boolean
}

const b = (name: string, description: string, argHint?: string): SlashCommand => ({ name, description, argHint, source: 'builtin', noArgs: argHint === undefined })

/**
 * Claude Code built-ins worth offering from a chat (dialog-only ones that need the terminal, like
 * `/config` or `/theme`, are left out: they open a full-screen picker in the terminal). Source:
 * https://code.claude.com/docs/en/commands (Claude Code 2.1.3xx).
 */
export const CLAUDE_BUILTINS: readonly SlashCommand[] = [
  b('clear', 'Start a new conversation with empty context', '[name]'),
  b('compact', 'Summarize the conversation to free up context', '[instructions]'),
  b('model', 'Switch the model (and make it the default)', '[model]'),
  b('effort', 'Set the effort level: low … max, or auto', '[level]'),
  b('context', 'Show context usage as a colored grid'),
  b('usage', 'Show session cost, usage and limits'),
  b('btw', 'Ask a side question without adding it to the conversation', '<question>'),
  b('rewind', 'Rewind the conversation and/or code to an earlier point'),
  b('resume', 'Resume another conversation', '[session]'),
  b('branch', 'Branch the conversation here and switch to the branch', '[name]'),
  b('plan', 'Enter plan mode, optionally with a task', '[description]'),
  b('review', 'Review the current diff, a PR or a branch', '[pr#|branch|path]'),
  b('security-review', 'Check the branch changes for security issues'),
  b('init', 'Create a CLAUDE.md guide for the project'),
  b('memory', 'Edit CLAUDE.md memory files'),
  b('diff', 'Review the changes in the working tree'),
  b('tasks', 'Background work in this session (subagents, shells)'),
  b('agents', 'Create or manage subagents'),
  b('skills', 'List available skills'),
  b('mcp', 'Manage MCP server connections', '[reconnect|enable|disable <server>]'),
  b('permissions', 'Manage allow / ask / deny rules'),
  b('hooks', 'View hook configurations'),
  b('add-dir', 'Add a working directory', '<path>'),
  b('fast', 'Toggle fast mode', '[on|off]'),
  b('export', 'Export the conversation as text', '[filename]'),
  b('copy', 'Copy the last response to the clipboard', '[N]'),
  b('rename', 'Rename this session', '[name]'),
  b('recap', 'One-line summary of the session'),
  b('status', 'Version, model, account and connectivity'),
  b('doctor', 'Diagnose the installation and settings'),
  b('help', 'Show help and available commands'),
  b('exit', 'Exit Claude Code'),
]

/** Codex CLI slash commands (https://developers.openai.com/codex/cli/slash-commands). */
export const CODEX_BUILTINS: readonly SlashCommand[] = [
  b('model', 'Choose the model and reasoning effort'),
  b('approvals', 'Choose what Codex may do without asking'),
  b('new', 'Start a new conversation'),
  b('resume', 'Resume a saved conversation'),
  b('compact', 'Summarize the conversation to free up context'),
  b('review', 'Review the current changes'),
  b('diff', 'Show the git diff, including untracked files'),
  b('init', 'Create an AGENTS.md file for the project'),
  b('mention', 'Mention a file'),
  b('status', 'Session configuration and token usage'),
  b('mcp', 'List configured MCP tools'),
  b('quit', 'Exit Codex'),
]

export function builtinsFor(providerId: string): readonly SlashCommand[] {
  if (providerId === 'claude-code') return CLAUDE_BUILTINS
  if (providerId === 'codex') return CODEX_BUILTINS
  return []
}

/** Simple YAML front matter (`---` … `---`): top-level `key: value` pairs, quotes and `>` / `|` blocks. */
export function parseFrontmatter(md: string): Record<string, string> {
  const out: Record<string, string> = {}
  const text = md.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  if (!text.startsWith('---\n')) return out
  const end = text.indexOf('\n---', 4)
  if (end < 0) return out
  const lines = text.slice(4, end).split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[i])
    if (!m) continue
    let v = m[2].trim()
    if (/^[>|][+-]?$/.test(v) || v === '') {
      const block: string[] = []
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) block.push(lines[++i].trim())
      v = block.filter(Boolean).join(' ')
    } else if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    out[m[1].toLowerCase()] = v
  }
  return out
}

/** The first non-heading paragraph line of a Markdown body (a description when none is declared). */
export function firstLine(md: string): string {
  const text = md.replace(/\r\n?/g, '\n')
  const body = text.startsWith('---\n') ? text.slice(Math.max(4, text.indexOf('\n---', 4) + 4)) : text
  for (const l of body.split('\n')) {
    const s = l.trim()
    if (s && !s.startsWith('#') && !s.startsWith('---')) return s.length > 120 ? `${s.slice(0, 117)}…` : s
  }
  return ''
}

/** A command or skill file → its menu entry. `name` is the folder (skill) or file name (command). */
export function commandFromFile(name: string, md: string, o: { source: CommandSource; skill: boolean; prefix?: string }): SlashCommand {
  const fm = parseFrontmatter(md)
  const n = (o.skill && fm.name) || name
  const desc = fm.description || firstLine(md)
  const cmd: SlashCommand = { name: (o.prefix ?? '') + n, description: desc, source: o.source }
  if (fm['argument-hint']) cmd.argHint = fm['argument-hint']
  if (o.skill) cmd.skill = true
  return cmd
}

/**
 * The `/` menu query: the text after a slash that starts the message, while the caret is still in
 * the command word. Null when the menu should not show.
 */
export function slashQuery(text: string, caret: number): string | null {
  if (!text.startsWith('/')) return null
  const word = /^\/\S*/.exec(text)![0]
  if (caret < 1 || caret > word.length) return null
  return word.slice(1, caret)
}

/** Match quality of `q` against a command name (higher is better; 0 = no match). */
function nameScore(name: string, q: string): number {
  const n = name.toLowerCase()
  if (n === q) return 100
  if (n.startsWith(q)) return 80 - Math.min(20, n.length - q.length)
  // A namespaced command or skill matches on its last part too (`deploy` → `myplugin:deploy-app`).
  const tail = n.slice(n.lastIndexOf(':') + 1)
  if (tail.startsWith(q)) return 70
  if (n.split(/[-_:]/).some((part) => part.startsWith(q))) return 60
  if (n.includes(q)) return 40
  return 0
}

/**
 * Commands matching `query`, best first. Duplicate names: the first list entry wins, so pass
 * project entries before personal ones and built-ins last-or-first as wanted.
 */
export function filterCommands(query: string, all: readonly SlashCommand[], limit = 50): SlashCommand[] {
  const q = query.trim().toLowerCase()
  const seen = new Set<string>()
  const scored: { c: SlashCommand; s: number; i: number }[] = []
  all.forEach((c, i) => {
    const key = c.name.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    if (!q) {
      scored.push({ c, s: 0, i })
      return
    }
    let s = nameScore(c.name, q)
    if (s === 0 && q.length >= 3 && c.description.toLowerCase().includes(q)) s = 10
    if (s > 0) scored.push({ c, s, i })
  })
  scored.sort((a, b2) => b2.s - a.s || a.i - b2.i)
  return scored.slice(0, limit).map((x) => x.c)
}

/** The badge a menu row shows for its source. */
export function sourceLabel(c: SlashCommand): string {
  if (c.source === 'builtin') return 'Built-in'
  const kind = c.skill ? 'skill' : 'command'
  return c.source === 'project' ? `Project ${kind}` : `Personal ${kind}`
}
