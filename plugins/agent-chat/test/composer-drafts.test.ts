import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_DRAFTS, isEmptyDraft, MAX_DRAFT_CHARS, parseDrafts, rememberDraft, storable, type Draft } from '../src/composer/drafts.ts'
import { parsePrefs, parseStore, rememberPrefs, EMPTY_STORE } from '../src/show/pip/model.ts'

const d = (text: string, o: Partial<Draft> = {}): Draft => ({ text, caret: text.length, files: [], images: [], at: 1, ...o })

test('isEmptyDraft: whitespace only, no chips, no images', () => {
  assert.ok(isEmptyDraft(null))
  assert.ok(isEmptyDraft(d('  \n')))
  assert.ok(!isEmptyDraft(d('hi')))
  assert.ok(!isEmptyDraft(d('', { files: [{ id: 'f', path: '/a', name: 'a' }] })))
  assert.ok(!isEmptyDraft(d('', { images: [{ id: 'i' }] })))
})

test('rememberDraft: set, replace, remove on empty; newest last, capped', () => {
  let st = rememberDraft(EMPTY_DRAFTS, 't1', d('hello', { caret: 2 }))
  assert.deepEqual(st.drafts.t1, { text: 'hello', caret: 2, files: [], images: [], at: 1 })
  st = rememberDraft(st, 't2', d('second'))
  st = rememberDraft(st, 't1', d('hello again'))
  assert.deepEqual(Object.keys(st.drafts), ['t2', 't1'])
  st = rememberDraft(st, 't1', null)
  assert.deepEqual(Object.keys(st.drafts), ['t2'])
  st = rememberDraft(st, 't2', d(''))
  assert.deepEqual(st.drafts, {}, 'an empty draft removes it')
  let many = EMPTY_DRAFTS
  for (let i = 0; i < 5; i++) many = rememberDraft(many, `k${i}`, d(`x${i}`), 3)
  assert.deepEqual(Object.keys(many.drafts), ['k2', 'k3', 'k4'])
})

test('storable: images stay in memory only; an image-only draft is not stored', () => {
  const s = storable(d('t', { images: [{ id: 'i' }], files: [{ id: 'f', path: '/p', name: 'p', dir: true }] }))
  assert.deepEqual(s, { text: 't', caret: 1, files: [{ id: 'f', path: '/p', name: 'p', dir: true }], images: [], at: 1 })
  assert.equal(storable(d('', { images: [{ id: 'i' }] })), null)
  assert.equal(storable(d('x'.repeat(MAX_DRAFT_CHARS + 10)))!.text.length, MAX_DRAFT_CHARS)
})

test('parseDrafts: round trip, junk dropped, caret clamped', () => {
  const st = rememberDraft(EMPTY_DRAFTS, 't1', d('hello', { caret: 3, files: [{ id: 'f', path: '/a', name: 'a' }] }))
  assert.deepEqual(parseDrafts(JSON.parse(JSON.stringify(st))), st)
  const junk = parseDrafts({ drafts: { a: { text: 'ok', caret: 99 }, b: { text: 5 }, c: 'x', d: { text: '   ' } } })
  assert.deepEqual(Object.keys(junk.drafts), ['a'])
  assert.equal(junk.drafts.a.caret, 2)
  assert.deepEqual(parseDrafts(null), EMPTY_DRAFTS)
})

test('pip prefs keep the pin open in the panel (restored after a project switch)', () => {
  const p = parsePrefs({ corner: 'tl', size: 'l', collapsed: false, current: 'a', expanded: 'a' })
  assert.deepEqual(p, { corner: 'tl', size: 'l', collapsed: false, current: 'a', expanded: 'a' })
  assert.equal(parsePrefs({ corner: 'tl', size: 'l', collapsed: true, current: 'a', expanded: 'a' })!.expanded, undefined, 'collapsed: nothing open')
  const st = parseStore(JSON.parse(JSON.stringify(rememberPrefs(EMPTY_STORE, 'k', p!))))
  assert.equal(st.chats.k.expanded, 'a')
  assert.equal(st.chats.k.size, 'l')
})
