/**
 * Rich cards for particular tools (TodoWrite, ExitPlanMode, AskUserQuestion, …), by tool name.
 * A card replaces the generic tool row.
 */
import type { ComponentType } from 'react'
import type { ChatItem } from '../parse'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>
export interface ToolCardProps {
  item: ToolItem
  cwd: string
}

export const toolCards: Record<string, ComponentType<ToolCardProps>> = {}
