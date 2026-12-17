/**
 * Agent Chat (plugin API 1.5): a terminal view that shows the agent session running in the
 * terminal as a chat. See README.md.
 */
import { definePlugin } from '@quadflow/plugin-api'
import ChatView from './ChatView'
import PageTile from './show/PageTile'
import GalleryTile from './gallery/GalleryTile'
import { requestFocus } from './show/answers'
import { openGallery } from './show/popout'
import './styles/base.css'
import './styles/rows.css'
import './styles/interaction.css'
import './styles/composer.css'
import './styles/wave2.css'
import './styles/show.css'
import './styles/subagents.css'
import './styles/timeline.css'
import './styles/gallery.css'
import './styles/pip.css'

export default definePlugin({
  tiles: { chat: ChatView, page: PageTile, gallery: GalleryTile },
  commands: {
    // Run by the shell's "Go there" (project attention item the `show answer --wait` command sets):
    // the page's card scrolls into view once the project's chat shows it.
    'reveal-page': (_ctx, args) => {
      const id = (args as { id?: unknown } | null)?.id
      if (typeof id === 'string') requestFocus(id)
    },
    'open-gallery': (ctx) => openGallery(ctx),
  },
})
