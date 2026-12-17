import { test } from 'node:test'
import assert from 'node:assert/strict'
import { elsewhereNote, mainWorktree, normRoot, notFoundMessage, pageCommands, pinsRelPath, sameProject, type WorktreeIo } from '../src/show/store.ts'
import { metaAfterData, metaText, newMeta, nextData, nextMeta, parseMeta } from '../src/show/live.ts'
import { answerLocation } from '../src/show/answer.ts'

const ID = '20261216-101500-ab12-progress'

test('normRoot / sameProject: slashes, case on Windows, \\\\?\\ prefix, trailing slash', () => {
  assert.equal(normRoot('C:\\Users\\Me\\Proj\\'), 'c:/users/me/proj')
  assert.equal(normRoot('\\\\?\\C:\\Users\\Me\\Proj'), 'c:/users/me/proj')
  assert.equal(normRoot('/home/Me/proj/'), '/home/Me/proj')
  assert.ok(sameProject('C:\\a\\B', 'c:/a/b/'))
  assert.ok(!sameProject('/a/B', '/a/b'), 'case matters off Windows')
  assert.ok(!sameProject(null, '/a'))
})

test('pinsRelPath: one file per project in pluginData, stable across spellings', () => {
  const a = pinsRelPath('C:\\Users\\me\\QuadCode')
  assert.match(a, /^pins\/quadcode-[0-9a-f]{8}\.json$/)
  assert.equal(pinsRelPath('c:/users/me/QuadCode/'), a)
  assert.notEqual(pinsRelPath('C:\\Users\\me\\Other'), a)
  assert.equal(pinsRelPath(null), 'pins/_none.json')
})

test('pageCommands and notes: ready to paste, from any folder', () => {
  assert.deepEqual(pageCommands(ID), {
    answer: `quadflow show answer ${ID}`,
    update: `quadflow show update ${ID} page.html`,
    data: `quadflow show data ${ID} data.json`,
  })
  assert.equal(elsewhereNote('C:\\p\\Lead', 'c:/p/lead'), null, 'same project: no note')
  assert.equal(elsewhereNote(null, '/x'), null)
  assert.equal(elsewhereNote('/work/lead', null), '(page lives in lead: /work/lead)')
  assert.equal(elsewhereNote('/work/lead', '/work/other'), '(page lives in lead: /work/lead)')
  const m = notFoundMessage(ID, ['A', 'B'])
  assert.ok(m.includes(ID) && m.includes('A and B'))
})

function fakeFs(files: Record<string, string>, dirs: string[]): WorktreeIo {
  const n = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  return { readFile: (p) => files[n(p)] ?? null, isDir: (p) => dirs.includes(n(p)) }
}

test('mainWorktree: a linked worktree outside the repo resolves to the main working tree', () => {
  const io = fakeFs(
    {
      'C:/work/slots/s1/.git': 'gitdir: C:/work/proj/.git/worktrees/s1\n',
      'C:/work/proj/.git/worktrees/s1/commondir': '../..\n',
    },
    ['C:/work/proj/.git'],
  )
  assert.equal(mainWorktree('C:/work/slots/s1', io), 'C:/work/proj')
  assert.equal(mainWorktree('C:\\work\\slots\\s1\\src\\deep', io), 'C:/work/proj', 'from a subfolder')
  assert.equal(mainWorktree('C:/work/proj/src', io), null, 'the main tree itself')
  assert.equal(mainWorktree('C:/elsewhere', io), null, 'not in git')
})

test('mainWorktree: relative gitdir, posix paths, bare repos give up', () => {
  const io = fakeFs({ '/r/wt/.git': 'gitdir: ../main/.git/worktrees/wt', '/r/main/.git/worktrees/wt/commondir': '../..' }, ['/r/main/.git'])
  assert.equal(mainWorktree('/r/wt', io), '/r/main')
  const bare = fakeFs({ '/r/wt/.git': 'gitdir: /r/repo.git/worktrees/wt', '/r/repo.git/worktrees/wt/commondir': '../..' }, [])
  assert.equal(mainWorktree('/r/wt', bare), null)
  const junk = fakeFs({ '/r/wt/.git': 'nonsense' }, [])
  assert.equal(mainWorktree('/r/wt', junk), null)
})

test('meta: records where a page was shown, kept by updates', () => {
  const now = new Date('2026-12-16T10:00:00Z')
  const m = newMeta(ID, 'Progress', now, { projectRoot: 'C:\\p', cwd: 'C:\\slots\\s1' })
  const back = parseMeta(metaText(m))!
  assert.equal(back.projectRoot, 'C:\\p')
  assert.equal(back.cwd, 'C:\\slots\\s1')
  assert.equal(parseMeta(metaText(newMeta(ID, 't', now, { projectRoot: null })))!.projectRoot, null)
  assert.equal(parseMeta(JSON.stringify({ id: ID, revision: 1 }))!.projectRoot, undefined, 'a 0.5 meta: not recorded')
  const up = nextMeta(back, ID, 'Progress 2', new Date('2026-12-16T10:05:00Z'))
  assert.equal(up.revision, 2)
  assert.equal(up.projectRoot, 'C:\\p')
  assert.equal(up.cwd, 'C:\\slots\\s1')
})

