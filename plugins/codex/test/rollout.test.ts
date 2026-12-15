// node --test --experimental-strip-types plugins/codex/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  WORKTREE_END,
  WORKTREE_START,
  applyWorktreeRegion,
  contextUsageFromRollout,
  homeRelativeSessionPath,
  relativeToRoot,
  renderWorktreeRegion,
  usageFromRollout,
} from '../src/rollout.ts'

const meta = JSON.stringify({ type: 'session_meta', payload: { id: '01a1664a-57ae-7af1-92f9-aba4bb448849', cwd: 'C:\\p' } })
const tokenCount = (info: unknown, rate_limits: unknown = null) =>
  JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info, rate_limits } })
const info = (total: number, reasoning = 0, window = 475000) => ({
  total_token_usage: { total_tokens: total * 10 },
  last_token_usage: { input_tokens: total - 100, output_tokens: 100, reasoning_output_tokens: reasoning, total_tokens: total },
  model_context_window: window,
})

test('contextUsage: newest token_count with info wins', () => {
  const text = [meta, tokenCount(info(1000)), tokenCount(null), tokenCount(info(49607, 226)), tokenCount(null), ''].join('\n')
  assert.deepEqual(contextUsageFromRollout(text), { usedTokens: 49381, limitTokens: 475000, estimated: false })
})

test('contextUsage: estimate after the last compaction when no token info', () => {
  const big = JSON.stringify({ type: 'response_item', payload: { text: 'x'.repeat(4000) } })
  const small = JSON.stringify({ type: 'response_item', payload: { text: 'y'.repeat(400) } })
  const text = [meta, big, big, JSON.stringify({ type: 'compacted' }), small].join('\n')
  const u = contextUsageFromRollout(text)
  assert.ok(u && u.estimated && u.limitTokens === null)
  assert.equal(u.usedTokens, Math.round(small.length / 4))
  assert.equal(contextUsageFromRollout(''), null)
})

test('contextUsage: a truncated first line of a tail window is ignored', () => {
  const text = '_tokens":1}}}\n' + tokenCount(info(5000))
  assert.equal(contextUsageFromRollout(text)?.usedTokens, 5000)
})

test('usage: codex limit windows, labels, ms reset times, expired windows', () => {
  const now = 1_792_000_000_000
  const rl = {
    limit_id: 'codex',
    primary: { used_percent: 4.0, window_minutes: 300, resets_at: 1792735524 },
    secondary: { used_percent: 16.0, window_minutes: 10080, resets_at: 1791000000 },
    plan_type: 'plus',
  }
  const premium = { limit_id: 'premium', primary: { used_percent: 50, window_minutes: 60, resets_at: 1792735524 }, secondary: null }
  const premiumNull = { limit_id: 'premium', primary: null, secondary: null, plan_type: 'plus' }
  const text = [meta, tokenCount(info(10), rl), tokenCount(null, premium), tokenCount(null, premiumNull)].join('\n')
  // Every limit with data: the main `codex` limit first, then the others (newest event per limit).
  assert.deepEqual(usageFromRollout(text, now), {
    providerId: 'codex',
    fetchedAt: now,
    plan: 'plus',
    windows: [
      { id: 'primary', label: '5h', usedPercent: 4, resetsAt: 1792735524000 },
      { id: 'secondary', label: 'Weekly', usedPercent: 0 },
      { id: 'premium-primary', label: 'premium 1h', usedPercent: 50, resetsAt: 1792735524000 },
    ],
  })
  // A named non-main limit on its own.
  const named = { ...premium, limit_name: 'GPT-5 Pro', secondary: { used_percent: 7, window_minutes: 10080, resets_at: 1792735524 } }
  assert.deepEqual(
    usageFromRollout([meta, tokenCount(null, named)].join('\n'), now)?.windows.map((w) => [w.id, w.label]),
    [
      ['premium-primary', 'GPT-5 Pro 1h'],
      ['premium-secondary', 'GPT-5 Pro Weekly'],
    ],
  )
  // No rate-limit data at all.
  assert.equal(usageFromRollout([meta, tokenCount(info(1), { limit_id: 'codex', primary: null, secondary: null })].join('\n'), now), null)
})

test('usage: real codex-cli 0.163 token_count lines (fixture) → 5h + weekly', () => {
  // test/fixtures/rollout-token-count.txt (JSONL; `.txt` because *.jsonl is gitignored): the last token_count events of a real rollout (no
  // ids, paths or prompts in them); the newest one is a `premium` limit without windows.
  const text = readFileSync(new URL('./fixtures/rollout-token-count.txt', import.meta.url), 'utf8')
  const now = 1_792_790_000_000 // before both resets
  assert.deepEqual(usageFromRollout(text, now), {
    providerId: 'codex',
    fetchedAt: now,
    plan: 'plus',
    windows: [
      { id: 'primary', label: '5h', usedPercent: 99, resetsAt: 1792797597000 },
      { id: 'secondary', label: 'Weekly', usedPercent: 16, resetsAt: 1793384397000 },
    ],
  })
})

