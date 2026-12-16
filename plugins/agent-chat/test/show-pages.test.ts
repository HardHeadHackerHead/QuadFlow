// The standing test set (test/pages): what `quadflow show` says about every page. The same pages
// are rendered in the real chat by scripts/ui/agent-chat-pages.test.mjs (layout, console, screenshots).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { lintPage } from '../src/show/lint.ts'

const DIR = new URL('./pages/', import.meta.url)
const expect = JSON.parse(readFileSync(new URL('expect.json', DIR), 'utf8')) as Record<string, { about: string; lint: string[]; render: string[] }>
const pages = readdirSync(DIR).filter((f) => f.endsWith('.html')).map((f) => f.slice(0, -5))

test('the set is 20–30 pages and every page has an entry (and every entry a page)', () => {
  assert.ok(pages.length >= 20 && pages.length <= 30, `${pages.length} pages`)
  const named = Object.keys(expect).filter((k) => !k.startsWith('$'))
  assert.deepEqual([...pages].sort(), [...named].sort())
  for (const k of named) assert.ok(expect[k].about, `${k}: say what it is about`)
})

for (const name of pages) {
  test(`lint: ${name}`, () => {
    const html = readFileSync(new URL(`${name}.html`, DIR), 'utf8')
    const got = [...new Set(lintPage(html).map((w) => w.code))]
    assert.deepEqual(got, expect[name].lint)
    for (const w of lintPage(html)) {
      assert.ok(w.message.length > 10 && w.hint.length > 10, `${w.code} has a message and a hint`)
      assert.ok(!/undefined|NaN|\[object/.test(w.message + w.hint), `${w.code}: ${w.message}`)
    }
  })
}

test('the real problem page has no warnings and its options are described', () => {
  const html = readFileSync(new URL('docs-split.html', DIR), 'utf8')
  assert.deepEqual(lintPage(html), [])
  assert.match(html, /<small>/)
})
