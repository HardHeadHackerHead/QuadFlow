import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectArtifacts } from '../src/artifacts/model.ts'
import type { ChatItem } from '../src/transcript.ts'

const ok = (text = '', extra: Record<string, unknown> = {}) => ({ isError: false, text, images: [] as string[], ...extra })
const tool = (id: string, name: string, input: Record<string, unknown>, result: ReturnType<typeof ok> | null): ChatItem => ({ kind: 'tool', id, at: null, toolUseId: `t-${id}`, name, input, result })

test('collectArtifacts: files, pages, images and published links, newest first', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'u1', at: null, text: 'look', images: ['data:image/png;base64,AAA'] },
    tool('w1', 'Write', { file_path: 'C:/p/src/new.ts', content: 'a\nb\nc' }, ok('File created successfully at: C:/p/src/new.ts')),
    tool('e1', 'Edit', { file_path: 'C:/p/src/old.ts' }, ok('updated', { patch: [{ oldStart: 1, newStart: 1, lines: [' x', '-y', '+z', '+w'] }] })),
    tool('e2', 'Edit', { file_path: 'C:/p/src/new.ts' }, ok('updated', { patch: [{ oldStart: 1, newStart: 1, lines: ['+d'] }] })),
    tool('bad', 'Edit', { file_path: 'C:/p/src/fail.ts' }, { isError: true, text: 'no match', images: [] }),
    tool('s1', 'Bash', { command: 'quadflow show chart.html' }, ok('Shown in Agent Chat: Sizes (20261215-032707-j954-sizes)\nFile: x')),
    tool('r1', 'Read', { file_path: 'C:/p/shot.png' }, ok('', { images: ['data:image/png;base64,BBB'] })),
    tool('a1', 'Artifact', { file_path: 'C:/tmp/report.html' }, ok('Published: https://claude.ai/artifact/abc-123 (private)')),
  ]
  const a = collectArtifacts(items)
  assert.deepEqual(a.files.map((f) => [f.path, f.change, f.edits, f.added, f.removed, f.itemId]), [
    ['C:/p/src/new.ts', 'created', 2, 4, 0, 'e2'],
    ['C:/p/src/old.ts', 'edited', 1, 2, 1, 'e1'],
  ])
  assert.deepEqual(a.pages.map((p) => [p.title, p.itemId]), [['Sizes', 's1']])
  assert.deepEqual(a.images.map((i) => [i.label, i.itemId]), [['shot.png', 'r1'], ['Pasted image', 'u1']])
  assert.deepEqual(a.published.map((l) => [l.url, l.title]), [['https://claude.ai/artifact/abc-123', 'report.html']])
  assert.equal(a.total, 6)
})

test('collectArtifacts: an empty session has nothing', () => {
  assert.equal(collectArtifacts([]).total, 0)
})
