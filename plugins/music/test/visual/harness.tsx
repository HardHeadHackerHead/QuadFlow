/**
 * Visual harness: renders the player at many sizes with real track data and fake audio, for
 * screenshots (`node test/visual/build.mjs <feed.json> <out.html>`, then `quadflow show snapshot`).
 */
import { createRoot } from 'react-dom/client'
import type { PluginContext, TileProps } from '@quadflow/plugin-api'
import MusicTile from '../../src/MusicTile'
import { __setTestAnalyser, usePlayer } from '../../src/player'
import { parseQuadslabFeed } from '../../src/sources'
import '../../src/styles.css'

declare const FEED: unknown
declare const SIZES: [number, number, string][]

const tracks = parseQuadslabFeed(FEED)
usePlayer.setState({
  tracks,
  queue: tracks.map((t) => t.key),
  current: tracks[1].key,
  playing: true,
  time: 74,
  duration: tracks[1].durationSeconds ?? 200,
  cover: tracks[1].coverUrl ?? null,
  palette: { accent: 'hsl(28 88% 62%)', accent2: 'hsl(205 80% 60%)', base: 'hsl(25 40% 7%)' },
})

let t0 = 0
__setTestAnalyser({
  frequencyBinCount: 1024,
  fftSize: 2048,
  getByteFrequencyData(a: Uint8Array) {
    t0 += 0.03
    for (let i = 0; i < a.length; i++) a[i] = Math.max(0, Math.min(255, 235 * Math.exp(-i / 200) * (0.6 + 0.4 * Math.sin(i * 0.11 + t0 * 6)) + 15))
  },
  getByteTimeDomainData(a: Uint8Array) {
    for (let i = 0; i < a.length; i++) a[i] = 128 + 80 * Math.sin(i * 0.04 + t0) * Math.sin(i * 0.006)
  },
} as unknown as AnalyserNode)

const settings: Record<string, unknown> = { banner: (globalThis as { BANNER?: boolean }).BANNER ?? true, ambient: 'bars', quadslabEnabled: true, cacheAudio: true, localFolder: '' }
const ctx = {
  settings: { get: (k: string) => settings[k], getAll: () => settings, set: async () => {}, onDidChange: () => () => {} },
  ui: { openTile: async () => '', pickFile: async () => null },
  log: { warn() {}, info() {}, error() {}, debug() {} },
  storage: { get: async () => undefined, set: async () => {} },
} as unknown as PluginContext

const grid = document.getElementById('grid')!
for (const [w, h, tab] of SIZES) {
  const box = document.createElement('figure')
  const frame = document.createElement('div')
  frame.style.cssText = `width:${w}px;height:${h}px;position:relative;overflow:hidden;border:1px solid #333`
  const cap = document.createElement('figcaption')
  cap.textContent = `${w}×${h} ${tab}`
  box.append(cap, frame)
  grid.append(box)
  const props = {
    ctx,
    instance: { id: `i${w}x${h}`, title: 'Music', state: { tab } },
    config: { id: 'c', name: 'Music', settings: {} },
    mode: 'pane',
    visible: true,
    setTitle() {},
    setState() {},
    setAttention() {},
    close() {},
  } as unknown as TileProps
  createRoot(frame).render(<MusicTile {...props} />)
}
