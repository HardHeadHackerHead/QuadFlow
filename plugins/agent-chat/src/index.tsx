/**
 * Agent Chat (plugin API 1.5): a terminal view that shows the agent session running in the
 * terminal as a chat. See README.md.
 */
import { definePlugin } from '@quadflow/plugin-api'
import ChatView from './ChatView'
import './styles/base.css'
import './styles/rows.css'
import './styles/interaction.css'
import './styles/composer.css'
import './styles/wave2.css'
import './styles/show.css'
import './styles/subagents.css'
import './styles/timeline.css'

export default definePlugin({
  tiles: { chat: ChatView },
})
