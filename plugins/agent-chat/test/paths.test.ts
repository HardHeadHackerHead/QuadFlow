import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  decodePathHref,
  encodePathHref,
  homeSuffixes,
  isImagePath,
  looksLikeFilePath,
  normalize,
  pathFromHref,
  relativeTo,
  resolvePath,
  standaloneImagePath,
  stripSuffix,
} from '../src/paths/detect.ts'
import { transformPaths, type MdNode } from '../src/paths/remark.ts'

test('inline code that names a file', () => {
  assert.deepEqual(looksLikeFilePath('src/foo.ts'), { path: 'src/foo.ts' })
  assert.deepEqual(looksLikeFilePath('src/foo.ts:42'), { path: 'src/foo.ts', line: 42 })
  assert.deepEqual(looksLikeFilePath('src/foo.ts:42:7'), { path: 'src/foo.ts', line: 42, col: 7 })
  assert.deepEqual(looksLikeFilePath('src/foo.ts#L10'), { path: 'src/foo.ts', line: 10 })
  assert.deepEqual(looksLikeFilePath('package.json'), { path: 'package.json' })
  assert.deepEqual(looksLikeFilePath('C:\\work\\app\\main.rs:3'), { path: 'C:\\work\\app\\main.rs', line: 3 })
  assert.deepEqual(looksLikeFilePath('./out/shot.png'), { path: './out/shot.png' })
  assert.deepEqual(looksLikeFilePath('docker/Dockerfile'), { path: 'docker/Dockerfile' })
  assert.deepEqual(looksLikeFilePath('~/notes/todo.md'), { path: '~/notes/todo.md' })
  for (const no of ['obj.prop', 'foo()', 'npm run build', 'https://x.com/a.js', '--flag', '@quadflow/ui', 'a/b', 'src/', '1.2.3', 'src/*.ts', 'x = 1', 'v1.2', 'e.g.', 'Map<K, V>', 'a:b:c.ts']) {
    assert.equal(looksLikeFilePath(no), null, no)
  }
})

test('image paths on their own line', () => {
  assert.equal(standaloneImagePath('out/shot.png'), 'out/shot.png')
  assert.equal(standaloneImagePath('  `out/shot.png`  '), 'out/shot.png')
  assert.equal(standaloneImagePath('C:\\Users\\Me Too\\shot.jpg'), 'C:\\Users\\Me Too\\shot.jpg')
  assert.equal(standaloneImagePath('shot.webp.'), 'shot.webp')
  assert.equal(standaloneImagePath('see out/shot.png'), null)
  assert.equal(standaloneImagePath('out/shot.ts'), null)
  assert.equal(standaloneImagePath('https://x.com/a.png'), null)
  assert.ok(isImagePath('A.PNG'))
})

test('link targets', () => {
  assert.deepEqual(pathFromHref('src/a.ts'), { path: 'src/a.ts' })
  assert.deepEqual(pathFromHref('src/a.ts#L5'), { path: 'src/a.ts', line: 5 })
  assert.deepEqual(pathFromHref('file:///C:/x/y%20z.ts'), { path: 'C:/x/y z.ts' })
  assert.deepEqual(pathFromHref('file:///home/u/a.md'), { path: '/home/u/a.md' })
  assert.deepEqual(pathFromHref('C:\\x\\y.ts:9'), { path: 'C:\\x\\y.ts', line: 9 })
  for (const no of ['https://a.b/c', 'mailto:a@b.c', '#top', '', null, 'vscode://x']) assert.equal(pathFromHref(no), null, String(no))
  const ref = { path: 'C:\\a b\\c.ts', line: 3 }
  assert.deepEqual(decodePathHref(encodePathHref(ref)), ref)
  assert.ok(!encodePathHref(ref).slice(1).includes(':'))
  assert.equal(decodePathHref('https://x'), null)
})

test('normalize and relativeTo', () => {
  assert.equal(normalize('C:\\a\\.\\b\\..\\c\\'), 'C:/a/c')
  assert.equal(normalize('/a//b/../c'), '/a/c')
  assert.equal(normalize('a/../../b'), '../b')
  assert.equal(relativeTo('C:\\Proj\\src\\a.ts', 'c:\\proj'), 'src/a.ts')
  assert.equal(relativeTo('/home/u/proj', '/home/u/proj'), '')
  assert.equal(relativeTo('/home/u/proj2/a', '/home/u/proj'), null)
  assert.equal(relativeTo('/Home/u/a', '/home/u'), null) // case-sensitive outside Windows
})