test('session path → home-relative', () => {
  assert.equal(
    homeRelativeSessionPath('C:\\Users\\me\\.codex\\sessions\\2026\\10\\22\\rollout-x.jsonl'),
    '.codex/sessions/2026/10/22/rollout-x.jsonl',
  )
  assert.equal(homeRelativeSessionPath('/home/me/.codex/sessions/a.jsonl'), '.codex/sessions/a.jsonl')
  assert.equal(homeRelativeSessionPath('/srv/codex-home/sessions/a.jsonl'), null)
  assert.equal(homeRelativeSessionPath('/home/me/.codex/../etc/passwd'), null)
})

test('worktree path relative to the project root', () => {
  assert.equal(relativeToRoot('C:\\Proj', 'c:\\proj\\.worktrees\\a'), '.worktrees/a')
  assert.equal(relativeToRoot('C:\\Proj\\', 'C:\\Proj'), '')
  assert.equal(relativeToRoot('C:\\Proj', 'C:\\Project2\\a'), null)
  assert.equal(relativeToRoot('/home/me/p', '/home/me/P/a'), null) // case-sensitive off Windows
  assert.equal(relativeToRoot('/home/me/p', '/home/me/p/w/../x'), null)
})

test('worktree region: render, append, replace idempotently, preserve outside content', () => {
  const r1 = renderWorktreeRegion({ allowedPaths: ['src/a.ts'], readOnlyPaths: ['docs'], coordinator: false }, '## Mission\nShip it.')
  assert.ok(r1.startsWith(WORKTREE_START) && r1.trimEnd().endsWith(WORKTREE_END))
  assert.match(r1, /`src\/a\.ts`/)
  assert.match(r1, /Read but never modify/)
  assert.match(r1, /Ship it\./)
  const coord = renderWorktreeRegion({ allowedPaths: ['x'], readOnlyPaths: [], coordinator: true }, '')
  assert.match(coord, /coordinator/)
  assert.doesNotMatch(coord, /`x`/)

  assert.equal(applyWorktreeRegion('', r1), r1)
  const user = '# Notes\r\nkeep me\r\n'
  const once = applyWorktreeRegion(user, r1)
  assert.ok(once.startsWith(user))
  const r2 = renderWorktreeRegion({ allowedPaths: [], readOnlyPaths: [], coordinator: false }, '')
  const twice = applyWorktreeRegion(once + 'tail\n', r2)
  assert.equal(twice, user + '\n' + r2 + 'tail\n')
  assert.equal(applyWorktreeRegion(twice, r2), twice)
  assert.throws(() => applyWorktreeRegion(WORKTREE_START + '\nbroken', r2), /without end marker/)
})

// ---- sessionInfo ----
import { rolloutPreview, threadNames } from '../src/rollout.ts'

const rec = (type: string, payload: object) => JSON.stringify({ type, payload })

test('threadNames: last line for an id wins, blanks ignored', () => {
  const m = threadNames(
    [
      JSON.stringify({ id: 'a', thread_name: 'update codex cli please' }),
      JSON.stringify({ id: 'a', thread_name: 'Update Codex CLI' }),
      JSON.stringify({ id: 'b', thread_name: '  ' }),
      '{"id":"c","thread_na',
    ].join('\n'),
  )
  assert.equal(m.get('a'), 'Update Codex CLI')
  assert.equal(m.has('b'), false)
  assert.equal(m.has('c'), false)
})

test('rolloutPreview: first typed prompt after injected context; answered; title', () => {
  const head = [
    rec('session_meta', { id: 'x', cwd: 'C:/p' }),
    rec('response_item', { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'rules' }] }),
    rec('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>cwd</environment_context>' }] }),
    rec('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Fix the\nflaky test' }] }),
    rec('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'On it' }] }),
  ].join('\n')
  assert.deepEqual(rolloutPreview(head, 'Flaky test fix', false), { title: 'Flaky test fix', firstPrompt: 'Fix the flaky test', empty: false })
  assert.equal(rolloutPreview(rec('event_msg', { type: 'user_message', message: 'Hello there' }), null, false).firstPrompt, 'Hello there')
})

test('rolloutPreview: nothing typed and no answer is empty', () => {
  const head = [rec('session_meta', { id: 'x' }), rec('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_instructions>x</user_instructions>' }] })].join('\n')
  assert.deepEqual(rolloutPreview(head, null, true), { title: null, firstPrompt: null, empty: true })
})

test('rolloutPreview: prompts starting with # are kept, injected AGENTS.md is not; partial reads are never empty', () => {
  const um = (t: string) => rec('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: t }] })
  assert.equal(rolloutPreview([um('# AGENTS.md instructions for E:/x'), um('# Email illustration: creator')].join(String.fromCharCode(10)), null, false).firstPrompt, '# Email illustration: creator')
  assert.equal(rolloutPreview(um('<environment_context/>'), null, false).empty, false)
})
