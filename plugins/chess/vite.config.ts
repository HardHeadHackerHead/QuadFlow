/** Trusted-plugin build (plugin-system.md §15.1): see @quadflow/plugin-build. */
import { fileURLToPath } from 'node:url'
import { defineQuadflowPlugin } from '@quadflow/plugin-build'

export default defineQuadflowPlugin({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // Piece art (SVG, or PNG/WebP for photo-like sets) is inlined so the module stays one file.
  vite: { build: { assetsInlineLimit: 64 * 1024 } },
})
