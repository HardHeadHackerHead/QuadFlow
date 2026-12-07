import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildStack, parseCargoToml, parseGoMod, parsePubspec, parsePyproject, parseRequirements } from '../src/techStack.ts'
import { commentScore, computeQualityScore, densityScore, testScore } from '../src/score.ts'
import type { ScanResult } from '../src/types.ts'

test('Cargo.toml: dependency tables, dotted headers and target tables', () => {
  const toml = `
[package]
name = "app"
version = "1.0.0"

[dependencies]
serde = { version = "1", features = ["derive"] } # comment
tokio = "1"

[dev-dependencies]
insta = "1"

[dependencies.tauri]
version = "2"

[target.'cfg(windows)'.dependencies]
windows = "0.58"

[profile.release]
lto = true
`
  assert.deepEqual(parseCargoToml(toml).sort(), ['insta', 'serde', 'tauri', 'tokio', 'windows'])
})

test('pyproject: PEP 621 arrays and Poetry tables', () => {
  const pep = `
[project]
name = "x"
dependencies = [
  "fastapi>=0.100",
  "pydantic",
]
[project.optional-dependencies]
dev = ["pytest", "ruff"]
`
  assert.deepEqual(parsePyproject(pep), ['fastapi', 'pydantic', 'pytest', 'ruff'])
  const poetry = `
[tool.poetry.dependencies]
python = "^3.11"
django = "^5"
[tool.poetry.group.dev.dependencies]
black = "*"
`
  assert.deepEqual(parsePyproject(poetry), ['django', 'black'])
})

test('requirements, go.mod and pubspec', () => {
  assert.deepEqual(parseRequirements('# c\nflask==3.0\n-r other.txt\nrequests[socks]>=2\n'), ['flask', 'requests'])
  assert.deepEqual(parseGoMod('module x\n\nrequire github.com/a/b v1.0.0\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n\tgolang.org/x/sys v0.1.0 // indirect\n)\n'), [
    'github.com/a/b', 'github.com/gin-gonic/gin', 'golang.org/x/sys',
  ])
  assert.deepEqual(parsePubspec('name: app\ndependencies:\n  flutter:\n    sdk: flutter\n  http: ^1.0.0\ndev_dependencies:\n  flutter_test:\n    sdk: flutter\n'), ['flutter', 'http'])
})

test('buildStack names known tech once, keeps every dependency', () => {
  const stack = buildStack([
    { path: 'package.json', text: JSON.stringify({ dependencies: { react: '18', zustand: '5', 'left-pad': '1' }, devDependencies: { vite: '6', '@tauri-apps/cli': '2' } }) },
    { path: 'src-tauri/Cargo.toml', text: '[dependencies]\ntauri = "2"\nserde = "1"\n' },
    { path: 'README.md', text: 'not a manifest' },
  ])
  const labels = stack.items.map((t) => t.label)
  assert.deepEqual(labels.slice(0, 2), ['Tauri', 'React'], 'app platform first, then frameworks')
  assert.ok(labels.includes('Zustand') && labels.includes('Vite') && labels.includes('Serde'))
  assert.ok(!labels.includes('left-pad'))
  const tauri = stack.items.find((t) => t.label === 'Tauri')!
  assert.deepEqual(tauri.sources, ['package.json', 'src-tauri/Cargo.toml'])
  assert.equal(stack.dependencyCount, 7)
  assert.deepEqual(stack.ecosystems.map((g) => g.ecosystem), ['npm', 'cargo'])
})

test('broken manifests are skipped', () => {
  assert.equal(buildStack([{ path: 'package.json', text: '{ nope' }]).dependencyCount, 0)
})

const lines = (code: number, comments = 0) => ({ files: 1, code, comments, blanks: 0 })

function scan(overrides: Partial<ScanResult> = {}): ScanResult {
  return {
    engine: 'tokei',
    root: '/p',
    categories: { source: lines(1000, 120), markup: lines(0), styles: lines(0), config: lines(5000), docs: lines(0, 400), build: lines(0) },
    languages: [],
    testCode: 300,
    testFiles: 4,
    sourceFiles: 20,
    complexity: { medianDensity: 9, avgDensity: 10, total: 100, distribution: { low: 15, moderate: 5, high: 0, veryHigh: 0 } },
    topComplex: [],
    largest: [],
    directories: [],
    manifests: [],
    hasReadme: true,
    hasCi: false,
    durationMs: 5,
    ...overrides,
  }
}

test('score bands', () => {
  assert.equal(commentScore(0.1), 100)
  assert.equal(commentScore(0.04), 50)
  assert.equal(testScore(0.5), 100)
  assert.equal(testScore(0), 0)
  assert.equal(densityScore(8), 100)
  assert.equal(densityScore(20), 70)
})

test('config and docs lines do not dilute the comment ratio', () => {
  const s = computeQualityScore(scan())
  // 120 / 1120 ≈ 10.7 % comments of source, regardless of 5000 config lines.
  assert.equal(s.breakdown.comments.score, 100)
  // 300 test lines / 700 non-test lines ≈ 43 %
  assert.equal(s.breakdown.tests.score, 100)
  assert.equal(s.grade, 'A')
})

test('very complex files lower the complexity score', () => {
  const calm = computeQualityScore(scan()).breakdown.complexity.score
  const hot = computeQualityScore(scan({ complexity: { medianDensity: 9, avgDensity: 20, total: 1, distribution: { low: 10, moderate: 0, high: 0, veryHigh: 10 } } })).breakdown.complexity.score
  assert.equal(calm, 100)
  assert.equal(hot, 80)
})
