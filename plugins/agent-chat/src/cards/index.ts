/**
 * Rich cards for particular tools (TodoWrite, ExitPlanMode, AskUserQuestion, Agent), by tool name.
 * A card replaces the generic tool row. Tools with a card are never folded into a "work" group
 * (`STANDALONE_TOOLS` in rows/group.ts).
 */
import type { ComponentType } from 'react'
import type { ChatItem } from '../parse'
import { AgentCard } from './Agent'
import { AskCard } from './Ask'
import { PlanCard } from './Plan'
import { TodoCard } from './Todo'
import { TaskCard } from './Tasks'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>
export interface ToolCardProps {
  item: ToolItem
  cwd: string
}

export const toolCards: Record<string, ComponentType<ToolCardProps>> = {
  TodoWrite: TodoCard,
  ExitPlanMode: PlanCard,
  AskUserQuestion: AskCard,
  Agent: AgentCard,
  Task: AgentCard,
  /** Codex subagents. */
  spawn_agent: AgentCard,
  /** Claude Code's task list (replaces TodoWrite on most models). */
  TaskCreate: TaskCard,
  TaskUpdate: TaskCard,
  TaskList: TaskCard,
  TaskGet: TaskCard,
}
