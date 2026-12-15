import type { ReactNode } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { ChatSettingsContext, useChatLook } from './useChatLook'

/**
 * Applies the appearance settings to a subtree that renders its own `.qf-ac` root (the session
 * browser): a `display: contents` wrapper carries the CSS variables and `data-ac-*` switches,
 * which the subtree inherits.
 */
export function ChatLookRoot({ ctx, children }: { ctx: PluginContext; children: ReactNode }) {
  const look = useChatLook(ctx)
  return (
    <div className="qf-ac-look" style={{ ...look.style, display: 'contents' }} {...look.attrs}>
      <ChatSettingsContext.Provider value={look.settings}>{children}</ChatSettingsContext.Provider>
    </div>
  )
}
