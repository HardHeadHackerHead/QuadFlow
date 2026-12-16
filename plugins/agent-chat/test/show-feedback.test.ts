import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  copyNames,
  feedbackRelPath,
  formatFeedbackList,
  indexRelPath,
  makeFeedback,
  parseFeedback,
  parseFeedbackArgs,
  projectKey,
  selectFeedback,
  type FeedbackEntry,
} from '../src/show/feedback.ts'

const ID = '20261216-133719-qbv6-how-should-choices-look'
const base = {
  id: ID,
  title: 'How should choices look?',
  rating: 'down' as const,
  projectRoot: 'C:\\Users\\me\\proj',
  render: { scope: 'projectPluginLocal', rel: `renders/${ID}.html` },
  file: `C:\\Users\\me\\proj\\.quadflow\\local\\plugins\\agent-chat\\renders\\${ID}.html`,
  agent: { providerId: 'claude-code', sessionId: 'abc' },
  answer: 'submitted',
}

test('feedback entry: made, changed, read back', () => {
  const a = makeFeedback(null, { ...base, note: '  options looked the same \r\n' }, new Date('2026-12-16T10:00:00Z'))
  assert.equal(a.note, 'options looked the same')
  assert.equal(a.at, '2026-12-16T10:00:00.000Z')
  const b = makeFeedback(a, { ...base, rating: 'up' }, new Date('2026-12-16T11:00:00Z'))
  assert.deepEqual([b.at, b.updatedAt, b.rating, b.note], ['2026-12-16T10:00:00.000Z', '2026-12-16T11:00:00.000Z', 'up', 'options looked the same'], 'the first time and the note stay')
  assert.equal(makeFeedback(a, { ...base, note: 'x'.repeat(5000) }).note.length, 2000)
  assert.deepEqual(parseFeedback(JSON.stringify(b)), b)
  assert.equal(parseFeedback('{"id":"nope","rating":"up"}'), null)
  assert.equal(parseFeedback(JSON.stringify({ ...b, rating: 'meh' })), null)
  assert.equal(parseFeedback('not json'), null)
})

test('feedback paths: next to the render, and one index file per page and project', () => {
  assert.equal(feedbackRelPath('renders', ID), `renders/${ID}.feedback.json`)
  assert.equal(projectKey('C:\\Users\\me\\proj\\'), projectKey('c:/users/me/proj'), 'Windows paths: case and slashes do not matter')
  assert.notEqual(projectKey('/home/a'), projectKey('/home/A'), 'elsewhere case does')
  assert.match(indexRelPath('C:\\p', ID), new RegExp(`^feedback/[0-9a-f]{8}-${ID}\\.json$`))
  assert.equal(indexRelPath(null, ID), `feedback/none-${ID}.json`)
})

test('`show feedback` arguments', () => {
  assert.deepEqual(parseFeedbackArgs([]), { kind: 'list', args: { all: false, rating: null, limit: 50 } })
  assert.deepEqual(parseFeedbackArgs(['--all', '--bad', '--limit', '5']), { kind: 'list', args: { all: true, rating: 'down', limit: 5 } })
  assert.deepEqual(parseFeedbackArgs(['--good', '--limit=3']), { kind: 'list', args: { all: false, rating: 'up', limit: 3 } })
  assert.deepEqual(parseFeedbackArgs(['copy', ID, 'test/pages']), { kind: 'copy', id: ID, dir: 'test/pages' })
  assert.equal(parseFeedbackArgs(['copy', ID]).kind, 'error')
  assert.equal(parseFeedbackArgs(['copy', 'x', 'dir']).kind, 'error')
  assert.equal(parseFeedbackArgs(['--limit', '0']).kind, 'error')
  assert.equal(parseFeedbackArgs(['--wat']).kind, 'error')
  assert.deepEqual(parseFeedbackArgs(['-h']), { kind: 'help' })
})

test('listing: this project or all, by rating, newest first', () => {
  const e = (n: number, o: Partial<FeedbackEntry>): FeedbackEntry => ({ ...makeFeedback(null, base, new Date(Date.UTC(2026, 11, 16, n))), ...o })
  const list = [e(1, { rating: 'up' }), e(3, {}), e(2, { projectRoot: '/other' }), e(4, { projectRoot: 'c:/users/me/proj/' })]
  const here = selectFeedback(list, { all: false, rating: null, limit: 50 }, 'C:\\Users\\me\\proj')
  assert.deepEqual(here.map((x) => x.updatedAt.slice(11, 13)), ['04', '03', '01'])
  assert.equal(selectFeedback(list, { all: true, rating: null, limit: 50 }, null).length, 4)
  assert.deepEqual(selectFeedback(list, { all: true, rating: 'up', limit: 50 }, null).map((x) => x.rating), ['up'])
  assert.equal(selectFeedback(list, { all: true, rating: null, limit: 2 }, null).length, 2)
  assert.equal(selectFeedback(list, { all: false, rating: null, limit: 50 }, null).length, 0, 'no project: only --all lists')
  const text = formatFeedbackList([{ ...e(3, {}), note: 'line one\nline two' }], { all: true, total: 4, utc: true })
  assert.match(text, /^1 of 4 page with feedback, newest first:/)
  assert.match(text, /👎 bad {3}2026-12-16 03:00 {2}How should choices look\?/)
  assert.match(text, /note: line one\n {8}line two/)
  assert.match(text, /in: {3}C:\\Users\\me\\proj/)
  assert.match(text, /by: {3}claude-code \(session abc\)/)
  assert.match(formatFeedbackList([], { all: false, total: 0 }), /--all/)
})

test('copy: names that do not overwrite', () => {
  const e = makeFeedback(null, base)
  assert.deepEqual(copyNames(e, new Set()), { html: 'bad-how-should-choices-look.html', json: 'bad-how-should-choices-look.feedback.json' })
  assert.deepEqual(copyNames(e, new Set(['bad-how-should-choices-look.html'])).html, 'bad-how-should-choices-look-2.html')
})

test('the agent is never told: feedback stays out of the chat and the agent context', () => {
  const card = readFileSync(new URL('../src/show/HtmlCard.tsx', import.meta.url), 'utf8')
  const store = readFileSync(new URL('../src/show/feedbackStore.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(store, /composerBus|terminals\.write|sidecar/, 'the store only writes files')
  // The rating handlers only save; the composer is touched by "Tell the agent" alone.
  const rate = card.slice(card.indexOf('const rate = '), card.indexOf('const feedbackButtons'))
  assert.doesNotMatch(rate, /composerBus|insert\(/)
  const docs = readFileSync(new URL('../docs/show.md', import.meta.url), 'utf8') + readFileSync(new URL('../docs/show-kit.md', import.meta.url), 'utf8')
  assert.doesNotMatch(docs, /show feedback/, 'agents are not told to read feedback')
})
