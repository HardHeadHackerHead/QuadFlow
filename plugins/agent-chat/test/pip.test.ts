import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  attention,
  BAR_HEIGHT,
  chatPins,
  chatKey,
  cornerByKey,
  EMPTY_STORE,
  hitsObstacle,
  indexOfPin,
  MARGIN,
  MAX_CHATS,
  mostUrgent,
  NARROW_WIDTH,
  nearestCorner,
  panelSize,
  parseStore,
  pinStatus,
  placeBox,
  REGION_PAD,
  prefsFor,
  rememberPrefs,
  shouldAutoUnpin,
  SIZE_WIDTH,
  sizeForWidth,
  stackBoxes,
  stepSize,
  thumbView,
  thumbWidth,
  visiblePins,
  type Obstacle,
  type PinSeen,
} from '../src/show/pip/model.ts'
import { parsePins, pinsText, setPinned } from '../src/show/pins.ts'
import { readMessage } from '../src/show/page.ts'

const AREA = { w: 800, h: 600 }
const BOX = { w: 264, h: 180 }

test('pip: the nearest corner and arrow keys', () => {
  assert.equal(nearestCorner({ x: 10, y: 10 }, AREA), 'tl')
  assert.equal(nearestCorner({ x: 790, y: 10 }, AREA), 'tr')
  assert.equal(nearestCorner({ x: 10, y: 590 }, AREA), 'bl')
  assert.equal(nearestCorner({ x: 401, y: 301 }, AREA), 'br')
  assert.equal(nearestCorner({ x: 399, y: 299 }, AREA), 'tl')
  assert.equal(cornerByKey('br', 'ArrowUp'), 'tr')
  assert.equal(cornerByKey('br', 'ArrowLeft'), 'bl')
  assert.equal(cornerByKey('tl', 'ArrowDown'), 'bl')
  assert.equal(cornerByKey('tl', 'ArrowRight'), 'tr')
  assert.equal(cornerByKey('br', 'ArrowDown'), null, 'already at the bottom')
  assert.equal(cornerByKey('br', 'Enter'), null)
})

test('pip: a box sits in its corner, a margin from the edges', () => {
  assert.deepEqual(placeBox('tl', AREA, BOX), { x: MARGIN, y: MARGIN, ...BOX })
  assert.deepEqual(placeBox('br', AREA, BOX), { x: 800 - 264 - MARGIN, y: 600 - 180 - MARGIN, ...BOX })
  assert.deepEqual(placeBox('tr', AREA, BOX), { x: 800 - 264 - MARGIN, y: MARGIN, ...BOX })
  assert.deepEqual(placeBox('bl', AREA, BOX), { x: MARGIN, y: 600 - 180 - MARGIN, ...BOX })
  // Too small an area: kept inside.
  const tiny = placeBox('br', { w: 200, h: 100 }, BOX)
  assert.deepEqual([tiny.x, tiny.y], [0, 0])
})

test('pip: safe insets — it steps around the jump button, a sticky answer bar, the minimap and the find bar', () => {
  const jump: Obstacle = { x: 330, y: 552, w: 140, h: 30, axis: 'y' }
  // The jump button is centered: a bottom-right card of normal width does not touch it.
  assert.equal(placeBox('br', AREA, BOX, [jump]).y, 600 - 180 - MARGIN)
  // A wide card would: it goes above it.
  const wide = placeBox('br', AREA, { w: 500, h: 180 }, [jump])
  assert.equal(wide.y, 552 - 8 - 180)
  assert.equal(hitsObstacle(wide, [jump]), false)
  // A sticky answer bar across the bottom: every bottom corner moves above it.
  const bar: Obstacle = { x: 14, y: 556, w: 772, h: 40, axis: 'y' }
  for (const c of ['bl', 'br'] as const) {
    const b = placeBox(c, AREA, BOX, [bar, jump])
    assert.equal(hitsObstacle(b, [bar, jump]), false, c)
    assert.ok(b.y + b.h <= 556 - 8, c)
  }
  // The minimap on the right: right corners move left of it, left corners do not care.
  const mm: Obstacle = { x: 773, y: 14, w: 12, h: 568, axis: 'x' }
  const tr = placeBox('tr', AREA, BOX, [mm])
  assert.equal(tr.x + tr.w, 773 - 8)
  assert.equal(placeBox('tl', AREA, BOX, [mm]).x, MARGIN)
  // The find bar at the top right: the top-right card goes below it.
  const find: Obstacle = { x: 500, y: 8, w: 282, h: 34, axis: 'y' }
  const below = placeBox('tr', AREA, BOX, [find, mm])
  assert.equal(below.y, 8 + 34 + 8)
  assert.equal(hitsObstacle(below, [find, mm]), false)
  // Every corner, all obstacles at once: no overlap.
  for (const c of ['tl', 'tr', 'bl', 'br'] as const) assert.equal(hitsObstacle(placeBox(c, AREA, BOX, [jump, bar, mm, find]), [jump, bar, mm, find]), false, c)
})

