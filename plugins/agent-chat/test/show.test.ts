import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  fileStem,
  htmlTitle,
  isRenderId,
  isShowCommand,
  isShowTool,
  MAX_PAGE_BYTES,
  newRenderId,
  parseShowArgs,
  parseShowOutput,
  projectDataDirName,
  renderCandidates,
  renderRelPath,
  slugify,
  validatePage,
} from '../src/show/detect.ts'
import { bridgeScript, buildPageHtml, cssColor, DEFAULT_TOKENS, readMessage, SERIES, themeCss } from '../src/show/page.ts'
import { groupItems, type ToolItem } from '../src/rows/group.ts'

test('isShowCommand: the forms agents run', () => {
  for (const c of [
    'quadflow show chart.html',
    'quadflow show /tmp/x.html --title "Sizes"',
    'quadflow --json show x.html',
    'quadflow --project /p show x.html',
    'cd /repo && quadflow show x.html',
    'cat > x.html <<EOF\n<p>hi</p>\nEOF\nquadflow show x.html',
    'quadflow.exe show x.html',
    '& "C:\\Program Files\\QuadFlow\\quadflow.exe" show C:\\t\\x.html',
    '/usr/local/bin/quadflow show x.html',
    'quadflow-cli show x.html',
    '"$LOCALAPPDATA/QuadFlow/quadflow-tauri.exe" show x.html --json',
    'quadflow show --help',
    'quadflow --project "C:\\My Project" show x.html',
    "cat > x.html <<'EOF'\n<p>quadflow show inside</p>\nEOF\nquadflow show x.html",
  ]) assert.equal(isShowCommand(c), true, c)
  for (const c of [
    'quadflow issues list',
    'echo quadflow showcase',
    'quadflow showcase x',
    'git show HEAD',
    'myquadflow show x.html',
    'grep "quadflow" show.txt',
    // Only mentioned: in a heredoc body (a file being written) or a quoted string.
    "cat > t.test.ts <<'EOF'\nconst c = 'quadflow show chart.html'\nEOF\nnpm test",
    'git commit -m "docs: explain quadflow show"',
    "grep -n 'quadflow show' docs/show.md",
    // Reading an answer is not showing a page.
    'quadflow show answer 20261216-133524-hi9p-x --wait 300; echo "exit $?"',
    'quadflow --json show answer 20261216-133524-hi9p-x',
    'quadflow show result 20261216-133524-hi9p-x',
    'quadflow show kit dashboard',
  ]) assert.equal(isShowCommand(c), false, c)
})

test('isShowTool: Bash / PowerShell only', () => {
  const t = (name: string, command: unknown) => ({ kind: 'tool', name, input: { command } })
  assert.equal(isShowTool(t('Bash', 'quadflow show a.html')), true)
  assert.equal(isShowTool(t('PowerShell', 'quadflow show a.html')), true)
  assert.equal(isShowTool(t('Read', 'quadflow show a.html')), false)
  assert.equal(isShowTool(t('Bash', 42)), false)
  assert.equal(isShowTool({ kind: 'assistant' }), false)
})

test('render ids, slugs and paths', () => {
  assert.equal(slugify('Sales by Région (Q4)!'), 'sales-by-region-q4')
  assert.equal(slugify('???'), '')
  assert.equal(slugify('a'.repeat(60)).length, 40)
  const id = newRenderId('Sales by region', new Date(2026, 11, 15, 14, 30, 12), () => 0.5)
  assert.equal(id, '20261215-143012-iiii-sales-by-region')
  assert.ok(isRenderId(id))
  assert.ok(isRenderId(newRenderId('', new Date(2026, 0, 2, 3, 4, 5))))
  assert.equal(isRenderId('../../evil'), false)
  assert.equal(isRenderId('20261215-143012-iiii-../x'), false)
  assert.equal(renderRelPath(id), `renders/${id}.html`)
  assert.equal(projectDataDirName('dev'), '.quadflow-dev')
  assert.equal(projectDataDirName(undefined), '.quadflow')
  assert.equal(projectDataDirName('release'), '.quadflow')
})

