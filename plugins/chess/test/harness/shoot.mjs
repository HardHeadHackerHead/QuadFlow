// Screenshot the Chess tile in every game state at every tile size (headless Edge or Chrome).
//   node test/harness/shoot.mjs <outDir> [state,state,…] [WxH,WxH,…]
// Builds the harness (vite), writes one self-contained HTML file, then one PNG per combination:
// <outDir>/<state>__<W>x<H>.png (the tile is the top-left W×H of the image; sheet.py crops it).
// Nothing here touches QuadFlow or its data.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const outDir = process.argv[2]
if (!outDir) throw new Error('usage: node shoot.mjs <outDir> [states] [sizes]')
mkdirSync(outDir, { recursive: true })

const STATES = (process.argv[3] ?? 'fresh,mid,thinking,won,agent-waiting,agent-mid,agent-left,agent-over,mid:settings,agent-mid:opponents,agent-mid:edit,mid:review').split(',')
const SIZES = (process.argv[4] ?? '1000x640,1500x640,950x1240,620x1000,760x420,480x720,420x420').split(',')

// Run vite's own entry with this node (no shell: the path may contain spaces).
const vite = join(here, '../../../../node_modules/vite/bin/vite.js')
execFileSync(process.execPath, [vite, 'build', '--config', join(here, 'vite.config.ts')], { stdio: ['ignore', 'ignore', 'inherit'] })
const out = join(here, 'out')
const js = readFileSync(join(out, 'harness.js'), 'utf8')
const cssFile = readdirSync(out).find((f) => f.endsWith('.css'))
const css = cssFile ? readFileSync(join(out, cssFile), 'utf8') : ''
const tokens =
  ':root{--qf-bg:18 18 26;--qf-bg-elevated:30 30 40;--qf-surface:24 24 34;--qf-border:55 55 70;--qf-border-strong:80 80 100;' +
  '--qf-text:226 232 240;--qf-text-muted:148 163 184;--qf-primary:34 197 94;--qf-primary-hover:22 163 74;--qf-on-primary:0 0 0;' +
  '--qf-success:34 197 94;--qf-error:239 68 68;--qf-warning:234 179 8;--qf-font-sans:system-ui,sans-serif;--qf-font-mono:ui-monospace,monospace}' +
  'html,body{margin:0;background:#2a2a33}#root{background:rgb(var(--qf-bg));position:relative;overflow:hidden}'
const page = join(outDir, 'harness.html')
writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>${tokens}${css}</style></head><body><div id="root"></div><script>${js.replace(/<\/script/g, '<\\/script')}</script></body></html>`)

const browser = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(existsSync)
if (!browser) throw new Error('needs Edge or Chrome')

for (const spec of STATES) {
  const [state, then] = spec.split(':')
  for (const size of SIZES) {
    const [w, h] = size.split('x')
    const url = `${pathToFileURL(page).href}?state=${state}${then ? `&then=${then}` : ''}&w=${w}&h=${h}`
    const png = join(outDir, `${state}${then ? `-${then}` : ''}__${size}.png`)
    execFileSync(browser, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${join(outDir, '.profile')}`, `--window-size=${Math.max(+w, 800)},${Math.max(+h, 600)}`, '--virtual-time-budget=2500',
      `--screenshot=${png}`, url,
    ], { stdio: 'ignore' })
  }
}
console.log(`shot ${STATES.length * SIZES.length} images into ${outDir}`)
