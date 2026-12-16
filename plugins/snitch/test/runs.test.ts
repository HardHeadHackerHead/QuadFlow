import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_RUNS, addRun, endRun, reconcileRuns, type Run } from '../src/runs.ts'

const run = (id: string, at = 1): Run => ({ terminalId: id, skill: 'snitch-ux', label: 'UX review', focus: null, startedAt: at })

test('runs: newest first, one per terminal, capped', () => {
  let list: Run[] = []
  for (let i = 0; i < MAX_RUNS + 3; i++) list = addRun(list, run(`t${i}`, i))
  assert.equal(list.length, MAX_RUNS)
  assert.equal(list[0].terminalId, `t${MAX_RUNS + 2}`)
  list = addRun(list, run('t5', 99))
  assert.equal(list.filter((r) => r.terminalId === 't5').length, 1)
  assert.equal(list[0].startedAt, 99)
})

test('runs end on exit or when their terminal is gone', () => {
  const list = [run('a'), run('b'), { ...run('c'), endedAt: 5 }]
  const r = reconcileRuns(list, new Set(['a']), 10)
  assert.deepEqual(r.map((x) => x.endedAt), [undefined, 10, 5])
  assert.deepEqual(endRun(r, 'a', 20).map((x) => x.endedAt), [20, 10, 5])
})
