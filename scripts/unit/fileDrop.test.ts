// node --test --experimental-strip-types "scripts/unit/*.test.ts"  (part of npm run check)
// Native file drops (src/lib/fileDrop.ts): hit-testing the tile under the cursor, terminal path quoting.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  physicalToCss,
  quoteTerminalPath,
  resolveDropTarget,
  sameDropTarget,
  terminalTextForPaths,
  type DropElement,
} from '../../src/lib/fileDrop.ts'

/** A tiny fake DOM: `closest` matches `[attr]` selectors up the parent chain. */
class El implements DropElement {
  attrs: Record<string, string>
  parent: El | null
  constructor(attrs: Record<string, string> = {}, parent: El | null = null) {
    this.attrs = attrs
    this.parent = parent
  }
  getAttribute(name: string): string | null {
    return name in this.attrs ? this.attrs[name] : null
  }
  closest(selector: string): El | null {
    if (!/^(\[[\w-]+\])+$/.test(selector)) throw new Error(`unsupported selector ${selector}`)
    const names = [...selector.matchAll(/\[([\w-]+)\]/g)].map((m) => m[1])
    for (let e: El | null = this; e; e = e.parent) if (names.every((n) => n in e!.attrs)) return e
    return null
  }
}

const listens = (ids: string[]) => (id: string) => ids.includes(id)

test('a tool tile of a listening plugin is a plugin target', () => {
  const tile = new El({ 'data-plugin-id': 'acme.chat', 'data-plugin-instance': 'inst-1' }, new El({ 'data-tool-id': 'tool:1' }))
  const hit = new El({}, new El({}, tile))
  const t = resolveDropTarget(hit, listens(['acme.chat']))
  assert.deepEqual(t, { kind: 'plugin', pluginId: 'acme.chat', instanceId: 'inst-1', el: tile })
})

test('a sandboxed tile: the hit iframe carries only data-plugin-instance; its host div is the target', () => {
  const host = new El({ 'data-plugin-id': 'acme.box', 'data-plugin-instance': 'inst-2', 'data-plugin-isolation': 'sandboxed' })
  const iframe = new El({ 'data-plugin-instance': 'inst-2' }, new El({}, host))
  assert.deepEqual(resolveDropTarget(iframe, listens(['acme.box'])), { kind: 'plugin', pluginId: 'acme.box', instanceId: 'inst-2', el: host })
})

test('a tool tile of a plugin that does not listen ignores drops', () => {
  const tile = new El({ 'data-plugin-id': 'acme.chat', 'data-plugin-instance': 'inst-1' })
  assert.equal(resolveDropTarget(new El({}, tile), listens([])), null)
})

test('a terminal view carries its terminal id; without a listener the terminal takes the drop', () => {
  const termTile = new El({ 'data-qf-terminal-tile': 't-42' })
  const viewWrap = new El({ 'data-terminal-view': 'acme.chat/chat' }, termTile)
  const view = new El({ 'data-plugin-id': 'acme.chat', 'data-plugin-instance': 'tview:t-42:acme.chat/chat' }, viewWrap)
  const hit = new El({}, view)
  assert.deepEqual(resolveDropTarget(hit, listens(['acme.chat'])), {
    kind: 'plugin',
    pluginId: 'acme.chat',
    instanceId: 'tview:t-42:acme.chat/chat',
    terminalId: 't-42',
    el: view,
  })
  assert.deepEqual(resolveDropTarget(hit, listens([])), { kind: 'terminal', terminalId: 't-42', el: termTile })
})

test('the terminal pane of a tile (also split next to a view) is a terminal target', () => {
  const termTile = new El({ 'data-qf-terminal-tile': 't-1' })
  const pane = new El({ 'data-terminal-pane': '' }, termTile)
  const xterm = new El({ 'data-qf-terminal': 't-1' }, pane)
  const hit = new El({ class: 'xterm-screen' }, xterm)
  assert.deepEqual(resolveDropTarget(hit, listens(['acme.chat'])), { kind: 'terminal', terminalId: 't-1', el: termTile })
})

test('a terminal in a floating window (no tile wrapper) is a terminal target', () => {
  const xterm = new El({ 'data-qf-terminal': 't-9' })
  assert.deepEqual(resolveDropTarget(new El({}, xterm), listens([])), { kind: 'terminal', terminalId: 't-9', el: xterm })
})

test('the toolbar of a terminal tile still targets the terminal; empty space targets nothing', () => {
  const termTile = new El({ 'data-qf-terminal-tile': 't-1' })
  assert.deepEqual(resolveDropTarget(new El({}, termTile), listens([])), { kind: 'terminal', terminalId: 't-1', el: termTile })
  assert.equal(resolveDropTarget(new El({}, new El()), listens([])), null)
  assert.equal(resolveDropTarget(null, listens([])), null)
})

test('sameDropTarget compares kind, ids and element', () => {
  const a = new El()
  assert.ok(sameDropTarget(null, null))
  assert.ok(!sameDropTarget(null, { kind: 'terminal', terminalId: 'x', el: a }))
  assert.ok(sameDropTarget({ kind: 'terminal', terminalId: 'x', el: a }, { kind: 'terminal', terminalId: 'x', el: a }))
  assert.ok(!sameDropTarget({ kind: 'terminal', terminalId: 'x', el: a }, { kind: 'plugin', pluginId: 'p', instanceId: 'x', el: a }))
  assert.ok(!sameDropTarget({ kind: 'plugin', pluginId: 'p', instanceId: 'i', el: a }, { kind: 'plugin', pluginId: 'p', instanceId: 'j', el: a }))
})

test('paths are quoted only when they need it', () => {
  assert.equal(quoteTerminalPath('C:\\Users\\me\\notes.md'), 'C:\\Users\\me\\notes.md')
  assert.equal(quoteTerminalPath('/home/me/a.png'), '/home/me/a.png')
  assert.equal(quoteTerminalPath('C:\\Users\\me\\My Docs\\a.md'), '"C:\\Users\\me\\My Docs\\a.md"')
  assert.equal(quoteTerminalPath('C:\\Quads Lab (old)\\x'), '"C:\\Quads Lab (old)\\x"')
  assert.equal(quoteTerminalPath('/tmp/a&b'), '"/tmp/a&b"')
  assert.equal(quoteTerminalPath('/tmp/say "hi"'), '"/tmp/say \\"hi\\""')
})

test('terminal text: quoted, space-separated, trailing space; nothing for no paths', () => {
  assert.equal(terminalTextForPaths(['C:\\a.md', 'C:\\My Files\\b.png']), 'C:\\a.md "C:\\My Files\\b.png" ')
  assert.equal(terminalTextForPaths([]), '')
  assert.equal(terminalTextForPaths(['']), '')
})

test('ui.onFileDrop crosses the sandbox boundary as a subscription', async () => {
  const { RPC_METHODS, TRUSTED_ONLY_METHODS, FRAME_LOCAL_METHODS } = await import('../../packages/plugin-api/src/rpc/protocol.ts')
  assert.equal(RPC_METHODS['ui.onFileDrop'], 'sub')
  assert.ok(!(TRUSTED_ONLY_METHODS as readonly string[]).includes('ui.onFileDrop'))
  assert.ok(!(FRAME_LOCAL_METHODS as readonly string[]).includes('ui.onFileDrop'))
})

test('physical drag positions become CSS px', () => {
  assert.deepEqual(physicalToCss({ x: 300, y: 150 }, 1.5), { x: 200, y: 100 })
  assert.deepEqual(physicalToCss({ x: 10, y: 20 }, 0), { x: 10, y: 20 })
})
