/**
 * `snitch` — Snitch's Agent Skills (https://snitchplugin.com) in QuadFlow projects.
 *
 * The plugin ships none of Snitch's files: its manifest declares the skills as an
 * `agentSkillSources` entry (Snitch's GitHub repository at a pinned commit) gated by four
 * context modules, one per group (Audits, Writing & strategy, Film, Cloud hardening). Core
 * downloads the pinned commit when a group is first turned on and writes the skills like any
 * other plugin skills. This UI flips the groups (`ctx.agentContext`), starts skills in agents,
 * lists the reports Snitch writes and offers Snitch updates (moving the pin setting). Our own
 * skills `snitch-to-issues` and `snitch-verify-fixes` (bundled) file findings as QuadFlow issues
 * and re-check them against the code. Per-skill switches need plugin API 1.10 (feature-detected).
 */
import { definePlugin } from '@quadflow/plugin-api'
import SnitchTile from './SnitchTile'
import SnitchMiniWidget from './MiniWidget'
import SnitchSettingsPage from './SettingsPage'
import { launchSkill } from './actions'
import { ROUTER_SKILL } from './model'
import './snitch.css'

export default definePlugin({
  tiles: { snitch: SnitchTile },
  miniWidgets: { snitch: SnitchMiniWidget },
  settingsPages: { snitch: SnitchSettingsPage },
  commands: {
    'ask-router': (ctx) => launchSkill(ctx, ROUTER_SKILL),
    'security-scan': (ctx) => launchSkill(ctx, 'snitch-security'),
  },
})
