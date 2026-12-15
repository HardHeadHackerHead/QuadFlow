import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChunk, emptyTranscript } from '../src/parse.ts'
import { ENTER, PASTE_END, PASTE_START, encodeMessage, encodeMessageWithImages, encodeSendNow, hasMention } from '../src/interaction/input.ts'
import { ALT_M, CTRL_E, CTRL_S, CTRL_U, CTRL_X, SEND_NOW, SHIFT_TAB, UP, clearInputKeys } from '../src/composer/keys.ts'
import { CLAUDE_BUILTINS, CODEX_BUILTINS, builtinsFor, commandFromFile, filterCommands, firstLine, parseFrontmatter, slashQuery, sourceLabel, type SlashCommand } from '../src/composer/slash.ts'
import { absForAgent, extOf, gitignoreDirs, mentionQuery, mentionToken, pathForAgent, rankPaths, skipDir, tokenRanges, touchedFiles } from '../src/composer/mentions.ts'
import { IDLE, PULL_TIMEOUT_MS, failureText, pulledText, queueEditStep, survivors, type QueueEditState } from '../src/composer/queueEdit.ts'
import { NOT_BROWSING, caretAtEdge, promptHistory, stepHistory } from '../src/composer/history.ts'
import { modeFromScreen, modeLabel, normalizeMode } from '../src/composer/mode.ts'
import { contextFraction, contextWindowFor, formatTokens, matchModel, placeholderFor, sendAction } from '../src/composer/footer.ts'

// ---------------------------------------------------------------- keys / encodings

test('key sequences are the xterm ones', () => {
  assert.equal(UP, '\x1b[A')
  assert.equal(SHIFT_TAB, '\x1b[Z')
  assert.equal(ALT_M, '\x1bm')
  assert.deepEqual(SEND_NOW, ['\x18', '\x13'])
  assert.equal(CTRL_X, '\x18')
  assert.equal(CTRL_S, '\x13')
})

test('clearing the input box: end of line, then two Ctrl+U per line', () => {
  assert.deepEqual(clearInputKeys('one'), [CTRL_E, CTRL_U, CTRL_U])
  assert.deepEqual(clearInputKeys('a\nb\r\nc'), [CTRL_E, ...Array(6).fill(CTRL_U)])
  assert.deepEqual(clearInputKeys(''), [CTRL_E, CTRL_U, CTRL_U])
})

test('a single-line message with @mentions goes as a bracketed paste', () => {
  assert.deepEqual(encodeMessage('look at @src/a.ts'), ['look at @src/a.ts', ENTER])
  assert.deepEqual(encodeMessage('look at @src/a.ts', { paste: true }), [`${PASTE_START}look at @src/a.ts${PASTE_END}`, ENTER])
  assert.deepEqual(encodeMessageWithImages('see @a.ts', ['C:\\i.png'], { paste: true }), [`${PASTE_START}C:\\i.png${PASTE_END}`, ' ', `${PASTE_START}see @a.ts${PASTE_END}`, ENTER])
  assert.equal(hasMention('look at @src/a.ts'), true)
  assert.equal(hasMention('@a.ts first'), true)
  assert.equal(hasMention('mail me@example.com'), false)
  assert.equal(hasMention('a lone @ sign'), false)
})

test('send now: the text without its Enter, then Ctrl+X Ctrl+S', () => {
  assert.deepEqual(encodeSendNow(encodeMessage('hi'), SEND_NOW), ['hi', CTRL_X, CTRL_S])
  assert.deepEqual(encodeSendNow([], SEND_NOW), [CTRL_X, CTRL_S])
})

// ---------------------------------------------------------------- slash menu

test('front matter: plain, quoted, folded values; body fallback', () => {
  const md = '---\nname: deploy-app\ndescription: "Deploy the app: build, test, ship"\nargument-hint: [env]\nnotes: >\n  folded\n  text\n---\n# Title\n\nDo the thing.\n'
  const fm = parseFrontmatter(md)
  assert.equal(fm.name, 'deploy-app')
  assert.equal(fm.description, 'Deploy the app: build, test, ship')
  assert.equal(fm['argument-hint'], '[env]')
  assert.equal(fm.notes, 'folded text')
  assert.deepEqual(parseFrontmatter('no front matter'), {})
  assert.equal(firstLine(md), 'Do the thing.')
  assert.equal(firstLine('# Only\n\nBody line\n'), 'Body line')
})

