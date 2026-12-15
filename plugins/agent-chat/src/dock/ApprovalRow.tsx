/**
 * Dock slot for an approval prompt on the terminal screen. PLACEHOLDER: the approvals work replaces
 * this with `src/approvals/ApprovalDock.tsx` (`ApprovalDock({ ctx, terminalId, transcript })`) at
 * the mount point in `ChatView.tsx`. Until then: the existing `PermissionCard`, shown while a tool
 * call waits for its result and the screen shows a prompt (what the old status bar did).
 */
import { useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../transcript'
import { pendingTurn } from '../interaction/activity'
import { PermissionCard } from '../interaction/PermissionCard'
import { useTerminalWatch } from '../interaction/terminal'

export function ApprovalRow({ ctx, terminalId, transcript }: { ctx: PluginContext; terminalId: string; transcript: Transcript }) {
  const { watch, state } = useTerminalWatch(ctx, terminalId)
  const [error, setError] = useState<string | null>(null)
  if (state.exited || !state.prompt || !watch || !pendingTurn(transcript.items).pendingTool) return null
  return (
    <div className="qf-ac__dockrow qf-ac__dockapproval" data-testid="agent-chat-approval">
      <PermissionCard
        prompt={state.prompt}
        onChoose={(key) => {
          setError(null)
          watch.choose(key).catch((e: unknown) => setError(`Could not write to the terminal: ${e instanceof Error ? e.message : String(e)}`))
        }}
      />
      {error && <div className="qf-ac__docknote qf-ac__docknote--error">{error}</div>}
    </div>
  )
}
