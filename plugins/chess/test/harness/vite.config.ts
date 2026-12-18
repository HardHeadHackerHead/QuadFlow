// Builds the layout harness: the real Chess tile on fake game data, one IIFE file (see shoot.mjs).
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = fileURLToPath(new URL('.', import.meta.url))
export default defineConfig({
  root: here,
  logLevel: 'warn',
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: `${here}/out`,
    emptyOutDir: true,
    assetsInlineLimit: 1024 * 1024,
    cssCodeSplit: false,
    lib: { entry: `${here}/main.tsx`, formats: ['iife'], name: 'harness', fileName: () => 'harness.js' },
  },
})