test('command and skill files become menu entries', () => {
  const skill = commandFromFile('folder', '---\nname: tidy\ndescription: Tidy up\n---\n', { source: 'project', skill: true })
  assert.deepEqual(skill, { name: 'tidy', description: 'Tidy up', source: 'project', skill: true })
  const cmd = commandFromFile('review', 'Review the diff carefully.\n', { source: 'personal', skill: false, prefix: 'prompts:' })
  assert.deepEqual(cmd, { name: 'prompts:review', description: 'Review the diff carefully.', source: 'personal' })
  assert.equal(sourceLabel(skill), 'Project skill')
  assert.equal(sourceLabel(cmd), 'Personal command')
  assert.equal(sourceLabel(CLAUDE_BUILTINS[0]), 'Built-in')
})

test('slash query: only at the start, while the caret is in the command word', () => {
  assert.equal(slashQuery('/', 1), '')
  assert.equal(slashQuery('/comp', 5), 'comp')
  assert.equal(slashQuery('/comp', 3), 'co')
  assert.equal(slashQuery('/compact now', 12), null)
  assert.equal(slashQuery('hello /comp', 11), null)
  assert.equal(slashQuery('/x', 0), null)
})

test('filtering commands: exact, prefix, namespaced part, description; first duplicate wins', () => {
  const list: SlashCommand[] = [
    ...CLAUDE_BUILTINS,
    { name: 'myplugin:deploy-app', description: 'Deploy', source: 'personal' },
    { name: 'compact', description: 'shadowed', source: 'project' },
  ]
  assert.equal(filterCommands('compact', list)[0].name, 'compact')
  assert.equal(filterCommands('compact', list).filter((c) => c.name === 'compact').length, 1)
  assert.equal(filterCommands('compact', list)[0].source, 'builtin')
  assert.equal(filterCommands('mod', list)[0].name, 'model')
  assert.equal(filterCommands('deploy', list)[0].name, 'myplugin:deploy-app')
  assert.ok(filterCommands('review', list).some((c) => c.name === 'security-review'))
  assert.ok(filterCommands('grid', list).some((c) => c.name === 'context'), 'description match from 3 letters')
  assert.equal(filterCommands('zzzz', list).length, 0)
  assert.equal(filterCommands('', list).length, Math.min(50, list.length - 1))
})

test('built-ins per provider', () => {
  assert.equal(builtinsFor('claude-code'), CLAUDE_BUILTINS)
  assert.equal(builtinsFor('codex'), CODEX_BUILTINS)
  assert.deepEqual(builtinsFor('other'), [])
  for (const c of [...CLAUDE_BUILTINS, ...CODEX_BUILTINS]) {
    assert.match(c.name, /^[a-z-]+$/)
    assert.ok(c.description.length > 5 && c.description.length < 70, c.name)
  }
  assert.ok(!CLAUDE_BUILTINS.some((c) => c.name === 'clear' && c.noArgs), 'takes an optional name')
  assert.ok(CLAUDE_BUILTINS.find((c) => c.name === 'context')?.noArgs)
})

// ---------------------------------------------------------------- @ mentions

test('mention query: an @ at a word boundary up to the caret', () => {
  assert.deepEqual(mentionQuery('@', 1), { start: 0, query: '' })
  assert.deepEqual(mentionQuery('see @src/ro', 11), { start: 4, query: 'src/ro' })
  assert.deepEqual(mentionQuery('see @src/ro more', 11), { start: 4, query: 'src/ro' })
  assert.equal(mentionQuery('mail me@example.com', 19), null)
  assert.equal(mentionQuery('see @a.ts done', 14), null)
  assert.equal(mentionQuery('no mention', 5), null)
  assert.equal(mentionQuery('@"quoted', 8), null)
})

