/**
 * `token-spend`: monthly token usage and list-price ("unsubsidized") cost of
 * every AI coding agent on this machine, read by the external `reckon` CLI
 * (github.com/bobisme/reckon) through `ctx.shell.exec`. A tile with filters,
 * a per-month chart and a source / model / project breakdown, plus a toolbar
 * mini widget with this month's total.
 *
 * Activated at startup so the background refresh (setting `refreshMinutes`)
 * also runs while no tile is open.
 */
import { definePlugin } from '@quadflow/plugin-api'
import TokenSpendTile from './TokenSpendTile'
import TokenSpendMiniWidget from './MiniWidget'
import { bind, unbind } from './store'
import './spend.css'

export default definePlugin({
  activate(ctx) {
    bind(ctx)
  },
  deactivate() {
    unbind()
  },
  tiles: { 'token-spend': TokenSpendTile },
  miniWidgets: { 'token-spend': TokenSpendMiniWidget },
})
