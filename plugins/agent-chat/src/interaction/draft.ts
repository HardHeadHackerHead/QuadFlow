/**
 * What is typed in the CLI's own input box (Claude Code), read from the screen. The chat types
 * into the same box, so text the user left there would be sent together with the chat's message
 * ("hello/model sonnet"). Pure.
 *
 * Claude Code draws the box between two rules, the first line after the prompt character:
 *
 *     ────────────────────────────────
 *     ❯ text the user typed
 *       its second line
 *     ────────────────────────────────
 *       ? for shortcuts
 */

const isRule = (l: string) => /^\s*[─━═-]{8,}\s*$/.test(l)
const PROMPT = /^\s*[>❯›]\s?(.*)$/

/** How many lines above the bottom the box may end (footer and hints below it). */
const SEARCH = 14

/**
 * The input box's text: `''` when it is empty, `null` when no input box is on screen (a dialog is
 * open, the agent is not Claude Code, the screen is unknown).
 */
export function inputDraft(screen: readonly string[]): string | null {
  const lines = screen.slice(-SEARCH)
  for (let end = lines.length - 1; end > 0; end--) {
    if (!isRule(lines[end])) continue
    // The rule above it opens the box.
    let start = end - 1
    while (start >= 0 && !isRule(lines[start])) start--
    if (start < 0) return null
    const body = lines.slice(start + 1, end)
    const first = body.findIndex((l) => l.trim() !== '')
    if (first < 0) return null
    const m = PROMPT.exec(body[first])
    if (!m) {
      // Not the input box (e.g. a dialog's frame): try the box above.
      end = start + 1
      continue
    }
    const text = [m[1], ...body.slice(first + 1).map((l) => l.replace(/^ {1,2}/, ''))].join('\n').replace(/\s+$/, '')
    return text.trim() === '' ? '' : text
  }
  return null
}
