/**
 * Detect a Claude Code approval prompt on the terminal screen (the transcript does not record
 * that the agent is waiting for one). Input: the screen lines from `renderScreen`. Pure.
 *
 * What Claude Code draws (2.x; older versions frame it in a `╭─│╰` box, which is stripped):
 *
 *     Bash command
 *
 *       npm test
 *       Run the tests
 *
 *     Do you want to proceed?
 *     ❯ 1. Yes
 *       2. Yes, and don't ask again for npm test commands in C:\proj
 *       3. No, and tell Claude what to do differently (esc)
 *
 * Other questions: "Do you want to make this edit to a.ts?", "Do you want to create b.ts?",
 * "Do you want to allow Claude to fetch this content?" … Conservative on purpose — all of:
 *
 * - a question line ending in `?` that starts with "Do you want" / "Would you like" / "Allow",
 * - directly followed (blank lines allowed) by options numbered 1, 2, … (at least two; wrapped
 *   option text continues on indented lines), the first starting with "Yes",
 * - and nothing after the options but a few short lines (hints like "Esc to cancel") — no input
 *   prompt, no further question or list. A question with options that Claude merely *wrote* in
 *   its reply is followed by the input box, so it does not match; the caller additionally only
 *   shows a prompt while the transcript has a tool call waiting for its result.
 *
 * Selecting: Claude Code's select list picks an option when its digit is pressed, so each option's
 * `key` is that digit (Esc = the "No" option).
 *
 * A second shape (`form: 'dialog'`): a confirmation whose heading is the question, e.g. after
 * `/model sonnet` with a cached conversation (Claude Code 2.1.321):
 *
 *     ──────────────────────────────────────
 *     Switch model?
 *     Your next response will be slower and use more tokens
 *
 *     This conversation is cached for the current model. Switching to Sonnet
 *     5.5 means the full history gets re-read.
 *
 *     ❯ 1. Yes, switch to Sonnet 5.5
 *       2. No, go back
 *
 * Just as strict: a rule, the heading ending in `?` right below it, a few body lines, options from
 * "Yes", nothing after them but hints. `title` is the heading, `detail` the body as paragraphs,
 * `question` empty.
 */

export interface PromptOption {
  /** Key to send to the terminal to choose this option. */
  key: string
  label: string
  /** The option the cursor (❯) is on. */
  selected: boolean
}

export interface PermissionPrompt {
  /** The dialog's heading ("Bash command", "Edit file"), if any. */
  title: string
  /** Lines between the heading and the question (the command, a description, a diff…). */
  detail: string[]
  question: string
  options: PromptOption[]
  /** Identifies this prompt (question + options): changes when a different prompt appears. */
  signature: string
  /** Short lines below the options (key hints such as "Esc to cancel · Tab to amend"). */
  hints: string[]
  /** Index of the option the cursor (❯) is on; 0 when no marker was seen. */
  selectedIndex: number
  /** `permission`: "Do you want …?" above the options; `dialog`: the heading is the question. */
  form: 'permission' | 'dialog'
}

/** Box drawing / frame characters around Claude Code's dialogs. */
const FRAME = /^[\s│┃|╭╮╰╯─━┌┐└┘├┤┬┴┼═║╔╗╚╝▌▐]+|[\s│┃|╭╮╰╯─━┌┐└┘├┤┬┴┼═║╔╗╚╝▌▐]+$/g
const clean = (l: string) => l.replace(FRAME, '')
/** A horizontal rule or box edge (a line made only of frame characters, and long). */
const isRule = (l: string) => /^[\s─━═╭╮╰╯┌┐└┘|│-]{8,}$/.test(l) && /[─━═-]{6,}/.test(l)

const QUESTION = /^(?:do you want|would you like|allow)\b.*\?$/i
const OPTION = /^(?:[❯›>▶►*]\s*)?(\d{1,2})[.)]\s+(\S.*)$/
const SELECTED = /^[❯›>▶►*]/

/** How many lines above the bottom of the screen the prompt may start. */
const SEARCH_LINES = 60
/** Non-blank lines allowed below the options (key hints). */
const MAX_TRAILING = 3

export function detectPermissionPrompt(screen: string[]): PermissionPrompt | null {
  return detectQuestionPrompt(screen) ?? detectTitledDialog(screen)
}

