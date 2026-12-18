/** Shared pieces of the plugin's toasts: one card per deploy, buttons that open the right place. */
import type { PluginContext, ToastActionInput, ToastInput } from '@quadflow/plugin-api'
import type { LogKind, ServiceTab } from './nav'

/** One toast per service deploy: started → live / failed update the same card. */
export function deployToastId(serviceId: string, environmentId: string): string {
  return `deploy:${serviceId}:${environmentId}`
}

export interface ServiceRef {
  projectId: string
  environmentId: string
  serviceId: string
}

/** A button that shows a service in the Railway tile (`railway/open-at`). */
export function openServiceAction(
  label: string,
  s: ServiceRef,
  o: { tab?: ServiceTab; deploymentId?: string; logKind?: LogKind; icon?: string; primary?: boolean } = {},
): ToastActionInput {
  const route: Record<string, string> = { view: 'service', projectId: s.projectId, environmentId: s.environmentId, serviceId: s.serviceId }
  if (o.tab) route.tab = o.tab
  if (o.deploymentId) route.deploymentId = o.deploymentId
  if (o.logKind) route.logKind = o.logKind
  return { label, command: 'railway/open-at', args: { route }, icon: o.icon, primary: o.primary }
}

/** "Fix with agent" for one failed service (`railway/fix-failing` with its ids). */
export function fixAction(s: ServiceRef): ToastActionInput {
  return { label: 'Fix with agent', command: 'railway/fix-failing', args: { projectId: s.projectId, environmentId: s.environmentId, serviceId: s.serviceId }, icon: 'terminal' }
}

/** Buttons for this host: `actions` (API 1.14), else the primary one as the old single `action`. */
export function buttons(ctx: PluginContext, actions: ToastActionInput[]): Pick<ToastInput, 'action' | 'actions'> {
  if (ctx.api.has('notifications.dismissToast')) return { actions }
  const main = actions.find((a) => a.primary) ?? actions[0]
  return main ? { action: { label: main.label, command: main.command, args: main.args } } : {}
}
