/**
 * Claude Code's permission mode for the mode pill: names, where the current one is read from, and
 * the Shift+Tab cycle. Pure (unit-tested).
 *
 * The transcript records the mode (`permission-mode` records, `permissionMode` on prompts) only
 * when Claude Code flushes session metadata — around a prompt, not when Shift+Tab is pressed. The
 * terminal's footer shows it at once ("⏵⏵ accept edits on (shift+tab to cycle)", "⏸ plan mode
 * on"; nothing for the default mode), so a change is confirmed from the screen and the transcript
 * is the fallback.
 */

export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'bypassPermissions'

export const MODES: readonly { id: PermissionMode; label: string; hint: string }[] = [
  { id: 'default', label: 'Manual', hint: 'Ask before edits and commands' },
  { id: 'acceptEdits', label: 'Accept edits', hint: 'Edit files without asking' },
  { id: 'plan', label: 'Plan', hint: 'Read and plan, no changes' },
  { id: 'auto', label: 'Auto', hint: 'Decide what needs asking (where available)' },
  { id: 'bypassPermissions', label: 'Bypass', hint: 'Never ask (where enabled)' },
]

export function modeLabel(m: string | null | undefined): string {
  return MODES.find((x) => x.id === m)?.label ?? 'Manual'
}

/** A transcript `permissionMode` value → a known mode (unknown values: null). */
export function normalizeMode(v: string | null | undefined): PermissionMode | null {
  if (!v) return null
  const k = v.trim()
  const hit = MODES.find((m) => m.id.toLowerCase() === k.toLowerCase())
  return hit ? hit.id : null
}

/**
 * The mode the footer of Claude Code's screen shows, from the last lines of the rendered screen.
 * `default` when the prompt footer is there without a mode line; null when it cannot tell (no
 * footer on screen — a dialog is open, or the screen is unknown).
 */
export function modeFromScreen(lines: readonly string[]): PermissionMode | null {
  const tail = lines.slice(-8).join('\n').toLowerCase()
  if (/accept edits on|auto-accept edits on/.test(tail)) return 'acceptEdits'
  if (/plan mode on/.test(tail)) return 'plan'
  if (/bypass permissions on/.test(tail)) return 'bypassPermissions'
  if (/auto mode on/.test(tail)) return 'auto'
  // The default mode shows no mode line, only the hints.
  if (/\?\s*for shortcuts/.test(tail) && !/ mode on|permissions on|edits on/.test(tail)) return 'default'
  return null
}
