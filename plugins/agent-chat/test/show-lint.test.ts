import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { countQuestions, dedupeRender, formatWarnings, lintPage, parseHtml, textOf, all } from '../src/show/lint.ts'
import { formatSnapshotReport, parseSnapshotArgs, snapshotName } from '../src/show/snapshot.ts'
import { DEFAULT_TOKENS, FRAME_CSP, parseSavedTheme, snapshotDocument, BASE_CSS } from '../src/show/page.ts'
import { isShowCommand } from '../src/show/detect.ts'

const codes = (html: string, o = {}) => lintPage(html, o).map((w) => w.code)

test('parser: void, raw text, implied ends, attributes', () => {
  const doc = parseHtml(`<p>one<p>two <b>bold</b><ul><li>a<li>b</ul><script>if (a < b) "</p>"</script><input type=radio name=x checked><label for="y">Y &amp; Z</label>`)
  assert.deepEqual(all(doc, (n) => n.tag === 'p').map(textOf), ['one', 'two bold'])
  assert.equal(all(doc, (n) => n.tag === 'li').length, 2)
  assert.equal(all(doc, (n) => n.tag === 'script')[0].text, 'if (a < b) "</p>"')
  const input = all(doc, (n) => n.tag === 'input')[0]
  assert.deepEqual(input.attrs, { type: 'radio', name: 'x', checked: '' })
  assert.equal(textOf(all(doc, (n) => n.tag === 'label')[0]), 'Y & Z')
})

test('lint: a clean page has no warnings', () => {
  const page = `<title>Ok</title><style>.card{background:var(--qf-surface);max-width:900px}</style>
<form><label>Name <input name="n"></label><fieldset><legend>Pick</legend><label><input type="radio" name="p" value="a"> A</label><label><input type="radio" name="p" value="b"> B</label></fieldset><button>Go</button></form>
<qf-bar-chart><script type="application/json">{"a": 1}</script></qf-bar-chart>`
  assert.deepEqual(lintPage(page), [])
})

test('lint: title, size, widths, viewport units', () => {
  assert.deepEqual(codes('<p>x</p>'), ['no-title'])
  assert.deepEqual(codes('<p>x</p>', { title: 'Given' }), [], '--title counts')
  assert.ok(codes('<title>t</title>', { bytes: 900 * 1024 }).includes('large-page'))
  assert.ok(codes('<title>t</title><style>.a{width: 1100px}</style>').includes('fixed-width'))
  assert.ok(codes('<title>t</title><div style="min-width:800px"></div>').includes('fixed-width'))
  assert.deepEqual(codes('<title>t</title><style>.a{max-width: 1100px}</style>'), [], 'max-width is fine')
  assert.ok(codes('<title>t</title><style>.g{grid-template-columns: repeat(4, 260px)}</style>').includes('fixed-width'), 'fixed grid tracks add up')
  assert.deepEqual(codes('<title>t</title><style>.g{grid-template-columns: repeat(4, minmax(0, 1fr))}</style>'), [])
  assert.deepEqual(codes('<title>t</title><svg width="1200" viewBox="0 0 1200 300"></svg><img width="900" src="data:x">'), [], 'images and viewBox SVGs shrink to fit')
  assert.ok(codes('<title>t</title><table width="900"></table>').includes('fixed-width'))
  assert.ok(codes('<title>t</title><style>.hero{height:100vh}</style>').includes('viewport-units'))
  assert.ok(codes('<title>t</title><div style="width:50vw"></div>').includes('viewport-units'))
})

test('lint: fixed colors only for large areas, or many colors and no theme variables', () => {
  assert.ok(codes('<title>t</title><style>body{background:#fff}</style>').includes('fixed-background'))
  assert.ok(codes('<title>t</title><style>html, body { background-color: rgb(0 0 0) }</style>').includes('fixed-background'))
  assert.ok(codes('<title>t</title><body style="background:white">').includes('fixed-background'))
  assert.deepEqual(codes('<title>t</title><style>body{background:var(--qf-bg)} .badge{background:#fee2e2}</style>'), [], 'a small colored badge is fine')
  const many = Array.from({ length: 8 }, (_, i) => `.c${i}{color:#${i}${i}${i}}`).join('')
  assert.ok(codes(`<title>t</title><style>${many}</style>`).includes('no-theme-colors'))
  assert.ok(!codes(`<title>t</title><style>${many} .x{color:var(--qf-text)}</style>`).includes('no-theme-colors'))
})

