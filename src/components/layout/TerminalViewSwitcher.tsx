/**
 * Terminal tile toolbar control for plugin terminal views (API 1.5): switch between
 * the terminal and the views that apply to it, and toggle "side by side".
 */
import PluginIcon from '../../plugins/PluginIcon'
import { terminalViewOf, updateTerminalView, useTerminalViews } from '../../plugins/terminalViews'
import type { TerminalState } from '../../types'

interface Props {
  terminal: TerminalState
}

const btn = (on: boolean) =>
  `p-1 rounded transition-colors ${on ? 'text-vibe-text bg-vibe-border/60' : 'text-vibe-muted hover:text-vibe-text hover:bg-vibe-border/50'}`

export default function TerminalViewSwitcher({ terminal }: Props) {
  const views = useTerminalViews(terminal.agent?.providerId)
  if (views.length === 0) return null
  const state = terminalViewOf(terminal)
  const current = state.view && views.some((v) => v.key === state.view) ? state.view : null
  const split = current !== null && state.layout === 'split'

  const pick = (e: React.MouseEvent, key: string | null) => {
    e.stopPropagation()
    updateTerminalView(terminal.id, { view: key })
  }

  return (
    <div className="flex items-center gap-0.5 mr-1 pr-1 border-r border-vibe-border" data-testid="terminal-view-switcher">
      <button
        onClick={(e) => pick(e, null)}
        className={btn(current === null)}
        title="Terminal"
        aria-pressed={current === null}
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 17l6-6-6-6M12 19h8" />
        </svg>
      </button>
      {views.map((v) => (
        <button
          key={v.key}
          onClick={(e) => pick(e, v.key)}
          className={btn(current === v.key)}
          title={v.view.title}
          aria-pressed={current === v.key}
          data-terminal-view-button={v.key}
        >
          <PluginIcon pluginId={v.pluginId} terminalViewId={v.view.id} size={14} />
        </button>
      ))}
      <button
        onClick={(e) => {
          e.stopPropagation()
          if (current === null) {
            // Side by side needs a view: use the first one.
            updateTerminalView(terminal.id, { view: views[0].key, layout: 'split' })
          } else {
            updateTerminalView(terminal.id, { layout: split ? 'replace' : 'split' })
          }
        }}
        className={btn(split)}
        title={split ? 'Show one at a time' : 'Side by side'}
        aria-pressed={split}
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <rect x="3" y="4" width="18" height="16" rx="2" strokeWidth={2} />
          <path strokeLinecap="round" strokeWidth={2} d="M12 4v16" />
        </svg>
      </button>
    </div>
  )
}