test('parseShowArgs', () => {
  assert.deepEqual(parseShowArgs(['a.html']), { ok: true, args: { file: 'a.html', title: null, pin: false } })
  assert.deepEqual(parseShowArgs(['a.html', '--title', ' Two\nlines ']), { ok: true, args: { file: 'a.html', title: 'Two lines', pin: false } })
  assert.deepEqual(parseShowArgs(['--title=T', 'a.html']), { ok: true, args: { file: 'a.html', title: 'T', pin: false } })
  assert.deepEqual(parseShowArgs(['-t', 'T', '--', '-odd.html']), { ok: true, args: { file: '-odd.html', title: 'T', pin: false } })
  assert.deepEqual(parseShowArgs(['--help']), { ok: false, help: true })
  assert.equal((parseShowArgs([]) as { error: string }).error, 'missing <file.html>')
  assert.match((parseShowArgs(['a.html', 'b.html']) as { error: string }).error, /one file/)
  assert.match((parseShowArgs(['a.html', '--title']) as { error: string }).error, /needs a value/)
  assert.match((parseShowArgs(['--wat', 'a.html']) as { error: string }).error, /unknown option/)
})

test('validatePage / titles', () => {
  const enc = (s: string) => new TextEncoder().encode(s)
  assert.equal(validatePage('a.html', enc('<p>x</p>')), null)
  assert.equal(validatePage('A.HTM', enc('<p>x</p>')), null)
  assert.match(validatePage('a.txt', enc('x')) ?? '', /not an \.html/)
  assert.match(validatePage('out/shot.PNG', enc('x')) ?? '', /put its path on its own line in your reply/)
  assert.match(validatePage('a.html', enc('')) ?? '', /empty/)
  assert.match(validatePage('a.html', new Uint8Array([60, 0, 62])) ?? '', /not a text file/)
  assert.match(validatePage('a.html', new Uint8Array(MAX_PAGE_BYTES + 1).fill(32)) ?? '', /larger than 2 MB/)
  assert.equal(htmlTitle('<html><head><title> Q4 &amp; more </title>'), 'Q4 & more')
  assert.equal(htmlTitle('<p>none</p>'), null)
  assert.equal(fileStem('C:\\t\\chart.html'), 'chart')
  assert.equal(fileStem('/t/page.HTM'), 'page')
})

test('parseShowOutput: human and --json output', () => {
  const id = '20261215-143012-ab12-sizes'
  assert.deepEqual(parseShowOutput(`Shown in Agent Chat: Sizes (by package) (${id})\nFile: C:\\p\\.quadflow\\local\\plugins\\agent-chat\\renders\\${id}.html\n`), {
    id,
    title: 'Sizes (by package)',
    file: `C:\\p\\.quadflow\\local\\plugins\\agent-chat\\renders\\${id}.html`,
  })
  assert.deepEqual(parseShowOutput(`some noise\r\nShown in Agent Chat: X (${id})\r\n`), { id, title: 'X', file: null })
  assert.deepEqual(parseShowOutput(JSON.stringify({ ok: true, data: { id, title: 'J', file: '/p/f.html', source: '/s', bytes: 3 } })), { id, title: 'J', file: '/p/f.html' })
  // Backslashes unescaped on the way: not valid JSON any more, fields still found.
  assert.deepEqual(parseShowOutput(`{"ok":true,"data":{"id":"${id}","title":"T","file":"C:\\p\\renders\\${id}.html","bytes":3}}`), { id, title: 'T', file: `C:\\p\\renders\\${id}.html` })
  assert.equal(parseShowOutput('Shown in Agent Chat: X (not-an-id)'), null)
  assert.equal(parseShowOutput(JSON.stringify({ ok: false, error: { code: 'not_found', message: 'x' } })), null)
  assert.equal(parseShowOutput('error: x.html: no such file'), null)
  // Output cut to the Id line (piped through tail).
  assert.deepEqual(parseShowOutput(`Id: ${id}  (its answer: quadflow show answer ${id})`), { id, title: id, file: null })
  // Only the follow-up command lines (output cut with tail).
  assert.deepEqual(parseShowOutput(`  its answer:  quadflow show answer ${id}
  update it:   quadflow show update ${id} page.html
  push data:   quadflow show data ${id} data.json
  (these work from any folder)`), { id, title: id, file: null })
})

