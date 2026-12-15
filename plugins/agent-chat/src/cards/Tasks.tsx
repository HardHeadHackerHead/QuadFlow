/**
 * Claude Code's task list: the latest task call shows the whole list as a live card ("Tasks 3/7");
 * every earlier call is a compact one-line row ("Created #3 · Write the tests", "#3 → done").
 * Without the timeline's model (a subagent's thread) a call shows its own change only.
 */
import { createContext, memo, useContext } from 'react'
import type { ToolCardProps } from './index'
import { EMPTY_TASKS, taskChange, type TaskEntry, type TaskModel } from './taskModel'

export const TasksContext = createContext<TaskModel>(EMPTY_TASKS)
export const useTasks = () => useContext(TasksContext)

const ICON = { pending: '○', in_progress: '◐', completed: '●' } as const
const STATUS_WORD = { pending: 'to do', in_progress: 'in progress', completed: 'done', deleted: 'deleted' } as const

export const TaskCard = memo(function TaskCard({ item }: ToolCardProps) {
  const model = useTasks()
  const list = model.after.get(item.id)
  if (item.id === model.latestId && list) return <TaskListCard item={item} tasks={list} />
  return <TaskRow item={item} list={list} />
})

function TaskListCard({ item, tasks }: { item: ToolCardProps['item']; tasks: TaskEntry[] }) {
  const done = tasks.filter((t) => t.status === 'completed').length
  const active = tasks.find((t) => t.status === 'in_progress')
  return (
    <div className="qf-ac__card qf-ac__card--todo qf-ac__card--tasks" data-kind="tool" data-tool={item.name} data-testid="agent-chat-tasks">
      <div className="qf-ac__cardhead">
        <span className="qf-ac__cardtitle">Tasks</span>
        <span className="qf-ac__cardsub">
          {done}/{tasks.length} done{active ? ` · ${active.activeForm || active.subject}` : ''}
        </span>
        <span className="qf-ac__progress" aria-hidden>
          <span style={{ width: `${tasks.length ? (done / tasks.length) * 100 : 0}%` }} />
        </span>
      </div>
      {tasks.length === 0 ? (
        <p className="qf-ac__tasksempty">No tasks.</p>
      ) : (
        <ul className="qf-ac__todos">
          {tasks.map((t) => (
            <li key={t.id} className={`qf-ac__todo qf-ac__todo--${t.status}`}>
              <span className="qf-ac__todoicon" aria-label={STATUS_WORD[t.status]}>
                {ICON[t.status]}
              </span>
              <span className="qf-ac__todotext">{t.status === 'in_progress' && t.activeForm ? t.activeForm : t.subject}</span>
              {t.blockedBy?.length ? <span className="qf-ac__taskmeta">blocked by {t.blockedBy.map((b) => `#${b}`).join(', ')}</span> : null}
              {t.owner ? <span className="qf-ac__taskmeta">{t.owner}</span> : null}
              <span className="qf-ac__taskid">#{t.id}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function TaskRow({ item, list }: { item: ToolCardProps['item']; list?: TaskEntry[] }) {
  const c = taskChange(item, list)
  const failed = item.result?.isError
  let text: string
  switch (c.kind) {
    case 'create':
      text = `Added task${c.id ? ` #${c.id}` : ''}${c.subject ? ` · ${c.subject}` : ''}`
      break
    case 'update':
      text = `Task${c.id ? ` #${c.id}` : ''}${c.status ? ` → ${STATUS_WORD[c.status]}` : ' updated'}${c.subject ? ` · ${c.subject}` : ''}`
      break
    case 'get':
      text = `Read task${c.id ? ` #${c.id}` : ''}`
      break
    default:
      text = list ? `Listed tasks · ${list.filter((t) => t.status === 'completed').length}/${list.length} done` : 'Listed tasks'
  }
  return (
    <div className={`qf-ac__taskrow${failed ? ' qf-ac__taskrow--error' : ''}${c.status === 'completed' ? ' qf-ac__taskrow--done' : ''}`} data-kind="tool" data-tool={item.name}>
      <span className="qf-ac__taskrowicon" aria-hidden>
        {c.kind === 'update' && c.status ? (c.status === 'deleted' ? '×' : ICON[c.status]) : c.kind === 'create' ? '+' : '≡'}
      </span>
      <span className="qf-ac__taskrowtext">{text}</span>
      {failed && <span className="qf-ac__taskmeta">failed</span>}
      {!item.result && <span className="qf-ac__taskmeta">…</span>}
    </div>
  )
}