test('lint: resources, frames, network and broken scripts', () => {
  assert.ok(codes('<title>t</title><script src="https://cdn.x/lib.js"></script>').includes('external-resource'))
  assert.ok(codes('<title>t</title><link rel="stylesheet" href="//fonts.x/css">').includes('external-resource'))
  assert.ok(codes('<title>t</title><style>@import url("https://fonts.x/a.css")</style>').includes('external-resource'))
  assert.ok(codes('<title>t</title><img src="shot.png">').includes('local-resource'))
  assert.ok(codes('<title>t</title><div style="background:url(bg.jpg)"></div>').includes('local-resource'))
  assert.deepEqual(codes('<title>t</title><img src="data:image/png;base64,AAAA"><a href="#x">x</a><a href="https://x">link</a>'), [], 'data: images and links are fine')
  assert.ok(codes('<title>t</title><iframe srcdoc="x"></iframe>').includes('nested-frame'))
  assert.ok(codes('<title>t</title><script>fetch("/api")</script>').includes('network-call'))
  assert.ok(codes('<title>t</title><script>if (</script>').includes('script-syntax'))
  assert.deepEqual(codes('<title>t</title><script type="module">import x from "./x.js"</script><script type="application/json">{bad</script>'), [])
})

test('lint: fields without a name, unless the page answers by script', () => {
  assert.ok(codes('<title>t</title><form><input placeholder="Name"><button>Go</button></form>').includes('field-no-name'))
  assert.deepEqual(codes('<title>t</title><form><input type="submit"><input type="hidden" value="x"></form>'), [])
  assert.deepEqual(codes('<title>t</title><input placeholder="outside any form">'), [], 'outside a form it is not an answer field')
  assert.deepEqual(codes('<title>t</title><form><input id="q"></form><script>qf.submit({ q: q.value })</script>'), [])
  assert.ok(codes('<title>t</title><form><qf-rank><script type="application/json">["a","b"]</script></qf-rank></form>').includes('field-no-name'))
})

test('lint: choice labels missing or the same', () => {
  const page = (labels: string[]) => `<title>t</title><form>${labels.map((l, i) => `<label><input type="radio" name="x" value="${i}">${l}</label>`).join('')}</form>`
  assert.deepEqual(codes(page([' A', ' B'])), [])
  assert.ok(codes(page(['', ' B'])).includes('choice-no-label'))
  assert.ok(codes(page([' Medium', ' medium '])).includes('choice-duplicate'))
  assert.deepEqual(codes(`<title>t</title><form><input type="radio" name="x" id="a" value="a"><label for="a">A</label><input type="radio" name="x" id="b" value="b" aria-label="B"></form>`), [], 'label[for] and aria-label count')
})

test('lint: steps turned off for many questions', () => {
  const fs = (n: number) => Array.from({ length: n }, (_, i) => `<fieldset><legend>Q${i}</legend><label><input type="radio" name="q${i}" value="a"> A</label><label><input type="radio" name="q${i}" value="b"> B</label></fieldset>`).join('')
  assert.ok(codes(`<title>t</title><form data-qf-steps="off">${fs(6)}</form>`).includes('many-questions'))
  assert.deepEqual(codes(`<title>t</title><form data-qf-steps="off">${fs(5)}</form>`), [])
  assert.deepEqual(codes(`<title>t</title><form>${fs(12)}</form>`), [], 'with steps on, many questions are fine')
  const f = all(parseHtml(`<form>${fs(2)}<input name="a"><input name="b"><qf-rank name="r"></qf-rank><input type="checkbox" name="c" value="1"><input type="checkbox" name="c" value="2"></form>`), (n) => n.tag === 'form')[0]
  assert.equal(countQuestions(f), 6)
})

test('lint: kit elements, data and questions', () => {
  assert.ok(codes('<title>t</title><qf-pie></qf-pie>').includes('unknown-element'))
  assert.ok(codes('<title>t</title><qf-bar-chart><script type="application/json">{"a": 1,}</script></qf-bar-chart>').includes('bad-json'))
  assert.ok(codes(`<title>t</title><qf-table data="{'a':1}"></qf-table>`).includes('bad-json'))
  assert.ok(codes('<title>t</title><qf-donut></qf-donut>').includes('kit-no-data'))
  assert.ok(codes('<title>t</title><qf-table><script type="application/json">{"rows": []}</script></qf-table>').includes('kit-no-data'))
  assert.deepEqual(codes('<title>t</title><qf-donut id="d"></qf-donut><script>d.data = { a: 1 }</script>'), [], 'data set by script')
  assert.ok(codes('<title>t</title><form><qf-question name="a" type="choice" title="Q"></qf-question></form>').includes('question-no-options'))
  assert.ok(codes('<title>t</title><form><qf-question name="a" title="Q"><qf-option value="x"></qf-option></qf-question></form>').includes('question-no-options'))
  assert.deepEqual(codes('<title>t</title><form><qf-question name="a" title="Q"><qf-option value="x"></qf-option><qf-option value="y"></qf-option></qf-question><qf-question name="b" type="text" title="Why"></qf-question></form>'), [])
  assert.deepEqual(codes('<title>t</title><qf-callout type="tip">Hi</qf-callout><qf-stats><qf-stat label="a" value="1"></qf-stat></qf-stats>'), [])
})

