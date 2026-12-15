import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChatItem } from '../src/parse.ts'
import { groupItems, sameItems, summarizeWork, workState, type ToolItem } from '../src/rows/group.ts'
import { diffStats, highlightHunk, inputHunks, numberHunk, relPath } from '../src/rows/diffLines.ts'
import { escapeHtml, highlight, highlightLines, languageFromPath, resolveLanguage, splitHtmlLines } from '../src/rows/highlight.ts'
import { matchAnswer, parseAnswers, parseQuestions, parseTodos, planDecision, relativeTime, stripLineNumbers } from '../src/rows/toolData.ts'

let n = 0
const tool = (name: string, input: Record<string, unknown> = {}, done = true, isError = false): ToolItem => ({
  kind: 'tool',
  id: `t${n++}`,
  at: null,
  toolUseId: `tu${n}`,
  name,
  input,
  result: done ? { isError, text: '', images: [] } : null,
})
const text = (kind: 'assistant' | 'thinking' | 'user', t = 'x'): ChatItem =>
  kind === 'user' ? { kind, id: `u${n++}`, at: null, text: t, images: [] } : { kind, id: `m${n++}`, at: null, text: t }

// --- grouping ----------------------------------------------------------------------------------

test('consecutive tools become one work row; a single tool stays a row', () => {
  const items = [text('user'), tool('Read'), tool('Read'), tool('Bash'), text('assistant'), tool('Edit'), text('assistant')]
  const rows = groupItems(items)
  assert.deepEqual(rows.map((r) => r.kind), ['item', 'work', 'item', 'item', 'item'])
  const work = rows[1]
  assert.equal(work.kind === 'work' && work.tools.length, 3)
  assert.equal(work.id, `work:${items[1].id}`)
})

test('thinking between tools joins the group, trailing thinking stays outside', () => {
  const items = [tool('Read'), text('thinking'), tool('Grep'), text('thinking'), text('assistant')]
  const rows = groupItems(items)
  assert.deepEqual(rows.map((r) => r.kind), ['work', 'item', 'item'])
  assert.equal(rows[0].kind === 'work' && rows[0].items.length, 3)
  assert.equal(rows[1].kind === 'item' && rows[1].item.kind, 'thinking')
})

test('one tool with thinking after it is not a group', () => {
  const rows = groupItems([text('thinking'), tool('Read'), text('thinking')])
  assert.deepEqual(rows.map((r) => (r.kind === 'item' ? r.item.kind : 'work')), ['thinking', 'tool', 'thinking'])
})

test('card tools and subagents break groups and stand alone', () => {
  const rows = groupItems([tool('Read'), tool('TodoWrite'), tool('Read'), tool('Agent'), tool('Bash'), tool('Bash')])
  assert.deepEqual(rows.map((r) => (r.kind === 'item' ? (r.item as ToolItem).name : 'work')), ['Read', 'TodoWrite', 'Read', 'Agent', 'work'])
})

test('work summary counts distinct files and commands', () => {
  const s = summarizeWork([
    tool('Read', { file_path: 'C:/p/a.ts' }),
    tool('Read', { file_path: 'C:\\p\\a.ts' }),
    tool('Read', { file_path: 'C:/p/b.ts' }),
    tool('Edit', { file_path: 'C:/p/a.ts' }),
    tool('Bash', { command: 'ls' }),
    tool('Bash', { command: 'ls' }),
    tool('Grep', { pattern: 'x' }),
    tool('mcp__srv__do'),
    tool('Mystery'),
  ])
  assert.equal(s, 'Read 2 files · Edited 1 file · Ran 2 commands · Searched 1 time · 1 MCP call · 1 other tool')
})

test('work state: running while any result is missing, else error / done', () => {
  assert.equal(workState([tool('Read'), tool('Bash', {}, false)]).state, 'running')
  assert.deepEqual(workState([tool('Read'), tool('Bash', {}, true, true)]), { state: 'error', errors: 1 })
  assert.equal(workState([tool('Read'), tool('Read')]).state, 'done')
})

