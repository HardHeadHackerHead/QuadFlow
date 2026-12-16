// TerminalWatch.send({ clearDraft }) against an emulated Claude Code input box: the text the user
// left in the CLI's box is cleared before the chat's message is typed, instead of being sent with it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TerminalWatch } from '../src/interaction/terminal.ts'
import { encodeMessage } from '../src/interaction/input.ts'

const RULE = '─'.repeat(40)
const CTRL_E = '\x05'
const CTRL_U = '\x15'

/** A terminal running a tiny Claude Code-like prompt: draws the box, edits it like the CLI. */
function fakeBox(opts: { draft: string; placeholder?: string }) {
  let draft = opts.draft
  const submitted: string[] = []
  let onData: ((s: string) => void) | null = null
  const draw = () => {
    const lines = draft === '' && opts.placeholder ? [opts.placeholder] : draft.split('\n')
    onData?.(`\x1b[2J\x1b[H● Done.\r\n\r\n${RULE}\r\n❯ ${lines.join('\r\n  ')}\r\n${RULE}\r\n  ? for shortcuts`)
  }
  const ctx = {
    terminals: {
      onData: (_id: string, cb: (s: string) => void) => {
        onData = cb
        return () => {}
      },
      onExit: () => () => {},
      readBuffer: async () => '',
      write: async (_id: string, data: string) => {
        if (data === CTRL_E) {
          /* cursor to line end: it is there already */
        } else if (data === CTRL_U) {
          const i = draft.lastIndexOf('\n')
          const lineStart = i + 1
          if (draft.length > lineStart) draft = draft.slice(0, lineStart)
          else if (i >= 0) draft = draft.slice(0, i) // at a line start: join with the line above
        } else if (data === '\r') {
          submitted.push(draft)
          draft = ''
        } else draft += data
        setTimeout(draw, 5)
      },
    },
  }
  return { ctx, submitted, draw, get draft() { return draft } }
}

async function ready(box: ReturnType<typeof fakeBox>) {
  const w = new TerminalWatch(box.ctx as never, 't1')
  await new Promise((r) => setTimeout(r, 20))
  box.draw()
  await new Promise((r) => setTimeout(r, 30))
  return w
}

test('text left in the CLI box is cleared, then the message goes alone', async () => {
  const box = fakeBox({ draft: 'hello' })
  const w = await ready(box)
  const r = await w.send(encodeMessage('/model sonnet'), { clearDraft: true })
  assert.equal(r.clearedDraft, 'hello')
  assert.deepEqual(box.submitted, ['/model sonnet'])
  w.stop()
})

test('a two-line draft is cleared too', async () => {
  const box = fakeBox({ draft: 'first line\nsecond line' })
  const w = await ready(box)
  const r = await w.send(encodeMessage('hi'), { clearDraft: true })
  assert.equal(r.clearedDraft, 'first line\nsecond line')
  assert.deepEqual(box.submitted, ['hi'])
  w.stop()
})

test('an empty box with a placeholder: nothing reported, the message goes', async () => {
  const box = fakeBox({ draft: '', placeholder: 'Try "fix the tests"' })
  const w = await ready(box)
  const r = await w.send(encodeMessage('hi'), { clearDraft: true })
  assert.equal(r.clearedDraft, null)
  assert.deepEqual(box.submitted, ['hi'])
  w.stop()
})

test('without clearDraft the old behaviour: the message is appended to the draft', async () => {
  const box = fakeBox({ draft: 'hello' })
  const w = await ready(box)
  await w.send(encodeMessage('/model sonnet'))
  assert.deepEqual(box.submitted, ['hello/model sonnet'])
  w.stop()
})
