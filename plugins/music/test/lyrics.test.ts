import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activeLine, estimateTimes, parseLyrics } from '../src/lyrics.ts'

test('Suno lyrics: section headers and untimed lines', () => {
  const l = parseLyrics('[Intro]\n(Yeah)\n\n[Verse 1]\nSpun up node two\nSeventeen tests')
  assert.equal(l.timed, false)
  assert.deepEqual(l.lines.map((x) => [x.text, x.header]), [
    ['Intro', true], ['(Yeah)', false], ['', false], ['Verse 1', true], ['Spun up node two', false], ['Seventeen tests', false],
  ])
})

test('LRC: timestamps, metadata skipped, repeated stamps sorted', () => {
  const l = parseLyrics('[ar:Quad H]\n[00:10.50]First\n[00:05.00][00:20]Hook\n[Chorus]')
  assert.equal(l.timed, true)
  const timed = l.lines.filter((x) => x.time !== null)
  assert.deepEqual(timed.map((x) => [x.time, x.text]), [[5, 'Hook'], [10.5, 'First'], [20, 'Hook']])
  assert.ok(l.lines.some((x) => x.header && x.text === 'Chorus'))
  assert.equal(activeLine(l, 12), l.lines.findIndex((x) => x.time === 10.5))
  assert.equal(activeLine(l, 1), -1)
})

test('estimated times are increasing and inside the track', () => {
  const l = estimateTimes(parseLyrics('[Verse]\na line\nanother line\n[Chorus]\nchorus line here\nlast'), 200)
  const t = l.lines.filter((x) => x.time !== null).map((x) => x.time!)
  assert.equal(t.length, 4)
  for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1])
  assert.ok(t[0] > 0 && t[3] < 200)
  assert.equal(activeLine(l, 0), -1)
})

test('maze: every open tile is reachable from the start', async () => {
  const { makeMaze } = await import('../src/viz/mazeGen.ts')
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const { grid, size } = makeMaze(9, rnd)
  const seen = new Set<number>([size + 1])
  const q = [size + 1]
  while (q.length) {
    const i = q.pop()!
    for (const d of [1, -1, size, -size]) if (grid[i + d] === 0 && !seen.has(i + d)) { seen.add(i + d); q.push(i + d) }
  }
  const openTiles = grid.reduce((n, v) => n + (v === 0 ? 1 : 0), 0)
  assert.equal(seen.size, openTiles)
  assert.equal(grid[(size - 2) * size + (size - 2)], 0, 'exit is open')
})

test('maze: the right-hand walker reaches the exit', async () => {
  const { makeMaze, nextDir, DX, DY } = await import('../src/viz/mazeGen.ts')
  for (let trial = 0; trial < 20; trial++) {
    let seed = 1 + trial * 7919
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const { grid, size } = makeMaze(9, rnd)
    let x = 1
    let y = 1
    let dir = 0
    let steps = 0
    const visited = new Set<number>()
    while (!(x === size - 2 && y === size - 2) && steps < 5000) {
      const nd = nextDir(grid, size, x, y, dir)
      dir = nd // a turn, then always a step (as the engine does)
      x += DX[dir]
      y += DY[dir]
      visited.add(y * size + x)
      steps++
    }
    assert.ok(steps < 5000, `trial ${trial}: never reached the exit`)
    assert.ok(visited.size > 10, 'explored the maze')
  }
})