test('metaAfterData: data revision and time, updatedAt = latest change, page revision kept', () => {
  const m = newMeta(ID, 'P', new Date('2026-12-16T10:00:00Z'), { projectRoot: '/p' })
  const d = nextData(null, { done: 3 }, {}, new Date('2026-12-16T10:02:00Z'))
  assert.ok(d.ok)
  if (!d.ok) return
  const after = metaAfterData(m, ID, d.file)
  assert.equal(after.revision, 1)
  assert.equal(after.dataRevision, 1)
  assert.equal(after.dataUpdatedAt, '2026-12-16T10:02:00.000Z')
  assert.equal(after.updatedAt, '2026-12-16T10:02:00.000Z')
  assert.equal(after.projectRoot, '/p')
  // An older data time never moves updatedAt back.
  const later = { ...after, updatedAt: '2026-12-16T11:00:00.000Z' }
  const d2 = nextData(d.file, { done: 4 }, {}, new Date('2026-12-16T10:30:00Z'))
  if (!d2.ok) return
  const a2 = metaAfterData(later, ID, d2.file)
  assert.equal(a2.updatedAt, '2026-12-16T11:00:00.000Z')
  assert.equal(a2.dataRevision, 2)
  // A page without meta gets one.
  const fresh = metaAfterData(null, ID, d.file, 'Title')
  assert.equal(fresh.title, 'Title')
  assert.equal(fresh.revision, 1)
  assert.equal(parseMeta(metaText(fresh))!.dataRevision, 1)
  // An update keeps the data state.
  assert.equal(nextMeta(after, ID, 'P').dataRevision, 1)
})

test('answerLocation: a page of the app-wide store answers there, from any project', () => {
  assert.deepEqual(answerLocation('C:\\data\\plugins\\agent-chat\\renders\\x.html', { scope: 'pluginData', rel: `renders/${ID}.html` }, { projectRoot: '/other' }, false), {
    scope: 'pluginData',
    dir: 'renders',
    projectRoot: null,
    guardRoot: null,
    readOnly: null,
  })
})

test('show data --append: a log grows, the rest merges', async () => {
  const { parseDataArgs } = await import('../src/show/live.ts')
  const a = parseDataArgs(['x', '{"log":["a"]}', '--append', 'log', '--append=events'])
  assert.ok(a.ok)
  if (a.ok) assert.deepEqual(a.args.append, ['log', 'events'])
  assert.match((parseDataArgs(['x', '{}', '--append']) as { error: string }).error, /needs a key/)
  assert.match((parseDataArgs(['x', '{}', '--append', 'log', '--replace']) as { error: string }).error, /do not go together/)
  const d1 = nextData(null, { log: 'first', now: 'build' }, { append: ['log'] })
  assert.ok(d1.ok)
  if (!d1.ok) return
  assert.deepEqual(d1.file.data, { log: ['first'], now: 'build' })
  const d2 = nextData(d1.file, { log: ['second', 'third'], now: 'test' }, { append: ['log'] })
  assert.ok(d2.ok)
  if (!d2.ok) return
  assert.deepEqual(d2.file.data, { log: ['first', 'second', 'third'], now: 'test' })
  const d3 = nextData(d2.file, { log: ['x'] })
  assert.ok(d3.ok && JSON.stringify((d3.file.data as { log: string[] }).log) === '["x"]', 'without --append it replaces')
  const big = nextData({ revision: 1, updatedAt: '', data: { log: Array.from({ length: 500 }, (_, i) => i) } }, { log: [500, 501] }, { append: ['log'] })
  assert.ok(big.ok)
  if (big.ok) assert.deepEqual((big.file.data as { log: number[] }).log.slice(0, 1).concat((big.file.data as { log: number[] }).log.slice(-1)), [2, 501])
  assert.ok(!nextData(null, [1], { append: ['log'] }).ok)
})

test('worktreeAwareRoot: the main tree wins over an ancestor project, not over the worktree own project', async () => {
  const { worktreeAwareRoot, linkedWorktree } = await import('../src/show/store.ts')
  const wt = { root: 'C:/Users/me/slots/s1', main: 'C:/Users/me/proj' }
  assert.equal(worktreeAwareRoot('C:\\Users\\me', wt, true), 'C:/Users/me/proj', 'a home-folder project does not swallow the worktree')
  assert.equal(worktreeAwareRoot(null, wt, true), 'C:/Users/me/proj')
  assert.equal(worktreeAwareRoot('C:\\Users\\me\\slots\\s1', wt, true), 'C:\\Users\\me\\slots\\s1', 'the worktree is a project itself')
  assert.equal(worktreeAwareRoot('C:\\Users\\me', wt, false), 'C:\\Users\\me', 'main tree is no project')
  assert.equal(worktreeAwareRoot('/p', null, true), '/p')
  const io = fakeFs({ 'C:/w/s1/.git': 'gitdir: C:/w/proj/.git/worktrees/s1', 'C:/w/proj/.git/worktrees/s1/commondir': '../..' }, ['C:/w/proj/.git'])
  assert.deepEqual(linkedWorktree('C:/w/s1/a/b', io), { root: 'C:/w/s1', main: 'C:/w/proj' })
})