test('sameItems compares by reference', () => {
  const a = tool('Read')
  assert.equal(sameItems([a], [a]), true)
  assert.equal(sameItems([a], [{ ...a }]), false)
  assert.equal(sameItems([a], [a, a]), false)
})

// --- diffs -------------------------------------------------------------------------------------

test('hunks get old/new line numbers', () => {
  const lines = numberHunk({ oldStart: 10, newStart: 12, lines: [' a', '-b', '+c', '+d', ' e', '\\ No newline at end of file'] })
  assert.deepEqual(
    lines.map((l) => [l.kind, l.old, l.new, l.text]),
    [
      ['ctx', 10, 12, 'a'],
      ['del', 11, null, 'b'],
      ['add', null, 13, 'c'],
      ['add', null, 14, 'd'],
      ['ctx', 12, 15, 'e'],
      ['meta', null, null, '\\ No newline at end of file'],
    ],
  )
  assert.deepEqual(numberHunk({ oldStart: 0, newStart: 0, lines: ['-x', '+y'] }).map((l) => [l.old, l.new]), [
    [null, null],
    [null, null],
  ])
})

test('Edit, MultiEdit and Write inputs as hunks', () => {
  assert.deepEqual(inputHunks('Edit', { old_string: 'a\nb', new_string: 'c' }), [{ oldStart: 0, newStart: 0, lines: ['-a', '-b', '+c'] }])
  const multi = inputHunks('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }, { bad: 1 }, { old_string: 'c', new_string: 'd' }] })
  assert.equal(multi?.length, 2)
  assert.deepEqual(multi?.[1].lines, ['-c', '+d'])
  assert.deepEqual(inputHunks('Write', { content: 'x\ny' }), [{ oldStart: 0, newStart: 1, lines: ['+x', '+y'] }])
  assert.equal(inputHunks('Read', {}), null)
  assert.deepEqual(diffStats([{ oldStart: 1, newStart: 1, lines: [' a', '-b', '+c', '+d'] }]), { added: 2, removed: 1, lines: 4 })
})

test('diff lines are highlighted per side and stay escaped', () => {
  const lines = numberHunk({ oldStart: 1, newStart: 1, lines: [' const a = 1', '-let b = "<x>"', '+const b = 2'] })
  const html = highlightHunk(lines, (code) => highlightLines(code, 'ts'))
  assert.equal(html.length, 3)
  assert.match(html[0], /hljs-keyword">const/)
  assert.match(html[1], /hljs-keyword">let/)
  assert.match(html[1], /&lt;x&gt;/)
  assert.match(html[2], /hljs-number">2/)
})

test('relPath strips the cwd (case-insensitive, any separator)', () => {
  assert.equal(relPath('C:\\Proj\\src\\a.ts', 'c:/proj'), 'src/a.ts')
  assert.equal(relPath('/other/a.ts', '/proj'), '/other/a.ts')
})

// --- highlighting ------------------------------------------------------------------------------

test('languages resolve from fences and file paths', () => {
  assert.equal(resolveLanguage('TSX'), 'typescript')
  assert.equal(resolveLanguage('sh'), 'bash')
  assert.equal(resolveLanguage('klingon'), null)
  assert.equal(languageFromPath('C:\\p\\src\\App.tsx'), 'typescript')
  assert.equal(languageFromPath('/p/Dockerfile'), 'dockerfile')
  assert.equal(languageFromPath('/p/Cargo.toml'), 'ini')
  assert.equal(languageFromPath('/p/README'), null)
})

test('highlight returns escaped hljs HTML, or null for unknown languages', () => {
  assert.match(highlight('fn main() {}', 'rust') ?? '', /hljs-keyword">fn/)
  assert.match(highlight('echo "<a>"', 'bash') ?? '', /&lt;a&gt;/)
  assert.equal(highlight('x', 'nope'), null)
  assert.equal(escapeHtml('<a&b>'), '&lt;a&amp;b&gt;')
})

test('splitHtmlLines closes and reopens spans across line breaks', () => {
  assert.deepEqual(splitHtmlLines('<span class="c">/* a\nb */</span> x\ny'), ['<span class="c">/* a</span>', '<span class="c">b */</span> x', 'y'])
  const lines = highlightLines('/* one\ntwo */\nlet x = 1', 'javascript')
  assert.equal(lines.length, 3)
  assert.match(lines[1], /^<span class="hljs-comment">two \*\/<\/span>$/)
  assert.deepEqual(highlightLines('a<b\nc', null), ['a&lt;b', 'c'])
})

// --- tool data ---------------------------------------------------------------------------------

test('todos', () => {
  assert.deepEqual(
    parseTodos({ todos: [{ content: 'A', activeForm: 'Doing A', status: 'in_progress' }, { content: 'B', status: 'weird' }, 'junk'] }),
    [
      { content: 'A', activeForm: 'Doing A', status: 'in_progress' },
      { content: 'B', activeForm: '', status: 'pending' },
    ],
  )
  assert.deepEqual(parseTodos({}), [])
})

test('questions and answers (labels, multi-select, free text with quotes and commas)', () => {
  const qs = parseQuestions({
    questions: [
      { question: 'Pick a color?', header: 'Color', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }] },
      { question: 'Which "features"?', header: 'F', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] },
      { question: 'Anything else?', options: [{ label: 'No' }] },
    ],
  })
  assert.equal(qs.length, 3)
  assert.equal(qs[1].multiSelect, true)
  const result =
    'User has answered your questions: "Pick a color?"="Blue", "Which "features"?"="A, C", "Anything else?"="Yes, make it "fast", please". You can now continue with the user\'s answers in mind.'
  const a = parseAnswers(result, qs)
  assert.equal(a.get('Pick a color?'), 'Blue')
  assert.equal(a.get('Which "features"?'), 'A, C')
  assert.equal(a.get('Anything else?'), 'Yes, make it "fast", please')
  assert.deepEqual([...matchAnswer('Blue', qs[0].options).picked], ['Blue'])
  const multi = matchAnswer('A, C', qs[1].options)
  assert.deepEqual([...multi.picked], ['A', 'C'])
  assert.equal(multi.other, null)
  assert.deepEqual(matchAnswer('Yes, make it "fast", please', qs[2].options), { picked: new Set(), other: 'Yes, make it "fast", please' })
})

test('plan decision', () => {
  assert.equal(planDecision(null), 'pending')
  assert.equal(planDecision({ isError: false, text: 'User has approved your plan. You can now start coding.' }), 'approved')
  assert.equal(planDecision({ isError: true, text: "The user doesn't want to proceed with this tool use." }), 'rejected')
})

test('Read output: line numbers stripped, start line kept', () => {
  assert.deepEqual(stripLineNumbers('    5\tconst a = 1\n    6\t\n    7\tx\n'), { code: 'const a = 1\n\nx', start: 5 })
  assert.deepEqual(stripLineNumbers('  1→a\n  2→b\n\n<system-reminder>x</system-reminder>'), { code: 'a\nb', start: 1 })
  assert.equal(stripLineNumbers('File does not exist.'), null)
})

test('relative time', () => {
  const now = Date.parse('2026-12-14T12:00:00Z')
  assert.equal(relativeTime(null, now), null)
  assert.equal(relativeTime('nope', now), null)
  assert.equal(relativeTime('2026-12-14T11:59:50Z', now), 'just now')
  assert.equal(relativeTime('2026-12-14T11:55:00Z', now), '5 min ago')
  assert.equal(relativeTime('2026-12-14T09:00:00Z', now), '3 h ago')
  assert.equal(relativeTime('2026-12-13T10:00:00Z', now), 'yesterday')
  assert.equal(relativeTime('2026-12-10T12:00:00Z', now), '4 days ago')
})
