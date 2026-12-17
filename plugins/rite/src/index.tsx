/**
 * `rite` — agent chat for QuadFlow agents, built on rite by Bob (https://github.com/bobisme/rite,
 * MIT). The plugin ships rite's binary (built from its pinned source by `scripts/build-rite.mjs`)
 * and none of its code.
 *
 * - Turned on per project through its context module `rite.chat`: core then writes the agent
 *   instructions (`docs/chat.md`), allows `rite` for Claude Code (`Bash(rite:*)`) and gives every
 *   terminal of the project `bin/rite` on its PATH and `RITE_AGENT=<terminal name>`
 *   (`contributes.terminalEnvironment`, plugin-system.md §9.4).
 * - The tile and the mini widget read rite through the sidecar (`sidecar/`), which runs
 *   `rite --format json` and streams `rite watch` (./store.ts).
 */
import { definePlugin } from '@quadflow/plugin-api'
import RiteTile from './RiteTile'
import RiteMiniWidget from './MiniWidget'
import './rite.css'

export default definePlugin({
  tiles: { rite: RiteTile },
  miniWidgets: { rite: RiteMiniWidget },
  commands: {
    open: (ctx) => ctx.ui.openTile('rite'),
  },
})