test('pip: stacked cards grow from the corner towards the middle', () => {
  const sizes = [{ w: 264, h: 180 }, { w: 264, h: 150 }]
  const [a, b] = stackBoxes('br', AREA, sizes)
  assert.equal(a.y + a.h, 600 - MARGIN, 'the first sits in the corner')
  assert.equal(b.y + b.h, a.y - 8, 'the second above it')
  const [c, d] = stackBoxes('tl', AREA, sizes)
  assert.equal(c.y, MARGIN)
  assert.equal(d.y, c.y + c.h + 8)
  const bar: Obstacle = { x: 0, y: 560, w: 800, h: 40, axis: 'y' }
  const st = stackBoxes('bl', AREA, sizes, [bar])
  assert.ok(st.every((x) => !hitsObstacle(x, [bar])))
  assert.deepEqual(stackBoxes('br', AREA, []), [])
})

test('pip: the thumbnail shows the top, or the page’s data-qf-pip region', () => {
  const top = thumbView(264, 560, 1200, null)
  assert.equal(top.scale, 264 / 560)
  assert.deepEqual([top.tx, top.ty], [0, 0])
  assert.equal(top.bodyH, Math.round(264 * 0.75), 'a tall page fills the tallest body')
  const short = thumbView(264, 560, 100, null)
  assert.equal(short.bodyH, Math.round(264 * 0.38), 'a short page: the shortest body')
  // A stats row 520 px wide at y = 300 (shown with REGION_PAD page px around it): scaled to the
  // width, shifted to it, the body as tall as the region.
  const P = REGION_PAD
  const r = thumbView(264, 560, 1200, { top: 300, left: 20, width: 520, height: 110 })
  assert.equal(r.scale, 264 / (520 + 2 * P))
  assert.ok(Math.abs(r.tx - -(20 - P) * r.scale) < 1e-9)
  assert.ok(Math.abs(r.ty - -(300 - P) * r.scale) < 1e-9)
  assert.equal(r.bodyH, Math.round((110 + 2 * P) * r.scale))
  // The whole region is in view.
  assert.ok(300 * r.scale + r.ty >= 0 && (300 + 110) * r.scale + r.ty <= r.bodyH)
  // A thin region: the body keeps a minimum height.
  assert.equal(thumbView(264, 560, 1200, { top: 40, left: 16, width: 520, height: 10 }).bodyH, Math.round(264 * 0.18))
  // A small region is never enlarged, and is centered.
  const small = thumbView(264, 560, 600, { top: 10, left: 100, width: 120, height: 60 })
  assert.equal(small.scale, 1)
  assert.equal(small.tx, -(100 - P) + (264 - 120 - 2 * P) / 2)
  // A region at the very top-left: no padding beyond the page.
  const corner = thumbView(264, 560, 600, { top: 0, left: 0, width: 560, height: 80 })
  assert.deepEqual([corner.tx, corner.ty], [0, 0])
})

test('pip: sizes, the resize handle and the panel', () => {
  assert.equal(thumbWidth('m', 1200), SIZE_WIDTH.m)
  assert.ok(thumbWidth('l', 300) <= 300 - 2 * MARGIN)
  assert.equal(sizeForWidth(150), 's')
  assert.equal(sizeForWidth(270), 'm')
  assert.equal(sizeForWidth(900), 'l')
  assert.equal(stepSize('m', 1), 'l')
  assert.equal(stepSize('l', 1), 'l')
  assert.equal(stepSize('s', -1), 's')
  const p = panelSize(AREA, 2000)
  assert.equal(p.w, 580)
  assert.equal(p.h, 600 - 2 * MARGIN, 'a tall page: as tall as the chat allows')
  assert.equal(panelSize(AREA, 300).h, 300, 'a short page: its own height')
  const bar: Obstacle = { x: 0, y: 540, w: 800, h: 60, axis: 'y' }
  assert.equal(panelSize(AREA, 2000, [bar]).h, 540 - 8 - MARGIN, 'not over a sticky bar')
  assert.equal(panelSize({ w: 400, h: 600 }, 300).w, 400 - 2 * MARGIN)
  assert.ok(BAR_HEIGHT > 20)
})

