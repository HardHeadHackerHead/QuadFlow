import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupBySeverity, locationText, parseSarif, sarifPath } from '../src/sarif.ts'

const log = {
  version: '2.1.0',
  runs: [
    {
      tool: {
        driver: {
          name: 'Snitch',
          rules: [
            { id: 'SEC001', name: 'HardcodedSecret', defaultConfiguration: { level: 'error' }, messageStrings: { default: { text: 'Secret in {0}' } } },
            { id: 'SEC002', shortDescription: { text: 'Weak hash' } },
          ],
        },
      },
      originalUriBaseIds: { SRCROOT: { uri: 'file:///C:/proj/' } },
      results: [
        { ruleId: 'SEC002', message: { text: 'MD5 used' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'src/hash.ts', uriBaseId: 'SRCROOT' }, region: { startLine: 9 } } }] },
        { ruleId: 'SEC001', ruleIndex: 0, message: { id: 'default', arguments: ['config.ts'] }, locations: [{ physicalLocation: { artifactLocation: { uri: 'file:///C:/proj/src/config.ts' }, region: { startLine: 3, startColumn: 7 } } }] },
        { ruleId: 'SEC003', level: 'note', message: { text: 'Consider CSP' } },
        { ruleId: 'SEC004', level: 'none', message: { markdown: '**info**' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'docs/a%20b.md' } } }] },
      ],
    },
  ],
}

test('results with levels, rules, messages and locations', () => {
  const r = parseSarif(JSON.stringify(log), 'C:\\proj')
  assert.deepEqual(r.tools, ['Snitch'])
  assert.deepEqual(
    r.findings.map((f) => [f.level, f.ruleId, f.message, locationText(f)]),
    [
      ['warning', 'SEC002', 'MD5 used', 'src/hash.ts:9'],
      ['error', 'SEC001', 'Secret in config.ts', 'src/config.ts:3'],
      ['note', 'SEC003', 'Consider CSP', '(no location)'],
      ['note', 'SEC004', '**info**', 'docs/a b.md'],
    ],
  )
  assert.equal(r.findings[1].ruleName, 'HardcodedSecret')
  assert.equal(r.findings[1].column, 7)
  const g = groupBySeverity(r.findings)
  assert.deepEqual(g.map((x) => [x.level, x.findings.length]), [['error', 1], ['warning', 1], ['note', 2]])
})

test('not SARIF', () => {
  assert.throws(() => parseSarif('{'), /not valid JSON/)
  assert.throws(() => parseSarif('{"version":"2.1.0"}'), /no SARIF runs/)
  assert.deepEqual(parseSarif('{"runs":[]}').findings, [])
})

test('paths', () => {
  assert.equal(sarifPath('file:///home/me/p/src/a.ts', null, '/home/me/p'), 'src/a.ts')
  assert.equal(sarifPath('file:///home/me/other/a.ts', null, '/home/me/p'), '/home/me/other/a.ts')
  assert.equal(sarifPath('./src/a.ts', null, '/x'), 'src/a.ts')
  assert.equal(sarifPath('file:///c:/Proj/src/a.ts', null, 'C:\\proj'), 'src/a.ts', 'drive letters ignore case')
})
