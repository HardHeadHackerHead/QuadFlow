/**
 * `music`: a music player. Tracks come from quadslab.io (its public `/api/music` feed: audio,
 * covers and lyrics) and an optional local folder. One player for the whole plugin (player.ts),
 * so music keeps playing while no tile is open; the toolbar mini widget and OS media keys control it.
 */
import { definePlugin } from '@quadflow/plugin-api'
import MusicTile from './MusicTile'
import MusicMiniWidget from './MiniWidget'
import VisualizerTile from './VisualizerTile'
import { bind, loadLibrary, next, previous, togglePlay, unbind } from './player'
import { bindNowPlaying } from './nowPlaying'
import './styles.css'

let unbindNowPlaying: (() => void) | null = null

export default definePlugin({
  activate(ctx) {
    bind(ctx)
    unbindNowPlaying = bindNowPlaying(ctx)
  },
  deactivate() {
    unbindNowPlaying?.()
    unbindNowPlaying = null
    unbind()
  },
  tiles: { player: MusicTile, visualizer: VisualizerTile },
  miniWidgets: { player: MusicMiniWidget },
  commands: {
    'play-pause': () => togglePlay(),
    next: () => next(),
    previous: () => previous(),
    refresh: () => loadLibrary(),
    'open-visualizer': (ctx) => ctx.ui.openTile('visualizer'),
    'open-player': (ctx) => ctx.ui.openTile('player'),
  },
})
