// node --test --experimental-strip-types "scripts/unit/*.test.ts"  (part of npm run check)
// src/agents/pendingResume.ts: a restored agent terminal keeps its Resume card across a project
// switch (its PTY is reattached, but the agent never started in it).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clearPendingResume, restoredAgentRunning } from '../../src/agents/pendingResume.ts'

test('fresh PTY waits for resume; reattaching does not count as running', () => {
  assert.equal(restoredAgentRunning('t1', false, true), false, 'restored after a restart: not running')
  assert.equal(restoredAgentRunning('t1', true, true), false, 'project switch and back: still not running')
  assert.equal(restoredAgentRunning('t1', true, true), false, 'and again')
})

test('once resumed (or closed), a reattached terminal runs its agent', () => {
  restoredAgentRunning('t2', false, true)
  clearPendingResume('t2')
  assert.equal(restoredAgentRunning('t2', true, true), true)
})

test('a reattached terminal never seen fresh runs its agent; plain shells never do', () => {
  assert.equal(restoredAgentRunning('t3', true, true), true)
  assert.equal(restoredAgentRunning('t4', false, false), false)
  assert.equal(restoredAgentRunning('t4', true, false), false)
})
