/** Where the Railway tile is: saved in the tile's `instance.state`, requested by commands. */
import { create } from 'zustand'
import type { PluginContext } from '@quadflow/plugin-api'

export type ServiceTab = 'deployments' | 'logs' | 'variables' | 'domains' | 'metrics' | 'settings'
export type LogKind = 'deploy' | 'build' | 'http'

export type Route =
  | { view: 'overview' }
  | { view: 'account' }
  | { view: 'project'; projectId: string; environmentId?: string }
  | { view: 'service'; projectId: string; environmentId: string; serviceId: string; tab?: ServiceTab; deploymentId?: string; logKind?: LogKind }

export function isRoute(v: unknown): v is Route {
  const r = v as Route | null
  return !!r && typeof r === 'object' && ['overview', 'account', 'project', 'service'].includes(r.view)
}

/** A route a command asked for; an open tile takes it (and clears it). */
export const useNavRequest = create<{ request: Route | null }>(() => ({ request: null }))

/** Show `route` in the Railway tile, opening the tile when none is open. */
export async function openAt(ctx: PluginContext, route: Route): Promise<void> {
  useNavRequest.setState({ request: route })
  await ctx.ui.openTile('railway', { state: { route } as never })
}
