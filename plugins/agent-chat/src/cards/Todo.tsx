import { memo, useMemo } from 'react'
import { parseTodos } from '../rows/toolData'
import type { ToolCardProps } from './index'
import { useTasks } from './Tasks'

const ICON = { pending: '○', in_progress: '◐', completed: '●' } as const

/**
 * TodoWrite: the todo list as a checklist with statuses. In the main timeline only the latest one
 * is a full card; earlier updates are one compact line each.
 */
export const TodoCard = memo(function TodoCard({ item }: ToolCardProps) {
  const todos = useMemo(() => parseTodos(item.input), [item.input])
  const { latestTodoId } = useTasks()
  const done = todos.filter((t) => t.status === 'completed').length
  const active = todos.find((t) => t.status === 'in_progress')
  if (latestTodoId && latestTodoId !== item.id) {
    return (
      <div className="qf-ac__taskrow" data-kind="tool" data-tool={item.name}>
        <span className="qf-ac__taskrowicon" aria-hidden>
          ≡
        </span>
        <span className="qf-ac__taskrowtext">
          Updated todos · {done}/{todos.length} done{active ? ` · ${active.activeForm || active.content}` : ''}
        </span>
      </div>
    )
  }
  return (
    <div className="qf-ac__card qf-ac__card--todo" data-kind="tool" data-tool={item.name}>
      <div className="qf-ac__cardhead">
        <span className="qf-ac__cardtitle">Todos</span>
        <span className="qf-ac__cardsub">
          {done}/{todos.length} done{active ? ` · ${active.activeForm || active.content}` : ''}
        </span>
        <span className="qf-ac__progress" aria-hidden>
          <span style={{ width: `${todos.length ? (done / todos.length) * 100 : 0}%` }} />
        </span>
      </div>
      <ul className="qf-ac__todos">
        {todos.map((t, i) => (
          <li key={i} className={`qf-ac__todo qf-ac__todo--${t.status}`}>
            <span className="qf-ac__todoicon" aria-label={t.status.replace('_', ' ')}>
              {ICON[t.status]}
            </span>
            <span className="qf-ac__todotext">{t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content}</span>
          </li>
        ))}
      </ul>
    </div>
  )
})
