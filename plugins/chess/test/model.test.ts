import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assignIds, cellToSquare, isLightSquare, moveRows, squareToCell, statusText, targetsFrom, type GameView } from '../src/model.ts'

test('square ↔ cell for both orientations', () => {
  assert.deepEqual(squareToCell('a1', 'white'), { col: 0, row: 7 })
  assert.deepEqual(squareToCell('a1', 'black'), { col: 7, row: 0 })
  for (const side of ['white', 'black'] as const)
    for (const sq of ['a1', 'h8', 'e4', 'c7']) {
      const { col, row } = squareToCell(sq, side)
      assert.equal(cellToSquare(col, row, side), sq)
    }
})

test('square colors', () => {
  assert.equal(isLightSquare('a1'), false)
  assert.equal(isLightSquare('h1'), true)
  assert.equal(isLightSquare('e4'), true)
})

test('targets group promotions', () => {
  const legal = ['q', 'r', 'b', 'n'].map((p) => ({ from: 'a7', to: 'a8', uci: `a7a8${p}`, promotion: p }))
  legal.push({ from: 'b2', to: 'b3', uci: 'b2b3', promotion: null })
  const t = targetsFrom(legal, 'a7')
  assert.equal(t.size, 1)
  assert.equal(t.get('a8')?.length, 4)
})

test('move rows', () => {
  assert.deepEqual(moveRows([{ san: 'e4' }, { san: 'e5' }, { san: 'Nf3' }]), [
    [1, 'e4', 'e5'],
    [2, 'Nf3', undefined],
  ])
  assert.deepEqual(moveRows([{ san: 'e5' }], true), [[1, '…', 'e5']])
})

test('ids follow a moved piece and castling rook', () => {
  let n = 0
  const next = () => `p${n++}`
  const a = assignIds(new Map(), [
    { square: 'e1', piece: 'wK' },
    { square: 'h1', piece: 'wR' },
    { square: 'e8', piece: 'bK' },
  ], null, next)
  const b = assignIds(a, [
    { square: 'g1', piece: 'wK' },
    { square: 'f1', piece: 'wR' },
    { square: 'e8', piece: 'bK' },
  ], { from: 'e1', to: 'g1' }, next)
  assert.equal(b.get('g1')?.id, a.get('e1')?.id)
  assert.equal(b.get('f1')?.id, a.get('h1')?.id)
  assert.equal(b.get('e8')?.id, a.get('e8')?.id)
  assert.equal(n, 3)
})

test('promotion keeps the pawn id', () => {
  let n = 0
  const a = assignIds(new Map(), [{ square: 'a7', piece: 'wP' }], null, () => `p${n++}`)
  const b = assignIds(a, [{ square: 'a8', piece: 'wQ' }], { from: 'a7', to: 'a8' }, () => `p${n++}`)
  assert.equal(b.get('a8')?.id, a.get('a7')?.id)
})

test('status text', () => {
  const base = { player: 'white', turn: 'white', check: null, thinking: false, winner: null, status: 'playing' } as unknown as GameView
  assert.equal(statusText(base).title, 'Your move')
  assert.equal(statusText({ ...base, turn: 'black', thinking: true }).title, 'Bot is thinking…')
  assert.equal(statusText({ ...base, status: 'checkmate', winner: 'white' }).tone, 'good')
  assert.equal(statusText({ ...base, status: 'threefold' }).detail, 'Threefold repetition')
  const agent = { ...base, opponent: 'agent', agentName: null, turn: 'black' } as GameView
  assert.equal(statusText(agent).title, 'Waiting for an agent')
  assert.equal(statusText({ ...agent, agentName: 'swift-falcon' }).title, 'swift-falcon is thinking…')
  assert.equal(statusText({ ...agent, agentName: 'swift-falcon', status: 'resigned', winner: 'white' }).title, 'swift-falcon resigned — you win!')
})

test('move cues', async () => {
  const { moveCues } = await import('../src/model.ts')
  assert.deepEqual(moveCues('e4'), ['move'])
  assert.deepEqual(moveCues('Nxe5'), ['capture'])
  assert.deepEqual(moveCues('Bxf7+'), ['capture', 'check'])
  assert.deepEqual(moveCues('O-O-O'), ['castle'])
  assert.deepEqual(moveCues('exd8=Q#'), ['promote'])
})

test('review keys', async () => {
  const { reviewKey } = await import('../src/model.ts')
  assert.equal(reviewKey('ArrowLeft', null, 10), 9)
  assert.equal(reviewKey('ArrowLeft', 0, 10), 0)
  assert.equal(reviewKey('ArrowRight', 8, 10), 9)
  assert.equal(reviewKey('ArrowRight', 9, 10), null)
  assert.equal(reviewKey('Home', null, 10), 0)
  assert.equal(reviewKey('End', 3, 10), null)
  assert.equal(reviewKey('ArrowLeft', null, 0), null)
  assert.equal(reviewKey('a', null, 10), undefined)
})

test('record text', async () => {
  const { recordText } = await import('../src/model.ts')
  assert.equal(recordText({ wins: 0, losses: 0, draws: 0 }), '')
  assert.equal(recordText({ wins: 3, losses: 1, draws: 0 }), 'You 3–1')
  assert.equal(recordText({ wins: 3, losses: 1, draws: 2 }), 'You 3–1–2')
})