test('renderCandidates: the app-wide store first, then (0.5 pages) project copy, worktree copy under home, id fallback', () => {
  const id = '20261215-143012-ab12'
  const store = { scope: 'pluginData', rel: `renders/${id}.html` }
  const env = { projectRoot: 'C:\\Users\\me\\proj', home: 'C:\\Users\\me' }
  assert.deepEqual(renderCandidates({ id, title: '', file: `C:\\Users\\me\\proj\\.quadflow\\local\\plugins\\agent-chat\\renders\\${id}.html` }, env), [
    store,
    { scope: 'projectPluginLocal', rel: `renders/${id}.html` },
    { scope: 'home', rel: `proj/.quadflow/local/plugins/agent-chat/renders/${id}.html` },
  ])
  // Dev profile folder, different case on Windows.
  assert.equal(renderCandidates({ id, title: '', file: `c:/users/me/PROJ/.quadflow-dev/local/plugins/agent-chat/renders/${id}.html` }, env)[1].scope, 'projectPluginLocal')
  // A worktree with its own data folder: home first, then the id in this project.
  const wt = `C:\\Users\\me\\proj\\.claude\\worktrees\\w1\\.quadflow\\local\\plugins\\agent-chat\\renders\\${id}.html`
  assert.deepEqual(renderCandidates({ id, title: '', file: wt }, env), [
    store,
    { scope: 'home', rel: `proj/.claude/worktrees/w1/.quadflow/local/plugins/agent-chat/renders/${id}.html` },
    { scope: 'projectPluginLocal', rel: `renders/${id}.html` },
  ])
  assert.deepEqual(renderCandidates({ id, title: '', file: null }, env), [store, { scope: 'projectPluginLocal', rel: `renders/${id}.html` }])
  assert.deepEqual(renderCandidates({ id, title: '', file: '/elsewhere/x.html' }, { projectRoot: '/p', home: '/home/me' }), [store, { scope: 'projectPluginLocal', rel: `renders/${id}.html` }])
})

test('buildPageHtml: injection at the start of <head>, fragments wrapped', () => {
  const t = DEFAULT_TOKENS.dark
  const doc = buildPageHtml('<!DOCTYPE html><html lang="en"><head><script>window.x=1</script></head><body>hi</body></html>', 'dark', t)
  assert.ok(doc.startsWith('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'))
  assert.ok(doc.indexOf('id="qf-theme"') < doc.indexOf('window.x=1'), 'theme and bridge come before the page scripts')
  assert.ok(doc.includes('<body>hi</body>'))
  const noHead = buildPageHtml('<html><body><header>h</header></body></html>', 'light', DEFAULT_TOKENS.light)
  assert.ok(noHead.startsWith('<!doctype html>\n<html><head><meta charset'))
  assert.ok(noHead.includes('<header>h</header>'))
  const frag = buildPageHtml('\uFEFF<svg></svg>', 'light', DEFAULT_TOKENS.light)
  assert.ok(frag.startsWith('<!doctype html>\n<html data-theme="light"><head>'))
  assert.ok(frag.includes('<body>\n<svg></svg>\n</body>'))
})

test('themeCss: the documented variables, sanitized values', () => {
  const css = themeCss('dark', { ...DEFAULT_TOKENS.dark, font: 'Inter; } body { x', accent: cssColor(' 1 2 3 ') })
  for (const v of ['--qf-bg', '--qf-surface', '--qf-text', '--qf-muted', '--qf-border', '--qf-accent', '--qf-good', '--qf-bad', '--qf-warn', '--qf-font', '--qf-mono'])
    assert.ok(css.includes(`${v}:`), v)
  for (let i = 1; i <= 8; i++) assert.ok(css.includes(`--qf-series-${i}:${SERIES.dark[i - 1]}`))
  assert.ok(css.includes('--qf-accent:rgb(1 2 3)'))
  assert.ok(css.includes('color-scheme:dark'))
  assert.ok(!css.includes('} body {'), 'no breaking out of the rule')
  assert.equal(cssColor('#fff'), '#fff')
})

test('bridgeScript: valid JS that reports a capped height', () => {
  const src = bridgeScript('light', 1600)
  assert.doesNotThrow(() => new Function(src))
  assert.ok(src.includes("'light'") || src.includes('"light"'))
  assert.ok(src.includes('if(h>1600)h=1600'))
  assert.ok(!src.includes('</script'))
})

test('readMessage: only our messages', () => {
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'ready' }), { type: 'ready' })
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'height', h: 312.4 }), { type: 'height', h: 312.4 })
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'link', href: 'https://x' }), { type: 'link', href: 'https://x' })
  assert.equal(readMessage({ __qfRender: 1, type: 'height', h: 'x' }), null)
  assert.equal(readMessage({ type: 'height', h: 1 }), null)
  assert.equal(readMessage('hi'), null)
})

test('groupItems: a show call is never folded into a work group', () => {
  const tool = (id: string, name: string, command?: string): ToolItem => ({
    kind: 'tool',
    id,
    at: null,
    toolUseId: id,
    name,
    input: command ? { command } : {},
    result: { isError: false, text: '', images: [] },
  })
  const rows = groupItems([tool('a', 'Read'), tool('b', 'Bash', 'quadflow show x.html'), tool('c', 'Read'), tool('d', 'Grep')])
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['item', 'item', 'work'],
  )
})
