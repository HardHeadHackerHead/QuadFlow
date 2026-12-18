/** Chess: play against a bot. The rules and the bot live in the Rust sidecar (sidecar/). */
import { definePlugin } from '@quadflow/plugin-api'
import { ChessTile, startNewGame } from './ChessTile'
import './style.css'

export default definePlugin({
  tiles: { board: ChessTile },
  commands: {
    open: async (ctx) => {
      await ctx.ui.openTile('board')
    },
    'new-game': async (ctx) => {
      await startNewGame(ctx)
      await ctx.ui.openTile('board')
    },
  },
})