/** A titled confirmation dialog (`form: 'dialog'`, see the header). */
function detectTitledDialog(screen: string[]): PermissionPrompt | null {
  const lines = screen.slice(-SEARCH_LINES)
  // The last rule with a question heading right below it.
  for (let r = lines.length - 1; r >= 0; r--) {
    if (!isRule(lines[r])) continue
    let h = r + 1
    while (h < lines.length && clean(lines[h]) === '') h++
    const heading = h < lines.length ? clean(lines[h]) : ''
    if (!/\?$/.test(heading) || heading.length > 80 || OPTION.test(heading)) continue
    const parsed = optionsBelow(lines, h + 1)
    if (!parsed) return null
    const { options, end } = parsed
    const trailing = lines.slice(end).map(clean).filter((l) => l !== '' && !isRule(l))
    if (trailing.length > MAX_TRAILING) return null
    if (trailing.some((l) => OPTION.test(l) || /\?$/.test(l) || /^>\s?/.test(l) || /for shortcuts/i.test(l))) return null
    // Body: the lines between heading and options as paragraphs (terminal wraps joined).
    const body: string[] = []
    let para = ''
    for (let i = h + 1; i < lines.length; i++) {
      const l = clean(lines[i])
      if (/^(?:[❯›>▶►*]\s*)?1[.)]\s/.test(l)) break
      if (l === '') {
        if (para) body.push(para)
        para = ''
      } else para = para ? `${para} ${l}` : l
    }
    if (para) body.push(para)
    const sel = options.findIndex((o) => o.selected)
    return {
      title: heading,
      detail: body,
      question: '',
      options,
      signature: `${heading}\n${options.map((o) => `${o.key}. ${o.label}`).join('\n')}`,
      hints: trailing,
      selectedIndex: sel >= 0 ? sel : 0,
      form: 'dialog',
    }
  }
  return null
}

function detectQuestionPrompt(screen: string[]): PermissionPrompt | null {
  const lines = screen.slice(-SEARCH_LINES)
  // Find the last question line; everything below it must be the options + hints.
  for (let q = lines.length - 1; q >= 0; q--) {
    const question = clean(lines[q])
    if (!QUESTION.test(question)) continue
    const parsed = optionsBelow(lines, q + 1)
    if (!parsed) return null // the newest question is not a live prompt: do not look further up
    const { options, end, between } = parsed
    const trailing = lines.slice(end).map(clean).filter((l) => l !== '' && !isRule(l))
    if (trailing.length > MAX_TRAILING) return null
    if (trailing.some((l) => OPTION.test(l) || /\?$/.test(l) || /^>\s?/.test(l) || /for shortcuts/i.test(l))) return null
    const head = header(lines, q)
    const title = head.title
    // Content between question and options (Codex: the command) belongs to the detail.
    const detail = between.length ? [...head.detail, ...between] : head.detail
    const sel = options.findIndex((o) => o.selected)
    return {
      title,
      detail,
      question,
      options,
      signature: `${question}\n${options.map((o) => `${o.key}. ${o.label}`).join('\n')}`,
      hints: trailing,
      selectedIndex: sel >= 0 ? sel : 0,
      form: 'permission',
    }
  }
  return null
}

/** Lines allowed between the question and the options (Codex puts the command there). */
const MAX_BETWEEN = 8

function optionsBelow(lines: string[], from: number): { options: PromptOption[]; end: number; between: string[] } | null {
  let i = from
  const between: string[] = []
  // Skip blank lines and (a few) content lines up to the first option "1.".
  while (i < lines.length) {
    const l = clean(lines[i])
    if (l !== '' && /^(?:[❯›>▶►*]\s*)?1[.)]\s/.test(l)) break
    if (l !== '') {
      if (OPTION.test(l) || QUESTION.test(l) || between.length >= MAX_BETWEEN) return null
      between.push(l)
    }
    i++
  }
  const options: PromptOption[] = []
  let labelCol = 0
  for (; i < lines.length; i++) {
    const raw = lines[i]
    const l = clean(raw)
    if (l === '' || isRule(l)) break
    const m = OPTION.exec(l)
    if (m) {
      const n = Number(m[1])
      if (n !== options.length + 1) return null
      options.push({ key: String(n), label: m[2].trim(), selected: SELECTED.test(l) })
      labelCol = raw.indexOf(m[2])
      continue
    }
    // Wrapped option text: indented to (about) where the option's label starts.
    const indent = raw.replace(/^[│┃|]/, ' ').search(/\S/)
    if (options.length && indent >= labelCol - 1 && indent > 2) {
      const last = options[options.length - 1]
      last.label = `${last.label} ${l}`
      continue
    }
    break
  }
  if (options.length < 2 || !/^yes\b/i.test(options[0].label)) return null
  return { options, end: i, between }
}

/** The heading and detail lines above the question, up to a rule / box edge or 12 lines. */
function header(lines: string[], q: number): { title: string; detail: string[] } {
  const block: string[] = []
  for (let i = q - 1; i >= 0 && block.length < 12; i--) {
    if (isRule(lines[i])) break
    block.unshift(clean(lines[i]))
  }
  while (block.length && block[0] === '') block.shift()
  while (block.length && block[block.length - 1] === '') block.pop()
  if (block.length === 0) return { title: '', detail: [] }
  const [title, ...detail] = block
  while (detail.length && detail[0] === '') detail.shift()
  return { title, detail }
}
