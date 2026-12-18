import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatTime, homeRelative, localTracks, parseQuadslabFeed, titleFromFile } from '../src/sources.ts'

test('quadslab feed', () => {
  const t = parseQuadslabFeed({
    success: true,
    tracks: [
      { id: 'a', title: 'Two Nodes Deep', artist: 'Quad H', genre: null, lyrics: '[Intro]', durationSeconds: 216, audioUrl: 'https://x.r2.cloudflarestorage.com/music/1-Two.mp3?sig=1', coverArtUrl: null },
      { id: 'b', title: 'No audio', audioUrl: '' },
    ],
  })
  assert.equal(t.length, 1)
  assert.equal(t[0].key, 'quadslab:a')
  assert.equal(t[0].mime, 'audio/mpeg')
  assert.equal(t[0].durationSeconds, 216)
  assert.throws(() => parseQuadslabFeed({ success: false }))
})

test('local folder: audio files, lyrics pairing, titles', () => {
  const t = localTracks('Music/Suno', ['10 b.mp3', '2 a.MP3', '2 a.lrc', '10 b.txt', 'cover.jpg', '1792191823614-Two_Nodes_Deep.flac'])
  assert.deepEqual(t.map((x) => x.title), ['a', 'b', 'Two Nodes Deep'])
  assert.equal(t[0].path, 'Music/Suno/2 a.MP3')
  assert.equal(t[0].lyricsPath, 'Music/Suno/2 a.lrc')
  assert.equal(t[1].lyricsPath, 'Music/Suno/10 b.txt')
  assert.equal(t[2].mime, 'audio/flac')
})

test('helpers', () => {
  assert.equal(titleFromFile('1792191823614-Skal_to_the_Build.mp3'), 'Skal to the Build')
  assert.equal(homeRelative('C:\\Users\\me\\Music\\Suno\\'), 'Music/Suno')
  assert.equal(homeRelative('C:\\Users\\me'), '')
  assert.equal(homeRelative('/home/me/Music'), 'Music')
  assert.equal(homeRelative('D:\\Tunes'), null)
  assert.equal(formatTime(125), '2:05')
  assert.equal(formatTime(null), '–:––')
})

test('palette from pixels', async () => {
  const { pickPalette, DEFAULT_PALETTE } = await import('../src/colors.ts')
  // mostly red-orange with some blue; greys ignored
  const px: number[] = []
  for (let i = 0; i < 60; i++) px.push(230, 70, 30, 255)
  for (let i = 0; i < 25; i++) px.push(30, 90, 230, 255)
  for (let i = 0; i < 100; i++) px.push(128, 128, 128, 255)
  const p = pickPalette(px)
  const hue = (c: string) => Number(/hsl\((\d+)/.exec(c)![1])
  assert.ok(hue(p.accent) < 30, p.accent)
  assert.ok(hue(p.accent2) > 200 && hue(p.accent2) < 240, p.accent2)
  assert.deepEqual(pickPalette([128, 128, 128, 255]), DEFAULT_PALETTE)
})

test('sorting Up next', async () => {
  const { sortTracks } = await import('../src/sources.ts')
  const t = (key: string, title: string, createdAt: number | null) => ({ key, title, createdAt, source: 'suno', id: key, artist: '', genre: null, durationSeconds: null, lyrics: null, mime: 'audio/mpeg' }) as never
  const list = [t('a', 'Bravo', 200), t('b', 'alpha', null), t('c', 'Charlie', 100)]
  assert.deepEqual(sortTracks(list, 'added'), ['a', 'b', 'c'])
  assert.deepEqual(sortTracks(list, 'newest'), ['a', 'c', 'b'])
  assert.deepEqual(sortTracks(list, 'oldest'), ['c', 'a', 'b'])
  assert.deepEqual(sortTracks(list, 'title'), ['b', 'a', 'c'])
})
