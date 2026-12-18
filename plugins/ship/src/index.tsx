/**
 * `ship` — the project's release pipeline (first-party, bundled, trusted).
 *
 * Contributions (quadflow-plugin.json):
 *  - tile `ship`: status, readiness, cut a release, run history, live output (./ShipTile.tsx)
 *  - commands `dry-run` (preview the phase plan) and `configure` (setup-ship agent)
 *  - palette provider `ship-runs`: find runs by version / status / mode
 *  - agent context doc `ship` (docs/agent.md): `quadflow docs ship`
 *
 * Everything goes through the public host API (`ctx.data.ship.*`, `ctx.terminals`,
 * `ctx.agents`); nothing is imported from the shell. See docs/plugins/migrating-a-tool.md.
 */
import { definePlugin, type PaletteItem, type PluginContext, type TileProps } from '@quadflow/plugin-api'
import { ShipTile, launchSetupShip } from './ShipTile'
import { shipModel } from './model'
import './styles.css'

async function openShip(ctx: PluginContext) {
  await ctx.ui.openTile('ship')
}

async function dryRun(ctx: PluginContext) {
  if (!ctx.project.current()) {
    ctx.notifications.toast({ kind: 'warning', title: 'Open a project first' })
    return
  }
  const config = await ctx.data.ship.configGet().catch(() => null)
  if (!config) {
    const open = { label: 'Open Ship', command: 'ship/open' }
    ctx.notifications.toast({
      kind: 'warning',
      title: 'No ship pipeline',
      body: 'Configure one in the Ship tool first.',
      // Rich hosts (API 1.14) get both ways to set it up; older ones the single button.
      ...(ctx.api.has('notifications.dismissToast')
        ? { actions: [{ ...open, icon: 'ship', primary: true }, { label: 'Set up with an agent', command: 'ship/configure', icon: 'terminal' }] }
        : { action: open }),
    })
    return
  }
  await openShip(ctx)
  const run = await shipModel(ctx).run(config.versionFiles.length > 0 ? 'patch' : 'deploy', { dryRun: true })
  if (run)
    ctx.notifications.toast({
      kind: 'info',
      icon: 'ship',
      title: `Dry run: ${run.phases.length} phases`,
      subtitle: `v${run.version} · nothing was changed`,
      // Older hosts show no subtitle: the version goes in the body there.
      body: ctx.api.has('notifications.dismissToast') ? undefined : `v${run.version}`,
    })
}

async function searchRuns(query: string, ctx: PluginContext): Promise<PaletteItem[]> {
  if (!ctx.project.current()) return []
  const q = query.trim().toLowerCase().replace(/^v/, '')
  const res = await ctx.data.ship.runs()
  return res.items
    .filter((r) => !r.dryRun && [r.version, r.status, r.mode].some((f) => f.toLowerCase().includes(q)))
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 10)
    .map((r) => ({
      id: r.id,
      title: `Ship run v${r.version}`,
      subtitle: `${r.status.replace('_', ' ')} · ${r.mode} · ${new Date(r.startedAt).toLocaleString()}`,
      keywords: ['ship', 'release', r.version, r.status, r.mode],
      run: async () => {
        shipModel(ctx).enterReplay(r)
        await openShip(ctx)
      },
    }))
}

export default definePlugin({
  tiles: {
    // The `.qf-ship` wrapper is the style scope of this plugin's Tailwind build.
    ship: (props: TileProps) => (
      <div className="qf-ship">
        <ShipTile {...props} />
      </div>
    ),
  },
  commands: {
    open: (ctx) => openShip(ctx),
    'dry-run': (ctx) => dryRun(ctx),
    configure: (ctx) => launchSetupShip(ctx),
  },
  paletteProviders: { 'ship-runs': { search: searchRuns } },
})
