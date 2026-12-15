/** The transcript items. Rendering area (rows, cards, grouping, virtualization). */
import type { ChatItem } from '../parse'
import { Item } from './Item'

export function ChatList({ items, cwd }: { items: ChatItem[]; cwd: string }) {
  return (
    <>
      {items.map((it) => (
        <Item key={it.id} item={it} cwd={cwd} />
      ))}
    </>
  )
}