test('resolvePath picks readable scopes', () => {
  const env = { cwd: 'C:\\Users\\me\\proj', projectRoot: 'C:\\Users\\me\\proj', home: 'C:\\Users\\me' }
  assert.deepEqual(resolvePath('src/a.ts', env), {
    abs: 'C:\\Users\\me\\proj\\src\\a.ts',
    candidates: [
      { scope: 'project', rel: 'src/a.ts' },
      { scope: 'home', rel: 'proj/src/a.ts' },
    ],
  })
  // The project scope hides `.quadflow`: only home.
  assert.deepEqual(resolvePath('C:/Users/me/proj/.quadflow/local/x.png', env)?.candidates, [{ scope: 'home', rel: 'proj/.quadflow/local/x.png' }])
  assert.deepEqual(resolvePath('~/Pictures/a.png', env)?.candidates, [{ scope: 'home', rel: 'Pictures/a.png' }])
  assert.equal(resolvePath('D:\\other\\a.png', env), null)
  assert.equal(resolvePath('../../../x.png', env), null)
  const unix = { cwd: '/home/u/p/sub', projectRoot: '/home/u/p', home: '/home/u' }
  assert.deepEqual(resolvePath('../a.ts', unix), {
    abs: '/home/u/p/a.ts',
    candidates: [
      { scope: 'project', rel: 'a.ts' },
      { scope: 'home', rel: 'p/a.ts' },
    ],
  })
  assert.deepEqual(resolvePath('/tmp/x.png', { ...unix, home: null }), null)
})

test('home from a session root', () => {
  assert.deepEqual(homeSuffixes('C:\\Users\\me\\.claude\\projects'), ['Users/me/.claude/projects', 'me/.claude/projects', '.claude/projects', 'projects'])
  assert.equal(stripSuffix('C:\\Users\\me\\.claude\\projects', '.claude/projects'), 'C:\\Users\\me')
  assert.equal(stripSuffix('/home/u/.codex/sessions', '.codex/sessions'), '/home/u')
  assert.equal(stripSuffix('/home/u/.codex/sessions', 'x/sessions'), null)
})

const text = (value: string): MdNode => ({ type: 'text', value })
const para = (...children: MdNode[]): MdNode => ({ type: 'root', children: [{ type: 'paragraph', children }] })
const kids = (t: MdNode) => t.children![0].children!

test('remark: inline code paths become links, not inside links or code blocks', () => {
  const t = transformPaths(para(text('see '), { type: 'inlineCode', value: 'src/a.ts:4' }, text(' and '), { type: 'inlineCode', value: 'npm test' }))
  const k = kids(t)
  assert.equal(k[1].type, 'link')
  assert.deepEqual(decodePathHref(k[1].url), { path: 'src/a.ts', line: 4 })
  assert.equal(k[1].children![0].type, 'inlineCode')
  assert.equal(k[3].type, 'inlineCode')
  const inLink = transformPaths(para({ type: 'link', url: 'https://x', children: [{ type: 'inlineCode', value: 'src/a.ts' }] }))
  assert.equal(kids(inLink)[0].children![0].type, 'inlineCode')
  const block: MdNode = { type: 'root', children: [{ type: 'code', value: 'src/a.ts' }] }
  assert.deepEqual(transformPaths(block), { type: 'root', children: [{ type: 'code', value: 'src/a.ts' }] })
})

test('remark: links and images to files', () => {
  const t = transformPaths(
    para(
      { type: 'link', url: 'C:\\x\\a.ts', children: [text('a')] },
      { type: 'link', url: 'https://example.com', children: [text('web')] },
      { type: 'image', url: 'out/shot.png', alt: '' },
      { type: 'image', url: 'https://example.com/a.png', alt: '' },
    ),
  )
  const k = kids(t)
  assert.deepEqual(decodePathHref(k[0].url), { path: 'C:\\x\\a.ts' })
  assert.equal(k[1].url, 'https://example.com')
  assert.deepEqual(decodePathHref(k[2].url), { path: 'out/shot.png' })
  assert.equal(k[3].url, 'https://example.com/a.png')
})

test('remark: a line that is only an image path becomes an image', () => {
  const k = kids(transformPaths(para(text('Saved the screenshot:\nout/shot.png\nDone.'))))
  assert.deepEqual(
    k.map((n) => n.type),
    ['text', 'image', 'text'],
  )
  assert.equal(k[0].value, 'Saved the screenshot:\n')
  assert.deepEqual(decodePathHref(k[1].url), { path: 'out/shot.png' })
  assert.equal(k[2].value, '\nDone.')
  const code = kids(transformPaths(para(text('Screenshot:\n'), { type: 'inlineCode', value: 'out/a.png' }, text('\nnext'))))
  assert.equal(code[1].type, 'image')
  // Mid-sentence it stays code (a link).
  const mid = kids(transformPaths(para(text('I saved '), { type: 'inlineCode', value: 'out/a.png' }, text(' for you'))))
  assert.equal(mid[1].type, 'link')
  // Unchanged text.
  assert.deepEqual(kids(transformPaths(para(text('nothing here')))), [text('nothing here')])
})
