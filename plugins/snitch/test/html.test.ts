// node --test --experimental-strip-types plugins/snitch/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { BRIDGE_SCRIPT, REPORT_CSP, buildReportDoc, externalUrl, formatBytes, headInjection, readFrameMessage } from '../src/htmlDoc.ts'
import { htmlTwins, pairReports, reportKind, reportViewOf, withReportView, isFindingsFile, isRootReport, type ReportFile } from '../src/model.ts'

/** A small stand-in for a Snitch HTML report: inline style, a size toggle that uses localStorage. */
const REPORT = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Audit</title>
<style>:root { color-scheme: dark; } body { background: #09090b; }</style>
</head>
<body data-size="default">
<a href="#findings">Findings</a> <a href="https://example.com/x">site</a>
<h2 id="findings">Findings</h2>
<script>try { localStorage.getItem('size') } catch (e) {}</script>
</body>
</html>`

const r = (path: string, modifiedAt = 1, size = 10): ReportFile => ({ path, kind: reportKind(path), size, modifiedAt })

test('HTML reports are found at the root and under snitchfindings', () => {
  for (const n of ['SEO_AUDIT_REPORT.html', 'UX_REVIEW.htm', 'SECURITY_AUDIT_REPORT_site.html']) assert.ok(isRootReport(n), n)
  assert.ok(!isRootReport('index.html'))
  assert.ok(isFindingsFile('site/SEO_AUDIT_REPORT.html') && isFindingsFile('site/report.HTM'))
  assert.equal(reportKind('a/X.html'), 'html')
  assert.equal(reportKind('a/X.HTM'), 'html')
  assert.equal(reportKind('a/X.html.bak'), 'other')
})

test('an HTML report and a Markdown report of the same name in the same folder are one entry', () => {
  const list = pairReports([
    r('snitchfindings/site/SEO_AUDIT_REPORT.md', 5),
    r('snitchfindings/site/SEO_AUDIT_REPORT.html', 7),
    r('snitchfindings/other/SEO_AUDIT_REPORT.html', 3),
    r('UX_REVIEW.htm', 2),
    r('ux_review.MD', 1),
    r('SECURITY_AUDIT_REPORT.sarif', 4),
    r('SECURITY_AUDIT_REPORT.md', 4),
  ])
  const by = Object.fromEntries(list.map((x) => [x.path, x]))
  assert.equal(list.length, 5)
  assert.equal(by['snitchfindings/site/SEO_AUDIT_REPORT.md'].html, 'snitchfindings/site/SEO_AUDIT_REPORT.html')
  assert.equal(by['snitchfindings/site/SEO_AUDIT_REPORT.md'].modifiedAt, 7, 'the newer of the two')
  assert.equal(by['snitchfindings/other/SEO_AUDIT_REPORT.html'].kind, 'html', 'another folder: a lone HTML report')
  assert.equal(by['ux_review.MD'].html, 'UX_REVIEW.htm', 'names compare without case')
  assert.ok(by['SECURITY_AUDIT_REPORT.sarif'] && !by['SECURITY_AUDIT_REPORT.md'].html, 'SARIF is never folded in')
})

test('a Markdown report looks for its HTML twin next to it', () => {
  assert.deepEqual(htmlTwins('a/B.md'), ['a/B.html', 'a/B.htm'])
  assert.deepEqual(htmlTwins('a/B.html'), [])
})

test('the chosen view is kept in the instance state, Styled by default', () => {
  assert.equal(reportViewOf(undefined), 'styled')
  assert.equal(reportViewOf({ reportView: 'bogus' }), 'styled')
  const s = withReportView<{ report: string; reportView: string }>({ report: 'X.md' }, 'text')
  assert.deepEqual(s, { report: 'X.md', reportView: 'text' })
  assert.equal(reportViewOf(s), 'text')
})

test('the document gets the CSP, the color scheme and the shim first in its head', () => {
  const doc = buildReportDoc(REPORT, 'dark')
  const head = doc.indexOf('<head>') + '<head>'.length
  assert.ok(doc.startsWith('<!doctype html>'))
  assert.equal(doc.indexOf('<meta http-equiv="Content-Security-Policy"'), head, 'CSP is the first thing in <head>')
  assert.ok(doc.indexOf(BRIDGE_SCRIPT) < doc.indexOf('<meta charset="utf-8">'), 'before the page’s own head')
  assert.ok(doc.indexOf(BRIDGE_SCRIPT) < doc.indexOf("localStorage.getItem('size')"), 'the shim runs before the page’s scripts')
  assert.ok(doc.includes(':where(html){color-scheme:dark}'))
  assert.equal(doc.split('<head').length, 2, 'no second head')
  assert.ok(doc.endsWith('</html>'))
})

test('the policy allows nothing from the network', () => {
  for (const d of ["default-src 'none'", "style-src 'unsafe-inline'", "script-src 'unsafe-inline'", 'img-src data:', 'font-src data:', "connect-src 'none'", "form-action 'none'"]) {
    assert.ok(REPORT_CSP.includes(d), d)
  }
  assert.ok(!/https?:|\*/.test(REPORT_CSP))
  assert.ok(headInjection('light').includes(`content="${REPORT_CSP}"`))
})

test('documents without a head, without html, or a fragment', () => {
  const noHead = buildReportDoc('<html lang="en"><body><p>x</p></body></html>', 'light')
  assert.ok(noHead.startsWith('<!doctype html>\n<html lang="en"><head><meta http-equiv="Content-Security-Policy"'))
  assert.ok(noHead.includes(':where(html){color-scheme:light}'))
  const fragment = buildReportDoc('<h1>Report</h1>', 'dark')
  assert.ok(fragment.startsWith('<!doctype html>\n<html><head><meta http-equiv="Content-Security-Policy"'))
  assert.ok(fragment.includes('<body>\n<h1>Report</h1>\n</body>'))
  const header = buildReportDoc('\uFEFF<html><header>top</header></html>', 'dark')
  assert.ok(header.includes('<html><head><meta http-equiv'), '<header> is not a <head>')
  assert.ok(!header.includes('\uFEFF'))
  const attrs = buildReportDoc('<!DOCTYPE html><html><head data-x="1"><title>t</title></head></html>', 'dark')
  assert.ok(attrs.startsWith('<!DOCTYPE html><html><head data-x="1"><meta http-equiv'))
})

test('the shim gives the page working storage where the real one throws', () => {
  const posted: unknown[] = []
  const listeners: Record<string, () => void> = {}
  const win: Record<string, unknown> = {}
  Object.defineProperty(win, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError: opaque origin')
    },
  })
  const document = { readyState: 'complete', addEventListener: (t: string, f: () => void) => (listeners[t] = f) }
  win.window = win
  win.document = document
  win.parent = { postMessage: (m: unknown) => posted.push(m) }
  vm.runInNewContext(BRIDGE_SCRIPT, win)
  const ls = win.localStorage as Storage
  ls.setItem('snitchAuditSize', 'large')
  assert.equal(ls.getItem('snitchAuditSize'), 'large')
  assert.equal(ls.getItem('nope'), null)
  assert.equal(ls.length, 1)
  ls.clear()
  assert.equal(ls.length, 0)
  assert.ok((win.sessionStorage as Storage).setItem)
  assert.equal(JSON.stringify(posted), '[{"type":"shown","__qfSnitch":1}]')
  assert.ok(listeners.click && listeners.submit)
})

test('frame messages and links', () => {
  assert.deepEqual(readFrameMessage({ __qfSnitch: 1, type: 'ready' }), { type: 'ready' })
  assert.deepEqual(readFrameMessage({ __qfSnitch: 1, type: 'link', href: 'https://a.b/' }), { type: 'link', href: 'https://a.b/' })
  assert.equal(readFrameMessage({ __qfRender: 1, type: 'ready' }), null)
  assert.equal(readFrameMessage({ __qfSnitch: 1, type: 'load', html: 'x' }), null)
  assert.equal(readFrameMessage('ready'), null)
  assert.equal(externalUrl('https://example.com/a?b'), 'https://example.com/a?b')
  assert.equal(externalUrl('mailto:a@b.c'), 'mailto:a@b.c')
  for (const bad of ['javascript:alert(1)', 'file:///C:/x.html', 'qfplugin://snitch/x', 'data:text/html,x', 'about:blank', 'not a url']) {
    assert.equal(externalUrl(bad), null, bad)
  }
  assert.equal(formatBytes(900), '900 B')
  assert.equal(formatBytes(74 * 1024), '74 KB')
  assert.equal(formatBytes(5.25 * 1024 * 1024), '5.3 MB')
})
