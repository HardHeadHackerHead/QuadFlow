/**
 * Key sequences the composer sends to the agent's terminal besides text. Pure (unit-tested).
 *
 * The terminal is a PTY (ConPTY on Windows): what we write is what a terminal emulator would send
 * for the key, so the sequences are the xterm ones.
 *
 * Claude Code (https://code.claude.com/docs/en/interactive-mode):
 * - `Esc` interrupts the turn (queued messages are then sent). Two in a row open the rewind menu
 *   on an empty prompt, so Stop is rate-limited by the caller.
 * - `Up` from the first line of the input takes back the queued messages into the input box
 *   (recorded as a `queue-operation` / `popAll` line in the transcript).
 * - `Ctrl+Enter` or `Ctrl+X Ctrl+S` sends the queued messages (and the draft) now. `Ctrl+Enter`
 *   only exists in terminals that report extended keys (it arrives as plain Enter otherwise), so
 *   the chord is used: it "works in any terminal".
 * - `Shift+Tab` (`CSI Z`) cycles the permission mode; `Alt+M` (`ESC m`) does on Windows when the
 *   runtime does not enable VT input mode — tried when Shift+Tab changes nothing.
 * - `Ctrl+U` deletes from the cursor to the line start; repeated, it clears across lines. Used to
 *   clear the input box after taking the queue back. Not `Ctrl+C` (interrupts a running turn) and
 *   not `Esc Esc` (the first Esc interrupts a running turn; on an empty prompt it opens rewind).
 */

export const ESC = '\x1b'
export const UP = '\x1b[A'
export const DOWN = '\x1b[B'
export const SHIFT_TAB = '\x1b[Z'
export const ALT_M = '\x1bm'
export const CTRL_E = '\x05'
export const CTRL_U = '\x15'
export const CTRL_X = '\x18'
export const CTRL_S = '\x13'
/** `chat:sendNow` as a chord: one write per key. */
export const SEND_NOW: readonly string[] = [CTRL_X, CTRL_S]

/**
 * The keys that clear Claude Code's input box holding `text` with the cursor at its end: go to the
 * end of the line, then one `Ctrl+U` per line plus one per line break (a `Ctrl+U` at a line start
 * joins it with the line above), and one spare. Extra `Ctrl+U`s on an empty prompt do nothing.
 * One key per write (a TUI may read several control characters in one chunk as one key).
 */
export function clearInputKeys(text: string): string[] {
  const lines = Math.max(1, text.replace(/\r\n?/g, '\n').split('\n').length)
  return [CTRL_E, ...Array.from({ length: lines * 2 }, () => CTRL_U)]
}
