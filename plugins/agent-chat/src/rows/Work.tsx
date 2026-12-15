import { memo, useMemo, useState } from 'react'
import type { ChatItem } from '../parse'
import { sameItems, summarizeWork, workState, type ToolItem } from './group'
import { Images } from './Images'
import { Item } from './Item'
import { useChatSettings } from '../settings/useChatLook'
import { useRevealed } from './reveal'
import { ShellTimer } from './Tool'

/** A run of tool calls as one row: summary + status; expands to the individual tool rows. */
export const Work = memo(
  function Work({ items, tools, cwd }: { items: ChatItem[]; tools: ToolItem[]; cwd: string }) {
    const { toolCalls } = useChatSettings()
    const [own, setOpen] = useState(toolCalls === 'expanded')
    const revealed = useRevealed(useMemo(() => items.map((i) => i.id), [items]))
    const open = own || revealed
    const summary = useMemo(() => summarizeWork(tools), [tools])
    const { state, errors } = workState(tools)
    const images = useMemo(() => tools.flatMap((t) => t.result?.images ?? []), [tools])
    const current = state === 'running' ? tools.find((t) => !t.result) : undefined
    return (
      <div className={`qf-ac__work qf-ac__tool--${state}`} data-kind="work">
        <button className="qf-ac__workhead" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="qf-ac__tooldot" aria-hidden />
          <span className="qf-ac__worksum">{summary}</span>
          <span className="qf-ac__workmeta">
            {current ? `running ${current.name}…` : errors ? `${errors} failed` : `${tools.length} steps`}
          </span>
          {current && <ShellTimer item={current} />}
          <span className="qf-ac__chev" aria-hidden>
            {open ? '▾' : '▸'}
          </span>
        </button>
        {open ? (
          <div className="qf-ac__workbody">
            {items.map((it) => (
              <Item key={it.id} item={it} cwd={cwd} />
            ))}
          </div>
        ) : (
          images.length > 0 && <Images urls={images} />
        )}
      </div>
    )
  },
  (a, b) => a.cwd === b.cwd && sameItems(a.items, b.items),
)
