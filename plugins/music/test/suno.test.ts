import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alignLines, normWord } from '../src/sunoAlign.ts'
import { parseLyrics } from '../src/lyrics.ts'

const W = (s: string, t0: number, step = 0.4) => s.split(' ').map((w, i) => ({ word: w, start_s: t0 + i * step, end_s: t0 + i * step + 0.3, success: true }))

test('normWord', () => {
  assert.equal(normWord("Skål!"), 'skal')
  assert.equal(normWord("don't"), 'dont')
})

test('lines get the time of their first sung word; tags and ad-libs tolerated', () => {
  const raw = '[Intro]\n(Yeah)\n\n[Verse 1]\nSpun up node two on a Hetzner box\nSeventeen tests and I passed the lot'
  const lines = parseLyrics(raw).lines
  const aligned = [
    { word: '[Verse', start_s: 9, end_s: 9 },
    { word: '1]\n', start_s: 9, end_s: 9 },
    ...W('Spun up node two on a Hetzner box', 10),
    ...W('Seventeen tests, and I passed the lot!', 14),
  ]
  const s = alignLines(lines, aligned)
  const at = (text: string) => s.lines[lines.findIndex((l) => l.text === text)]
  assert.equal(at('Spun up node two on a Hetzner box'), 10)
  assert.equal(at('Seventeen tests and I passed the lot'), 14)
  // the unsung ad-lib is placed before the first sung line
  assert.ok((at('(Yeah)') ?? 99) < 10)
  // headers stay untimed
  assert.equal(s.lines[0], null)
  // word times
  const wi = lines.findIndex((l) => l.text.startsWith('Seventeen'))
  assert.deepEqual(s.words[wi]!.slice(0, 3), [14, 14.4, 14.8])
})

test('a skipped line is interpolated between its neighbours and order is kept', () => {
  const raw = 'one two three\nnot sung at all\nfour five six'
  const lines = parseLyrics(raw).lines
  const s = alignLines(lines, [...W('one two three', 5), ...W('four five six', 15)])
  assert.equal(s.lines[0], 5)
  assert.equal(s.lines[2], 15)
  assert.ok(s.lines[1]! > 5 && s.lines[1]! < 15)
})

test('Suno input: links, ids, short ids', async () => {
  const { parseSunoInput } = await import('../src/sources.ts')
  assert.deepEqual(parseSunoInput('https://suno.com/song/3F2A1B4C-1111-2222-3333-444455556666?sh=x'), { id: '3f2a1b4c-1111-2222-3333-444455556666' })
  assert.deepEqual(parseSunoInput('3f2a1b4c-1111-2222-3333-444455556666'), { id: '3f2a1b4c-1111-2222-3333-444455556666' })
  assert.deepEqual(parseSunoInput('https://suno.com/s/AbC123xYz'), { short: 'AbC123xYz' })
  assert.equal(parseSunoInput('not a link at all'), null)
})

test('Suno page: title, artist, lyrics', async () => {
  const { parseSunoPage } = await import('../src/sources.ts')
  const html = `<html><head><title>Two Nodes Deep by Quad H | Suno</title><meta property="og:title" content="Two Nodes Deep"><meta property="og:image" content="https://cdn2.suno.ai/image_large_43bac454-d2e9-4531-a190-76868e721f28.jpeg"/></head><body>
<script>self.__next_f.push([1,"a:[\\"x\\"]\n"])</script><script>self.__next_f.push([1,"40:T2a,[Intro]\\n(Yeah)\\n\\n[Verse 1]\\nSpun up node two41:[\\"$\\"]"])</script>
<a href="/song/3f2a1b4c-1111-2222-3333-444455556666">x</a><audio src="https://d2lwuy8qc234o3.cloudfront.net/1/clip/3f2a1b4c-1111-2222-3333-444455556666.m4a"></audio></body></html>`
  const p = parseSunoPage(html)
  assert.equal(p.title, 'Two Nodes Deep')
  assert.equal(p.artist, 'Quad H')
  assert.equal(p.image, 'https://cdn2.suno.ai/image_large_43bac454-d2e9-4531-a190-76868e721f28.jpeg')
  assert.equal(p.id, '3f2a1b4c-1111-2222-3333-444455556666')
  assert.equal(p.lyrics, '[Intro]\n(Yeah)\n\n[Verse 1]\nSpun up node two')
})
