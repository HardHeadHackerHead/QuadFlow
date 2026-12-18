import type { PaneHeaderMode } from '../../lib/paneLayout'
import { TopLayer } from '../common/TopLayer'

export const HEADER_CHOICES: { mode: PaneHeaderMode; label: string; hint: string }[] = [
  { mode: 'always', label: 'Always show', hint: 'The bar stays at the top' },
  { mode: 'auto', label: 'Hide when not focused', hint: 'Comes back when you click into the pane' },
  { mode: 'overlay', label: 'Show on hover', hint: 'Appears when the mouse nears the top edge' },
]

const LABEL: Record<PaneHeaderMode, string> = { always: 'Always show', auto: 'Hide when not focused', overlay: 'Show on hover' }

interface Props {
  at: { x: number; y: number }
  /** "Chat", "Visualizer", "Terminal" — the kind of this pane. */
  kindLabel: string
  /** The user's choice for this pane, or null (follows the kind). */
  paneMode: PaneHeaderMode | null
  /** The user's choice for all panes of this kind, or null (plugin / app default). */
  kindMode: PaneHeaderMode | null
  /** What the kind gets without a choice: the plugin's mode, else the app-wide one. */
  kindDefault: PaneHeaderMode
  onPane(mode: PaneHeaderMode | null): void
  onKind(mode: PaneHeaderMode | null): void
  onClose(): void
}

/** Right-click menu of a pane header: how this pane's — or every pane of its kind's — header bar shows. */
export function HeaderModeMenu({ at, kindLabel, paneMode, kindMode, kindDefault, onPane, onKind, onClose }: Props) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  const kindEffective = kindMode ?? kindDefault
  const item = (key: string, on: boolean, label: React.ReactNode, hint: string | null, click: () => void) => (
    <button
      key={key}
      role="menuitemradio"
      aria-checked={on}
      onClick={click}
      className="w-full text-left px-3 py-1 hover:bg-vibe-border/50 flex items-start gap-2"
    >
      <span aria-hidden className={`mt-0.5 w-3 text-xs ${on ? 'text-teal-400' : 'text-transparent'}`}>✓</span>
      <span className="flex flex-col">
        <span className="text-sm text-vibe-text">{label}</span>
        {hint && <span className="text-[11px] text-vibe-muted">{hint}</span>}
      </span>
    </button>
  )
  return (
    <TopLayer>
      <div
        className="fixed inset-0 z-[1000]"
        onMouseDown={stop}
        onClick={(e) => { e.stopPropagation(); onClose() }}
        onContextMenu={(e) => { e.preventDefault(); onClose() }}
      />
      <div
        role="menu"
        data-qf-menu
        aria-label="Header bar"
        className="fixed z-[1001] w-[290px] bg-vibe-surface border border-vibe-border rounded-lg shadow-xl py-1 cursor-default"
        style={{ left: Math.min(at.x, window.innerWidth - 300), top: Math.min(at.y, window.innerHeight - 330) }}
        onMouseDown={stop}
        onClick={stop}
      >
        <div className="px-3 pt-1 pb-0.5 text-[10px] font-semibold text-vibe-muted uppercase tracking-wider">This pane's header</div>
        {item('pane-follow', paneMode === null, <>Same as all {kindLabel} panes</>, LABEL[kindEffective], () => onPane(null))}
        {HEADER_CHOICES.map((c) => item(`pane-${c.mode}`, paneMode === c.mode, c.label, null, () => onPane(c.mode)))}

        <div className="my-1 border-t border-vibe-border" />
        <div className="px-3 pt-1 pb-0.5 text-[10px] font-semibold text-vibe-muted uppercase tracking-wider">All {kindLabel} panes</div>
        {HEADER_CHOICES.map((c) => item(`kind-${c.mode}`, kindMode === c.mode, c.label, null, () => onKind(c.mode)))}
        {item('kind-default', kindMode === null, 'Default', LABEL[kindDefault], () => onKind(null))}
      </div>
    </TopLayer>
  )
}
