/**
 * What the composer writes to the terminal. Pure (unit-tested). Other keys: `composer/keys.ts`.
 *
 * Claude Code's prompt is a TUI text box reading raw terminal input, so a message is sent the way
 * a terminal delivers typing / pasting, followed by Enter:
 *
 * - **Multi-line text → bracketed paste** (`ESC[200~` … `ESC[201~`). Claude Code turns bracketed
 *   paste mode on (`ESC[?2004h`) and inserts a paste as text — newlines included — instead of
 *   treating each `\r` as Enter. Sent raw, every line would be submitted as its own message.
 *   Newlines inside the paste are sent as `\r` (what terminals send for a pasted newline) and the
 *   paste end marker is stripped from the text so it cannot end the paste early.
 * - **Single-line text → as typed.** Also keeps slash commands (`/model opus`) and the `!` shell
 *   prefix behaving exactly as if typed in the terminal.
 * - **Single-line text with `@path` mentions → bracketed paste** (`{ paste: true }`): typed, an
 *   `@` opens the CLI's file autocomplete, and the Enter that should submit could accept a
 *   suggestion instead. Pasted, the text is inserted as is; the CLI resolves `@path` on submit.
 * - **Then Enter (`\r`) in a second write, a moment later** ({@link SUBMIT_DELAY_MS}): Claude Code
 *   handles a large paste asynchronously (it may collapse it to "[Pasted text #1 +12 lines]");
 *   an Enter that arrives in the same chunk can be taken as part of the input instead of
 *   submitting it.
 */

export const PASTE_START = '\x1b[200~'
export const PASTE_END = '\x1b[201~'
export const ENTER = '\r'
export const ESC = '\x1b'
/** Pause between the text and the Enter that submits it. */
export const SUBMIT_DELAY_MS = 80

/** The writes that type `text` into the agent's prompt and submit it (in order, with a pause before the last). */
export function encodeMessage(text: string, o: { paste?: boolean } = {}): string[] {
  const t = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '')
  if (t === '') return []
  if (!t.includes('\n') && !o.paste) return [stripControls(t), ENTER]
  const body = t
    .split(PASTE_END)
    .join('')
    .split(PASTE_START)
    .join('')
    .split('\n')
    .map(stripControls)
    .join('\r')
  return [PASTE_START + body + PASTE_END, ENTER]
}

/** Control characters (other than tab) would act as key presses in the TUI. */
function stripControls(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
}

/**
 * The writes for a message with attached images, the way dragging image files into the terminal
 * does it: each image path as its own bracketed paste first — Claude Code turns a pasted image
 * path into an attachment (`[Image #1]`) stored in the session, so the image is in the prompt and
 * the transcript, not just its path — then the text, then Enter. Should a path not be converted,
 * it stays in the prompt as text and the agent can still read the file.
 */
export function encodeMessageWithImages(text: string, paths: readonly string[], o: { paste?: boolean } = {}): string[] {
  if (paths.length === 0) return encodeMessage(text, o)
  const pastes = paths.map((p) => PASTE_START + stripControls(p) + PASTE_END)
  // `encodeMessage` gives [text, ENTER] or []: keep the text (typed, or a paste when multi-line,
  // preceded by a space after the attachment), and send the single Enter last.
  const [body] = encodeMessage(text.replace(/^\s+/, ''), o)
  const textChunks = body === undefined ? [] : body.startsWith(PASTE_START) ? [' ', body] : [' ' + body]
  return [...pastes, ...textChunks, ENTER]
}

/** Append attached image paths to the prompt (Claude Code reads image files referenced by path). */
export function withImagePaths(text: string, paths: readonly string[]): string {
  if (paths.length === 0) return text
  const t = text.replace(/\s+$/, '')
  const list = paths.join('\n')
  return t ? `${t}\n\n${list}` : list
}

/**
 * The writes for "send now" (Claude Code's `chat:sendNow`): the text typed without its Enter, then
 * `Ctrl+X Ctrl+S`, which sends the queued messages and the draft right away.
 */
export function encodeSendNow(chunks: readonly string[], sendNow: readonly string[]): string[] {
  const body = chunks.length && chunks[chunks.length - 1] === ENTER ? chunks.slice(0, -1) : chunks.slice()
  return [...body, ...sendNow]
}

/** Does the message mention a path with `@` (outside a leading slash command's name)? */
export function hasMention(text: string): boolean {
  return /(^|\s)@[^\s]/.test(text)
}