test('ranking: basename beats path, prefix beats fuzzy, boosts lift touched files', () => {
  const paths = ['src/ChatView.tsx', 'src/rows/Chat.tsx', 'src/interaction/Composer.tsx', 'docs/chat.md', 'src/', 'src/rows/', 'README.md']
  assert.equal(rankPaths('composer', paths)[0], 'src/interaction/Composer.tsx')
  assert.deepEqual(rankPaths('chat', paths).slice(0, 3), ['docs/chat.md', 'src/rows/Chat.tsx', 'src/ChatView.tsx'], 'prefix of the name, shorter first')
  assert.deepEqual(rankPaths('cmp', paths).slice(0, 1), ['src/interaction/Composer.tsx'])
  assert.equal(rankPaths('rows/', paths)[0], 'src/rows/')
  assert.equal(rankPaths('src/rows', paths)[0], 'src/rows/')
  assert.deepEqual(rankPaths('qqq', paths), [])
  const boost = new Map([['docs/chat.md', 30]])
  assert.equal(rankPaths('chat', paths, boost)[0], 'docs/chat.md')
  assert.deepEqual(rankPaths('', paths, boost), ['docs/chat.md'], 'empty query: only touched files')
  assert.equal(rankPaths('a', paths, undefined, 2).length, 2)
})

test('file index filters: built-in skip list and plain .gitignore names', () => {
  assert.equal(skipDir('node_modules', ''), true)
  assert.equal(skipDir('target', 'sub'), true)
  assert.equal(skipDir('.git', ''), true)
  assert.equal(skipDir('src', ''), false)
  const ig = gitignoreDirs('# c\nlogs/\n/tmp\n*.log\n!keep\nsub/dir\n\nreleases\n')
  assert.deepEqual([...ig.anywhere].sort(), ['logs', 'releases'])
  assert.deepEqual([...ig.root], ['tmp'])
  assert.equal(skipDir('logs', 'a/b', ig), true)
  assert.equal(skipDir('tmp', '', ig), true)
  assert.equal(skipDir('tmp', 'src', ig), false)
})

test('paths as the agent sees them', () => {
  assert.equal(mentionToken('src/a.ts'), '@src/a.ts')
  assert.equal(mentionToken('src\\a.ts'), '@src/a.ts')
  assert.equal(mentionToken('My Docs/a b.md'), '"My Docs/a b.md"')
  assert.equal(pathForAgent('src/a.ts', 'C:\\proj', 'C:\\proj'), 'src/a.ts')
  assert.equal(pathForAgent('pkg/x/a.ts', 'C:\\proj', 'C:/proj/pkg'), 'x/a.ts')
  assert.equal(pathForAgent('other/a.ts', 'C:\\proj', 'C:/proj/pkg'), 'C:/proj/other/a.ts')
  assert.equal(absForAgent('C:\\proj\\src\\a.ts', 'C:\\Proj'), 'src/a.ts')
  assert.equal(absForAgent('D:\\elsewhere\\a.ts', 'C:\\proj'), 'D:/elsewhere/a.ts')
  assert.equal(extOf('C:\\x\\Shot.PNG'), 'png')
  assert.equal(extOf('.gitignore'), '')
})

test('files the session touched, project-relative', () => {
  const items = [
    { kind: 'tool', name: 'Edit', input: { file_path: 'C:\\proj\\src\\a.ts' } },
    { kind: 'tool', name: 'Bash', input: { command: 'ls' } },
    { kind: 'tool', name: 'Write', input: { file_path: 'C:/other/b.ts' } },
    { kind: 'user', text: 'hi' },
  ]
  assert.deepEqual(touchedFiles(items, 'C:\\proj'), ['src/a.ts'])
})

test('token ranges for the highlight layer', () => {
  assert.deepEqual(tokenRanges('/compact keep @src/a.ts and @b'), [
    { start: 0, end: 8, kind: 'command' },
    { start: 14, end: 23, kind: 'mention' },
    { start: 28, end: 30, kind: 'mention' },
  ])
  assert.deepEqual(tokenRanges('mail me@x.com'), [])
})

// ---------------------------------------------------------------- queue editing