test('pip: status, urgency and attention rules', () => {
  assert.equal(pinStatus({ waiting: true, answer: 'none', liveAt: '' }), 'waiting')
  assert.equal(pinStatus({ waiting: true, answer: 'draft', liveAt: 'x' }), 'waiting')
  assert.equal(pinStatus({ waiting: true, answer: 'submitted', liveAt: '' }), 'answered')
  assert.equal(pinStatus({ waiting: false, answer: 'declined', liveAt: '' }), 'answered')
  assert.equal(pinStatus({ waiting: false, answer: 'none', liveAt: '2026' }), 'live')
  assert.equal(pinStatus({ waiting: false, answer: 'draft', liveAt: '' }), 'idle')
  assert.equal(mostUrgent(['idle', 'live', 'answered']), 'live')
  assert.equal(mostUrgent(['answered', 'waiting', 'live']), 'waiting')
  assert.equal(mostUrgent(['answered']), 'answered')
  assert.equal(mostUrgent([]), 'idle')

  const m = (o: Record<string, PinSeen>) => new Map(Object.entries(o))
  const order = ['a', 'b', 'c']
  const before = m({ a: { status: 'live', liveAt: 't1' }, b: { status: 'idle', liveAt: '' }, c: { status: 'idle', liveAt: '' } })
  // b starts waiting while a is shown: switch to b.
  let at = attention(order, before, m({ ...Object.fromEntries(before), b: { status: 'waiting', liveAt: '' } }), new Set(['a']))
  assert.deepEqual(at, { switchTo: 'b', flash: [], badge: [] })
  // A shown page that starts waiting is not "switched to" (it is there): it flashes.
  at = attention(order, before, m({ ...Object.fromEntries(before), a: { status: 'waiting', liveAt: 't1' } }), new Set(['a']))
  assert.deepEqual(at, { switchTo: null, flash: ['a'], badge: [] })
  // Plain live updates never switch: shown → flash, hidden → badge.
  at = attention(order, before, m({ a: { status: 'live', liveAt: 't2' }, b: { status: 'live', liveAt: 't3' }, c: { status: 'idle', liveAt: '' } }), new Set(['a']))
  assert.deepEqual(at, { switchTo: null, flash: ['a'], badge: ['b'] })
  // The first sight of a pin is not a change.
  assert.deepEqual(attention(order, new Map(), before, new Set()), { switchTo: null, flash: [], badge: [] })
  // Two start waiting: the first in pin order wins, the other is not switched to.
  at = attention(order, before, m({ a: { status: 'live', liveAt: 't1' }, b: { status: 'waiting', liveAt: '' }, c: { status: 'waiting', liveAt: '' } }), new Set(['a']))
  assert.equal(at.switchTo, 'b')
})

test('pip: which pins a chat shows, the window of pins and the current one', () => {
  const pins = [
    { id: 'p1', title: 'One', at: '' },
    { id: 'p2', title: 'Two', at: '', allChats: true },
    { id: 'p3', title: 'Three', at: '' },
  ]
  const mine = new Map([['p1', {}], ['p3', {}]])
  assert.deepEqual(chatPins(pins, mine).map((x) => x.id), ['p1', 'p2', 'p3'])
  assert.deepEqual(chatPins(pins, new Map()).map((x) => x.id), ['p2'], 'another chat: only the all-chats pin')
  const l = ['a', 'b', 'c']
  assert.deepEqual(visiblePins(l, 0, 1), ['a'])
  assert.deepEqual(visiblePins(l, 2, 2), ['c', 'a'], 'wraps around')
  assert.deepEqual(visiblePins(l, 1, 5), ['b', 'c', 'a'], 'never more than there are')
  assert.deepEqual(visiblePins([], 0, 2), [])
  const objs = l.map((id) => ({ id }))
  assert.equal(indexOfPin(objs, 'c'), 2)
  assert.equal(indexOfPin(objs, 'gone', 1), 1)
  assert.equal(indexOfPin(objs, null, 9), 2)
})

