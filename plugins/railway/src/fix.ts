/** "Fix with agent": start a coding agent in the current project with the failed deploy's logs. */
import type { PluginContext } from '@quadflow/plugin-api'
import { railway } from './api'
import { fixPrompt } from './model'
import type { Deployment } from './types'

export async function fixWithAgent(
  ctx: PluginContext,
  o: { projectName: string; serviceName: string; environmentName: string; deployment: Deployment },
): Promise<void> {
  if (!ctx.project.current()) throw new Error('Open the QuadFlow project of this service first: the agent starts in it.')
  const api = railway(ctx)
  const [buildLogs, deployLogs] = await Promise.all([
    api.buildLogs(o.deployment.id, { limit: 300 }).catch(() => []),
    o.deployment.status === 'CRASHED' ? api.deploymentLogs(o.deployment.id, { limit: 300 }).catch(() => []) : Promise.resolve([]),
  ])
  await ctx.agents.launch({
    providerId: 'default',
    prompt: fixPrompt({ ...o, buildLogs, deployLogs }),
    roleLabel: `Fix ${o.serviceName} deploy`,
  })
}
