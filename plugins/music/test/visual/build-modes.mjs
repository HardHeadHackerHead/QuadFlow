// usage: node test/visual/build-modes.mjs <cover-data-url-file> <out.html> [frames] [modeId ...]
import { build } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const [coverFile, out, frames = '150', ...only] = process.argv.slice(2)
const res = await build({
  entryPoints: [join(here, 'modes.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  define: { COVER: JSON.stringify(readFileSync(coverFile, 'utf8').trim()), FRAMES: String(Number(frames)), ONLY: JSON.stringify(only) },
  logLevel: 'warning',
})
writeFileSync(
  out,
  `<!doctype html><meta charset=utf-8><title>Visualizer modes</title><style>body{margin:6px;background:#0b0b0e;color:#aaa;font:12px sans-serif}#g{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}figure{margin:0}canvas{width:100%;display:block;border-radius:6px}figcaption{margin-top:3px}</style><div id=g></div><script>${res.outputFiles[0].text.replace(/<\/script/g, '<\/script')}</script>`,
)
console.log(out)
