import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hashKey, pageTime, readRendersListing, selectPages, titleFromId, NO_STATUS, type GalleryPage } from '../src/gallery/model.ts'
import { dataUrlExt, emptyIndex, indexImages, indexLinks, indexText, needsScan, pageSessions, parseIndex, recordSession, withSessions } from '../src/gallery/projectIndex.ts'

const ID1 = '20261216-100000-aaaa-sales-by-region'
const ID2 = '20261216-110000-bbbb-layout'
const f = (name: string, modifiedAt = 1, size = 10) => ({ name, kind: 'file', size, modifiedAt })

test('readRendersListing: pages with their side files, newest first; other files ignored', () => {
  const l = readRendersListing([
    f(`${ID1}.html`, 100, 500),
    f(`${ID1}.answer.json`, 300),
    f(`${ID1}.meta.json`, 100),
    f(`${ID1}.v1.html`, 200),
    f(`${ID2}.html`, 200),
    f(`${ID2}.waiting.json`, 250),
    f(`${ID2}.feedback.json`, 250),
    f('pins.json', 999),
    f('20261216-120000-cccc.answer.json', 999), // an answer without its page
    { name: 'sub', kind: 'dir', size: 0, modifiedAt: 5 },
  ])
  assert.deepEqual(
    l.map((r) => [r.id, r.modifiedAt, r.size, r.meta, r.answer, r.waiting, r.feedback, r.versions]),
    [
      [ID1, 300, 500, true, true, false, false, 1],
      [ID2, 250, 10, false, false, true, true, 0],
    ],
  )
})

test('titleFromId and pageTime', () => {
  assert.equal(titleFromId(ID1), 'Sales by region')
  assert.equal(titleFromId('20261216-100000-aaaa'), 'Untitled page')
  assert.equal(pageTime(ID1, '2026-12-16T09:00:00Z', 5), Date.parse('2026-12-16T09:00:00Z'))
  assert.equal(pageTime(ID1, null, 5), new Date(2026, 11, 16, 10, 0, 0).getTime())
  assert.equal(pageTime('x', null, 5), 5)
})

test('selectPages: search, filters, pinned first then newest', () => {
  const pages: GalleryPage[] = [
    { id: 'a', title: 'Bundle size', at: 1 },
    { id: 'b', title: 'Pick a layout', at: 3, session: { providerId: 'claude-code', sessionId: 's', title: 'Redesign' } },
    { id: 'c', title: 'Test results', at: 2 },
  ]
  const pins = [{ id: 'a', title: 'Bundle size', at: '' }]
  assert.deepEqual(selectPages(pages, { pins }).map((p) => p.id), ['a', 'b', 'c'])
  assert.deepEqual(selectPages(pages, { pins: [] }).map((p) => p.id), ['b', 'c', 'a'])
  assert.deepEqual(selectPages(pages, { pins, q: 'redesign' }).map((p) => p.id), ['b'])
  assert.deepEqual(selectPages(pages, { pins, filter: 'pinned' }).map((p) => p.id), ['a'])
  const status = (id: string) => (id === 'b' ? { ...NO_STATUS, answer: 'submitted' as const } : id === 'c' ? { ...NO_STATUS, live: true } : NO_STATUS)
  assert.deepEqual(selectPages(pages, { pins, filter: 'asks', status }).map((p) => p.id), ['b'])
  assert.deepEqual(selectPages(pages, { pins, filter: 'live', status }).map((p) => p.id), ['c'])
})

test('hashKey is stable and distinguishes near-identical data URLs', () => {
  assert.equal(hashKey('abc'), hashKey('abc'))
  assert.notEqual(hashKey('data:image/png;base64,AAAA' + 'x'.repeat(100) + '1'), hashKey('data:image/png;base64,AAAA' + 'x'.repeat(100) + '2'))
})

test('project index: record sessions, keep transcript images as files once, merge, query', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo='
  const arts = {
    pages: [{ id: ID1, title: 'Sales', itemId: 'i1', at: '2026-12-16T10:00:00Z' }],
    images: [
      { src: png, label: 'shot.png', itemId: 'i2', at: '2026-12-16T10:01:00Z' },
      { src: '', path: 'C:\\p\\diagram.svg', label: 'diagram.svg', itemId: 'i3', at: null },
      { src: 'data:text/plain;base64,AAA', label: 'not an image', itemId: 'i4', at: null },
    ],
    published: [{ url: 'https://claude.ai/artifact/x', title: 'Report', itemId: 'i5', at: null }],
  }
  const r1 = recordSession(emptyIndex(), { providerId: 'claude-code', sessionId: 's1', title: 'First' }, arts, 1000)
  assert.equal(r1.changed, true)
  assert.equal(r1.save.length, 1)
  assert.match(r1.save[0].rel, /^gallery\/images\/[0-9a-z]+\.png$/)
  // Recording the same again writes nothing new.
  const r2 = recordSession(r1.index, { providerId: 'claude-code', sessionId: 's1', title: 'First' }, arts, 2000)
  assert.deepEqual([r2.changed, r2.save.length], [false, 0])
  // A chat that shows only the tail adds, never forgets.
  const r3 = recordSession(r1.index, { providerId: 'claude-code', sessionId: 's1', title: null }, { pages: [{ id: ID2, title: 'L', itemId: 'j', at: null }], images: [], published: [] }, 3000)
  assert.deepEqual(r3.index.sessions['claude-code:s1'].pages.map((p) => p.id), [ID2, ID1])
  assert.equal(r3.index.sessions['claude-code:s1'].title, 'First')
  const ix = parseIndex(indexText(r3.index))
  assert.deepEqual(ix, r3.index)
  assert.equal(pageSessions(ix).get(ID1)?.session.title, 'First')
  assert.deepEqual(indexImages(ix).map((i) => [i.label, !!i.local, i.path ?? null]), [['shot.png', true, null], ['diagram.svg', false, 'C:\\p\\diagram.svg']])
  assert.deepEqual(indexLinks(ix).map((l) => l.title), ['Report'])
  const pages = withSessions([{ id: ID1, title: 'Sales', at: 1 }, { id: 'zz', title: 'Other', at: 2 }], ix)
  assert.deepEqual(pages.map((p) => p.session?.sessionId ?? null), ['s1', null])
  assert.equal(parseIndex('nope').version, 1)
  assert.equal(dataUrlExt('data:image/jpeg;base64,x'), 'jpg')
})

test('needsScan: unknown sessions and scanned ones that grew', () => {
  const ix = recordSession(emptyIndex(), { providerId: 'codex', sessionId: 'a', title: null }, { pages: [], images: [], published: [] }, 1, { size: 100 }).index
  assert.equal(needsScan(ix, { providerId: 'codex', sessionId: 'a', size: 100 }), false)
  assert.equal(needsScan(ix, { providerId: 'codex', sessionId: 'a', size: 200 }), true)
  assert.equal(needsScan(ix, { providerId: 'codex', sessionId: 'b', size: 1 }), true)
})
