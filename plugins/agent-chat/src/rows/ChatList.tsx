/** The transcript items as rows: consecutive tool calls grouped into "work" rows. */
import type { ChatItem } from '../parse'
import { groupItems } from './group'
import { Item } from './Item'
import { Work } from './Work'

export function ChatList({ items, cwd }: { items: ChatItem[]; cwd: string }) {
  // Grouped on every render, not memoized by `items`: the session's transcript array is mutated in
  // place (appends, tool results), so its identity does not change. Grouping is one O(n) pass;
  // the rows themselves are memoized by item identity.
  const rows = groupItems(items)
  return (
    <>
      {rows.map((r) => (r.kind === 'work' ? <Work key={r.id} items={r.items} tools={r.tools} cwd={cwd} /> : <Item key={r.id} item={r.item} cwd={cwd} />))}
    </>
  )
}