test('queue edit: pull → clear → done', () => {
  let s: QueueEditState = IDLE
  s = queueEditStep(s, { type: 'start', texts: ['one', 'two'], pops: 2, now: 0, intent: { kind: 'edit' } })
  assert.equal(s.phase, 'pulling')
  // The transcript has not recorded the pull yet.
  assert.equal(queueEditStep(s, { type: 'observe', pops: 2, queued: 2, now: 500 }), s)
  s = queueEditStep(s, { type: 'observe', pops: 3, queued: 0, now: 600 })
  assert.deepEqual(s, { phase: 'clearing', texts: ['one', 'two'], intent: { kind: 'edit' } })
  assert.equal(queueEditStep(s, { type: 'observe', pops: 3, queued: 0, now: 700 }), s, 'clearing ignores the transcript')
  s = queueEditStep(s, { type: 'cleared' })
  assert.deepEqual(s, { phase: 'done', texts: ['one', 'two'], intent: { kind: 'edit' } })
  assert.equal(queueEditStep(s, { type: 'reset' }), IDLE)
  assert.equal(pulledText(['one', 'two']), 'one\ntwo')
})

test('queue edit: taken by the agent, timeout, nothing queued', () => {
  const pulling = queueEditStep(IDLE, { type: 'start', texts: ['a'], pops: 0, now: 0, intent: { kind: 'remove', index: 0 } })
  assert.deepEqual(queueEditStep(pulling, { type: 'observe', pops: 0, queued: 0, now: 100 }), { phase: 'failed', reason: 'taken' })
  assert.deepEqual(queueEditStep(pulling, { type: 'observe', pops: 0, queued: 1, now: PULL_TIMEOUT_MS + 1 }), { phase: 'failed', reason: 'timeout' })
  assert.deepEqual(queueEditStep(IDLE, { type: 'start', texts: [], pops: 0, now: 0, intent: { kind: 'edit' } }), { phase: 'failed', reason: 'empty' })
  // A start while busy is ignored.
  assert.equal(queueEditStep(pulling, { type: 'start', texts: ['b'], pops: 0, now: 1, intent: { kind: 'edit' } }), pulling)
  assert.deepEqual(survivors(['a', 'b', 'c'], 1), ['a', 'c'])
  assert.match(failureText('timeout'), /terminal/)
})

test('the parser counts popAll and follows the permission mode', () => {
  const t = emptyTranscript()
  const L = (o: unknown) => JSON.stringify(o) + '\n'
  applyChunk(t, L({ type: 'queue-operation', operation: 'enqueue', content: 'fix it' }) + L({ type: 'queue-operation', operation: 'enqueue', content: 'and test' }))
  assert.equal(t.queued?.length, 2)
  assert.equal(t.meta?.queuePops, undefined)
  applyChunk(t, L({ type: 'queue-operation', operation: 'popAll' }))
  assert.equal(t.queued?.length, 0)
  assert.equal(t.meta?.queuePops, 1)
  // A popAll with nothing of yours queued is not counted.
  assert.equal(applyChunk(t, L({ type: 'queue-operation', operation: 'popAll' })), false)
  assert.equal(t.meta?.queuePops, 1)
  applyChunk(t, L({ type: 'permission-mode', permissionMode: 'plan', sessionId: 's' }))
  assert.equal(t.meta?.permissionMode, 'plan')
  applyChunk(t, L({ type: 'user', uuid: 'u1', permissionMode: 'acceptEdits', message: { role: 'user', content: 'hello' } }))
  assert.equal(t.meta?.permissionMode, 'acceptEdits')
  assert.equal(t.items.at(-1)?.kind, 'user')
  const rev = t.rev
  assert.equal(applyChunk(t, L({ type: 'permission-mode', permissionMode: 'acceptEdits' })), false)
  assert.equal(t.rev, rev)
})

// ---------------------------------------------------------------- history

test('prompt history and Up / Down stepping', () => {
  const h = promptHistory([
    { kind: 'user', text: 'first' },
    { kind: 'assistant', text: 'reply' },
    { kind: 'command', name: '/compact', args: 'keep tests' },
    { kind: 'user', text: 'first' },
    { kind: 'user', text: 'first' },
    { kind: 'command', name: 'clear', args: '' },
  ])
  assert.deepEqual(h, ['first', '/compact keep tests', 'first', '/clear'])
  let r = stepHistory(h, NOT_BROWSING, -1, 'draft')!
  assert.equal(r.text, '/clear')
  r = stepHistory(h, r.cursor, -1, r.text)!
  assert.equal(r.text, 'first')
  r = stepHistory(h, r.cursor, 1, r.text)!
  assert.equal(r.text, '/clear')
  r = stepHistory(h, r.cursor, 1, r.text)!
  assert.equal(r.text, 'draft')
  assert.deepEqual(r.cursor, NOT_BROWSING)
  assert.equal(stepHistory(h, NOT_BROWSING, 1, ''), null)
  assert.equal(stepHistory([], NOT_BROWSING, -1, ''), null)
  assert.equal(stepHistory(h, { index: 0, draft: '' }, -1, 'x'), null)
  assert.equal(caretAtEdge('a\nb', 1, -1), true)
  assert.equal(caretAtEdge('a\nb', 3, -1), false)
  assert.equal(caretAtEdge('a\nb', 3, 1), true)
})