test('pins: by the agent, all chats, kept on re-pin', () => {
  const T0 = new Date('2026-12-16T10:00:00Z')
  let p = setPinned([], 'a', true, 'A', T0, { by: 'agent' })
  p = setPinned(p, 'b', true, 'B', T0)
  assert.deepEqual(p.map((x) => [x.id, x.by ?? 'user']), [['b', 'user'], ['a', 'agent']])
  // Showing in all chats keeps who pinned it, its place and time.
  p = setPinned(p, 'a', true, 'A', new Date('2026-12-17T00:00:00Z'), { allChats: true })
  assert.deepEqual(p[1], { id: 'a', title: 'A', at: T0.toISOString(), by: 'agent', allChats: true })
  // The user pinning the agent's pin makes it theirs.
  p = setPinned(p, 'a', true, 'A', T0, { by: 'user' })
  assert.equal(p[1].by, undefined)
  assert.equal(p[1].allChats, true)
  assert.deepEqual(parsePins(pinsText(p)), p)
  assert.deepEqual(parsePins('{"pins":[{"id":"x","by":"robot","allChats":"yes"}]}'), [{ id: 'x', title: 'x', at: '' }])
})

test('pins: an agent pin goes once its page is answered after it was pinned; a user pin never', () => {
  const agent = { id: 'a', title: 'A', at: '2026-12-16T10:00:00.000Z', by: 'agent' as const }
  const user = { id: 'u', title: 'U', at: '2026-12-16T10:00:00.000Z' }
  const after = { status: 'submitted', updatedAt: '2026-12-16T10:05:00.000Z' }
  assert.equal(shouldAutoUnpin(agent, after), true)
  assert.equal(shouldAutoUnpin(agent, { status: 'declined', updatedAt: after.updatedAt }), true, 'skipped counts')
  assert.equal(shouldAutoUnpin(agent, { status: 'draft', updatedAt: after.updatedAt }), false)
  assert.equal(shouldAutoUnpin(agent, null), false)
  assert.equal(shouldAutoUnpin(agent, { status: 'submitted', updatedAt: '2026-12-16T09:00:00.000Z' }), false, 'answered before it was pinned')
  assert.equal(shouldAutoUnpin(user, after), false)
})

test('pip prefs: per chat, a fresh chat starts like the last one, narrow chats start collapsed, pruned', () => {
  const key = chatKey('claude-code', 's1')
  assert.equal(key, 'claude-code:s1')
  assert.deepEqual(prefsFor(EMPTY_STORE, key, 1000), { corner: 'br', size: 'm', collapsed: false, current: null })
  assert.equal(prefsFor(EMPTY_STORE, key, NARROW_WIDTH - 1).collapsed, true)
  let st = rememberPrefs(EMPTY_STORE, key, { corner: 'tl', size: 'l', collapsed: false, current: 'x' })
  assert.deepEqual(prefsFor(st, key, 300), { corner: 'tl', size: 'l', collapsed: false, current: 'x' }, 'its own prefs, even when narrow now')
  assert.deepEqual(prefsFor(st, 'claude-code:s2', 1000), { corner: 'tl', size: 'l', collapsed: false, current: null }, 'a new chat: the last corner and size')
  // Round trip through storage, garbage dropped.
  assert.deepEqual(parseStore(JSON.parse(JSON.stringify(st))), st)
  assert.deepEqual(parseStore({ chats: { a: { corner: 'xx', size: 'm' }, b: { corner: 'bl', size: 's', collapsed: 1 } }, last: 7 }), { version: 1, last: null, chats: { b: { corner: 'bl', size: 's', collapsed: false, current: null } } })
  assert.deepEqual(parseStore('nope'), EMPTY_STORE)
  // At most MAX_CHATS, the least recently used go.
  for (let i = 0; i < MAX_CHATS + 5; i++) st = rememberPrefs(st, `c:${i}`, { corner: 'br', size: 'm', collapsed: false, current: null })
  assert.equal(Object.keys(st.chats).length, MAX_CHATS)
  assert.equal(st.chats[key], undefined)
  assert.ok(st.chats[`c:${MAX_CHATS + 4}`])
  // Touching a chat makes it the most recent.
  st = rememberPrefs(st, 'c:10', { corner: 'tr', size: 's', collapsed: true, current: null })
  assert.equal(Object.keys(st.chats).pop(), 'c:10')
  assert.deepEqual(st.last, { corner: 'tr', size: 's' })
})

test('the page reports its data-qf-pip region', () => {
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'pip', r: [120, 16, 500, 90] }), { type: 'pip', r: { top: 120, left: 16, width: 500, height: 90 } })
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'pip', r: null }), { type: 'pip', r: null })
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'pip', r: [1, 2, 0, 4] }), { type: 'pip', r: null }, 'an empty box is no region')
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'pip', r: ['a', 2, 3, 4] }), { type: 'pip', r: null })
  // Esc in a page (an expanded pin shrinks, fullscreen closes).
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'escape' }), { type: 'escape' })
})
