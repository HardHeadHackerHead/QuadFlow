// Bundles the visual harness into one self-contained HTML page.
// usage: [BANNER=0] node test/visual/build.mjs <feed.json> <out.html> [WxH:tab ...]
import { build } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const [feedPath, out, ...specs] = process.argv.slice(2)
const sizes = (specs.length ? specs : ['1200x760:lyrics', '900x600:lyrics', '760x460:queue', '420x820:lyrics', '420x520:queue']).map((s) => {
  const [wh, tab = 'lyrics'] = s.split(':')
  const [w, h] = wh.split('x').map(Number)
  return [w, h, tab]
})
const res = await build({
  entryPoints: [join(here, 'harness.tsx')],
  bundle: true,
  write: false,
  format: 'iife',
  outdir: 'out',
  jsx: 'automatic',
  define: { FEED: readFileSync(feedPath, 'utf8'), SIZES: JSON.stringify(sizes), 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
})
const js = res.outputFiles.find((f) => f.path.endsWith('.js')).text
const css = res.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? ''
writeFileSync(
  out,
  `<!doctype html><meta charset=utf-8><title>Music layouts</title><style>body{margin:8px;background:#0b0b0e;color:#999;font:12px sans-serif}#grid{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:4px}${css}</style><div id=grid></div><script>window.BANNER=${process.env.BANNER !== '0'}</script><script>${js.replace(/<\/script/g, '<\/script')}</script>`,
)
console.log(out)