test('lint: at most three warnings per code; human format', () => {
  const page = '<title>t</title>' + Array.from({ length: 6 }, (_, i) => `<qf-x${i}></qf-x${i}>`).join('')
  assert.equal(lintPage(page).filter((w) => w.code === 'unknown-element').length, 3)
  const text = formatWarnings(lintPage('<p>x</p>'))
  assert.match(text, /^Warnings \(fix them and show the page again, once\):\n  - \[no-title\]/)
  assert.equal(formatWarnings([]), '')
})

test('render problems that lint already named are left out', () => {
  const lint = [{ code: 'external-resource', message: '', hint: '' }, { code: 'bad-json', message: '', hint: '' }]
  const render = [
    { code: 'render-blocked', message: 'Refused to load', hint: '' },
    { code: 'render-kit-error', message: '<qf-bar-chart>: The JSON data inside <qf-bar-chart> is not valid.', hint: '' },
    { code: 'render-overflow', message: 'wide', hint: '' },
  ]
  assert.deepEqual(dedupeRender(render, lint).map((p) => p.code), ['render-overflow'])
  assert.equal(dedupeRender(render, []).length, 3)
})

test('snapshot: arguments, file name and report', () => {
  const ok = parseSnapshotArgs(['20261216-133719-qbv6-x', '--width', '480', '--theme=light', '--out', 'a.png'])
  assert.ok(ok.ok)
  if (ok.ok) assert.deepEqual(ok.args, { target: '20261216-133719-qbv6-x', isId: true, out: 'a.png', width: 480, theme: 'light', scale: 1, full: false })
  const file = parseSnapshotArgs(['page.html', '--full', '--scale', '2'])
  assert.ok(file.ok && !file.args.isId && file.args.full && file.args.scale === 2)
  for (const bad of [[], ['a.html', 'b.html'], ['a.html', '--width', '100'], ['a.html', '--theme', 'blue'], ['a.html', '--out'], ['a.html', '--bogus']]) {
    const r = parseSnapshotArgs(bad)
    assert.ok(!r.ok && !r.help, JSON.stringify(bad))
  }
  assert.deepEqual(parseSnapshotArgs(['--help']), { ok: false, help: true })
  assert.equal(snapshotName('C:\\t\\My Page.html', 'dark', 720), 'My-Page-dark-720.png')
  assert.equal(snapshotName('20261216-133719-qbv6-x', 'light', 480), '20261216-133719-qbv6-x-light-480.png')
  const r = formatSnapshotReport({ file: 'C:\\s.png', title: 'T', source: 's', id: null, theme: 'dark', width: 720, height: 1600, contentHeight: 2400, warnings: [] }, (w) => formatWarnings(w))
  assert.match(r, /^Snapshot: C:\\s\.png\nPage: T — 720 × 1600 px, dark \(the page is 2400 px tall; the chat shows 1600 px and scrolls\)\nNo problems found\.$/)
})

test('snapshot document: the frame policy first, the same injections as the chat', () => {
  const frame = readFileSync(new URL('../assets/render-frame.html', import.meta.url), 'utf8')
  assert.ok(frame.includes(`content="${FRAME_CSP}"`), 'render-frame.html and FRAME_CSP are the same policy')
  const doc = snapshotDocument('<title>x</title><p>hi</p>', 'light', DEFAULT_TOKENS.light)
  const head = doc.indexOf('<head>')
  assert.ok(head >= 0 && doc.indexOf('<meta http-equiv="Content-Security-Policy"') === head + '<head>'.length, 'the policy is the first thing in <head>')
  assert.ok(doc.indexOf('Content-Security-Policy') < doc.indexOf('<script>'))
  assert.match(doc, /data-theme',"light"/)
  assert.ok(BASE_CSS.includes('max-width:100%'), 'images and SVG shrink to the frame by default')
})

test('saved theme: read back what the chat writes', () => {
  const t = { mode: 'light', tokens: { light: DEFAULT_TOKENS.light, dark: { bg: 'x' } }, updatedAt: '2026-12-16T10:00:00Z' }
  assert.deepEqual(parseSavedTheme(JSON.stringify(t)), { mode: 'light', tokens: { light: DEFAULT_TOKENS.light }, updatedAt: '2026-12-16T10:00:00Z' })
  assert.equal(parseSavedTheme('{"mode":"blue"}'), null)
  assert.equal(parseSavedTheme('nope'), null)
})

test('`show snapshot` and `show feedback` are not pages being shown', () => {
  assert.equal(isShowCommand('quadflow show snapshot 20261216-133719-qbv6-x --out a.png'), false)
  assert.equal(isShowCommand('quadflow show feedback --all'), false)
  assert.equal(isShowCommand('quadflow show snapshot.html'), true, 'a file that happens to be called snapshot.html is shown')
})