// ---------------------------------------------------------------- mode / footer

test('permission mode from the terminal footer', () => {
  const screen = (...tail: string[]) => ['Claude Code', '', '> ', '─────', ...tail]
  assert.equal(modeFromScreen(screen('  ⏵⏵ accept edits on (shift+tab to cycle)')), 'acceptEdits')
  assert.equal(modeFromScreen(screen('  ⏸ plan mode on (shift+tab to cycle)')), 'plan')
  assert.equal(modeFromScreen(screen('  ⏵⏵ bypass permissions on (shift+tab to cycle)')), 'bypassPermissions')
  assert.equal(modeFromScreen(screen('  ⏵⏵ auto mode on (shift+tab to cycle)')), 'auto')
  assert.equal(modeFromScreen(screen('  ? for shortcuts')), 'default')
  assert.equal(modeFromScreen(screen('Do you want to proceed?', '❯ 1. Yes')), null)
  assert.equal(normalizeMode('acceptedits'), 'acceptEdits')
  assert.equal(normalizeMode('dontAsk'), null)
  assert.equal(modeLabel('plan'), 'Plan')
  assert.equal(modeLabel(undefined), 'Manual')
})

test('the one send button', () => {
  assert.equal(sendAction({ hasContent: false, working: false, disabled: false }), 'idle')
  assert.equal(sendAction({ hasContent: true, working: false, disabled: false }), 'send')
  assert.equal(sendAction({ hasContent: false, working: true, disabled: false }), 'stop')
  assert.equal(sendAction({ hasContent: true, working: true, disabled: false }), 'queue')
  assert.equal(sendAction({ hasContent: true, working: true, disabled: true }), 'idle')
})

test('context ring: window from the transcript, then the catalog', () => {
  const models = [
    { id: 'opus', label: 'Opus', shortLabel: null, contextWindow: 200_000 },
    { id: 'claude-sonnet-5-5', label: 'Sonnet', shortLabel: 'sonnet', contextWindow: 400_000 },
  ]
  assert.equal(matchModel('claude-sonnet-5-5-20261101', models)?.label, 'Sonnet')
  assert.equal(matchModel('CLAUDE-SONNET-5-5', models)?.label, 'Sonnet')
  assert.equal(matchModel(undefined, models), null)
  assert.equal(contextWindowFor(undefined, 'claude-sonnet-5-5', models), 400_000)
  assert.equal(contextWindowFor(undefined, 'claude-opus-5-5[1m]', models), 1_000_000)
  assert.equal(contextWindowFor(123, 'x', models), 123)
  assert.equal(contextWindowFor(undefined, 'unknown', models), null)
  assert.equal(contextFraction(50_000, 200_000), 0.25)
  assert.equal(contextFraction(500_000, 200_000), 1)
  assert.equal(contextFraction(5, null), null)
  assert.equal(formatTokens(950), '950')
  assert.equal(formatTokens(42_400), '42k')
  assert.equal(formatTokens(1_000_000), '1M')
  assert.equal(formatTokens(1_250_000), '1.3M')
})

test('placeholder names the agent', () => {
  const base = { agent: 'Codex', exited: false, unreachable: null, working: false, editingQueue: false }
  assert.match(placeholderFor(base), /^Message Codex/)
  assert.match(placeholderFor({ ...base, working: true }), /Codex is working/)
  assert.match(placeholderFor({ ...base, exited: true }), /exited/)
  assert.match(placeholderFor({ ...base, unreachable: 'denied' }), /denied/)
  assert.match(placeholderFor({ ...base, editingQueue: true }), /queued/)
})
