// The Code Quality tile: what the project is made of (source, tests, config, docs, …), the
// languages and the stack it's built with, complexity hot spots, tests and a quality grade.
// The scan itself runs in the plugin's tokei sidecar (see ./model.ts).
import { useEffect, useState, useCallback, useSyncExternalStore, type ReactNode } from 'react'
import type { PluginContext, TileProps } from '@quadflow/plugin-api'
import { codeQualityModel } from './model'
import { KIND_LABELS, KIND_ORDER } from './techStack'
import type { Category, CodeQualityMetrics, FileStats, LanguageStats, QualityGrade, ScanResult, TechItem } from './types'
import { CATEGORIES } from './types'

function useProjectRoot(ctx: PluginContext): string | null {
  return useSyncExternalStore(
    (cb) => ctx.project.onDidChange(cb),
    () => ctx.project.current()?.root ?? null,
  )
}

// ==================== Helpers ====================

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString()
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0)

function gradeColor(grade: QualityGrade): string {
  switch (grade) {
    case 'A': return '#22c55e'
    case 'B': return '#84cc16'
    case 'C': return '#eab308'
    case 'D': return '#f97316'
    case 'F': return '#ef4444'
  }
}

export const CATEGORY_META: Record<Category, { label: string; color: string; hint: string }> = {
  source: { label: 'Source code', color: '#06b6d4', hint: 'Program code (tests included)' },
  config: { label: 'Config & data', color: '#a78bfa', hint: 'JSON, YAML, TOML, XML, SQL, …' },
  docs: { label: 'Docs', color: '#f59e0b', hint: 'Markdown and text (prose lines)' },
  styles: { label: 'Styles', color: '#ec4899', hint: 'CSS, Sass, Less' },
  markup: { label: 'Markup', color: '#f97316', hint: 'HTML, SVG, templates' },
  build: { label: 'Build & infra', color: '#64748b', hint: 'Dockerfile, Makefile, CMake, Nix, …' },
}

/** Lines that matter for a category: prose is counted as comments by tokei, so docs use both. */
export const categoryLines = (scan: ScanResult, c: Category) =>
  c === 'docs' ? scan.categories.docs.code + scan.categories.docs.comments : scan.categories[c].code

const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: '#3178c6', TSX: '#3178c6', JavaScript: '#f1e05a', JSX: '#f1e05a', Rust: '#dea584',
  Python: '#3572a5', Go: '#00add8', Java: '#b07219', Kotlin: '#a97bff', Swift: '#f05138', 'C#': '#178600',
  C: '#555555', 'C Header': '#555555', 'C++': '#f34b7d', 'C++ Header': '#f34b7d', Ruby: '#701516', PHP: '#4f5d95',
  Dart: '#00b4ab', Lua: '#000080', Shell: '#89e051', BASH: '#89e051', PowerShell: '#012456', Vue: '#41b883',
  Svelte: '#ff3e00', HTML: '#e34c26', SVG: '#ff9a00', CSS: '#563d7c', Sass: '#c6538c', LESS: '#1d365d',
  JSON: '#8a8a8a', YAML: '#cb171e', TOML: '#9c4221', XML: '#0060ac', SQL: '#e38c00', Markdown: '#083fa1',
  'Plain Text': '#999999', Dockerfile: '#384d54', Makefile: '#427819',
}

function languageColor(name: string): string {
  if (LANGUAGE_COLORS[name]) return LANGUAGE_COLORS[name]
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360
  return `hsl(${h} 55% 55%)`
}

function densityLevel(d: number): { label: string; color: string } {
  if (d <= 10) return { label: 'Low', color: 'text-green-400' }
  if (d <= 20) return { label: 'Moderate', color: 'text-yellow-400' }
  if (d <= 30) return { label: 'High', color: 'text-orange-400' }
  return { label: 'Very high', color: 'text-red-400' }
}

const shortPath = (p: string) => p.split('/').slice(-3).join('/')

// ==================== Small components ====================

function Card({ title, right, children }: { title?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-vibe-bg-lighter rounded-lg p-4 border border-vibe-border">
      {title && (
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-medium">{title}</h3>
          {right && <span className="text-xs text-vibe-muted">{right}</span>}
        </div>
      )}
      {children}
    </div>
  )
}

function QualityGauge({ score, grade }: { score: number; grade: QualityGrade }) {
  const radius = 54
  const circumference = 2 * Math.PI * radius
  const offset = circumference - (score / 100) * circumference
  const color = gradeColor(grade)
  return (
    <div className="relative inline-flex items-center justify-center flex-shrink-0">
      <svg width="124" height="124" viewBox="0 0 140 140">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="currentColor" className="text-vibe-border" strokeWidth="10" />
        <circle
          cx="70" cy="70" r={radius} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round"
          strokeDasharray={circumference} strokeDashoffset={offset} transform="rotate(-90 70 70)"
          className="transition-all duration-1000"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-bold" style={{ color }}>{grade}</span>
        <span className="text-sm text-vibe-muted">{score}/100</span>
      </div>
    </div>
  )
}

function MetricCard({ label, value, sub, color }: { label: string; value: number | string; sub?: string; color: string }) {
  return (
    <div className="bg-vibe-bg rounded-lg p-2.5 border border-vibe-border min-w-0">
      <div className="flex items-center gap-1.5 mb-0.5">
        <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
        <span className="text-xs text-vibe-muted truncate">{label}</span>
      </div>
      <div className="text-lg font-bold text-vibe-text">{typeof value === 'number' ? formatNumber(value) : value}</div>
      {sub && <div className="text-[11px] text-vibe-muted truncate" title={sub}>{sub}</div>}
    </div>
  )
}

interface Segment { key: string; label: string; value: number; color: string }

function StackedBar({ segments, unit = 'lines' }: { segments: Segment[]; unit?: string }) {
  const total = segments.reduce((n, s) => n + s.value, 0)
  if (total === 0) return <div className="text-sm text-vibe-muted">Nothing to show</div>
  return (
    <div className="space-y-2">
      <div className="flex h-3 rounded-full overflow-hidden bg-vibe-bg">
        {segments.filter((s) => s.value > 0).map((s) => (
          <div
            key={s.key}
            className="h-full transition-all duration-500"
            style={{ width: `${(s.value / total) * 100}%`, backgroundColor: s.color }}
            title={`${s.label}: ${s.value.toLocaleString()} ${unit} (${pct(s.value, total)}%)`}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {segments.filter((s) => pct(s.value, total) >= 0.5).map((s) => (
          <div key={s.key} className="flex items-center gap-1.5 text-xs">
            <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
            <span className="text-vibe-muted">{s.label}</span>
            <span className="font-medium">{pct(s.value, total)}%</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function ScoreBar({ label, score, detail }: { label: string; score: number; detail: string }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm gap-2">
        <span className="text-vibe-muted">{label}</span>
        <span className="font-medium whitespace-nowrap">
          {score}<span className="text-vibe-muted text-xs ml-1">({detail})</span>
        </span>
      </div>
      <div className="h-2 bg-vibe-bg rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${score >= 70 ? 'bg-green-500' : score >= 40 ? 'bg-yellow-500' : 'bg-red-500'}`}
          style={{ width: `${score}%` }}
        />
      </div>
    </div>
  )
}

function HBar({ label, value, max, color, right, title }: { label: ReactNode; value: number; max: number; color: string; right: ReactNode; title?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs" title={title}>
      <span className="w-36 flex-shrink-0 truncate">{label}</span>
      <div className="flex-1 h-2 bg-vibe-bg rounded-full overflow-hidden">
        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${max > 0 ? (value / max) * 100 : 0}%`, backgroundColor: color }} />
      </div>
      <span className="w-20 text-right text-vibe-muted whitespace-nowrap">{right}</span>
    </div>
  )
}

function TechChip({ item }: { item: TechItem }) {
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full text-xs border border-vibe-border bg-vibe-bg"
      title={`${KIND_LABELS[item.kind]} — ${item.packages.join(', ')}\nfrom ${item.sources.join(', ')}`}
    >
      {item.label}
    </span>
  )
}

const th = 'pb-2 pr-2 text-xs text-vibe-muted font-medium'
const td = 'py-1.5 pr-2 text-xs'

function FileTable({ files, mode }: { files: FileStats[]; mode: 'complex' | 'large' }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-vibe-border">
            <th className={th}>File</th>
            <th className={th}>Lang</th>
            {mode === 'complex' ? <><th className={`${th} text-right`}>Complexity</th><th className={`${th} text-right`}>/100 lines</th></> : <th className={`${th} text-right`}>Comments</th>}
            <th className={`${th} text-right`}>Code</th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.path} className="border-b border-vibe-border/50 hover:bg-vibe-border/20">
              <td className={`${td} truncate max-w-[220px]`} title={f.path}>{shortPath(f.path)}{f.isTest && <span className="ml-1 text-green-400">test</span>}</td>
              <td className={`${td} text-vibe-muted`}>{f.language}</td>
              {mode === 'complex' ? (
                <>
                  <td className={`${td} text-right font-medium`}>{f.complexity}</td>
                  <td className={`${td} text-right ${densityLevel(f.density).color}`}>{f.density}</td>
                </>
              ) : <td className={`${td} text-right text-vibe-muted`}>{f.comments.toLocaleString()}</td>}
              <td className={`${td} text-right text-vibe-muted`}>{f.code.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ==================== Tabs ====================

function OverviewTab({ m, insight }: { m: CodeQualityMetrics; insight: ReactNode }) {
  const { scan, score, stack } = m
  const src = scan.categories.source
  const nonTest = src.code - scan.testCode
  const configLines = categoryLines(scan, 'config')
  const docsLines = categoryLines(scan, 'docs')
  const composition: Segment[] = CATEGORIES.map((c) => ({ key: c, label: CATEGORY_META[c].label, value: categoryLines(scan, c), color: CATEGORY_META[c].color }))
  const sourceLangs = scan.languages.filter((l) => l.category === 'source')
  const langSegments: Segment[] = sourceLangs.map((l) => ({ key: l.name, label: l.name, value: l.code, color: languageColor(l.name) }))
  const maxDir = Math.max(...scan.directories.map((d) => d.code), 1)
  const b = score.breakdown

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <QualityGauge score={score.overall} grade={score.grade} />
        <div className="flex-1 grid grid-cols-2 gap-2 min-w-0">
          <MetricCard label="Source code" value={nonTest} sub={`${src.files - scan.testFiles} files · ${formatNumber(src.comments)} comments`} color={CATEGORY_META.source.color} />
          <MetricCard label="Test code" value={scan.testCode} sub={`${scan.testFiles} test files · ${pct(scan.testCode, nonTest)}% of source`} color="#22c55e" />
          <MetricCard label="Config & data" value={configLines} sub={`${scan.categories.config.files} files`} color={CATEGORY_META.config.color} />
          <MetricCard label="Docs" value={docsLines} sub={`${scan.categories.docs.files} files`} color={CATEGORY_META.docs.color} />
        </div>
      </div>

      <Card title="What the project is made of" right={`${formatNumber(composition.reduce((n, s) => n + s.value, 0))} lines`}>
        <StackedBar segments={composition} />
      </Card>

      {stack.items.length > 0 && (
        <Card title="Built with" right={`${stack.dependencyCount} dependencies`}>
          <div className="flex flex-wrap gap-1.5">
            {stack.items.filter((t) => t.kind !== 'tooling').slice(0, 18).map((t) => <TechChip key={t.label} item={t} />)}
          </div>
        </Card>
      )}

      <Card title="Source languages">
        <StackedBar segments={langSegments} />
      </Card>

      {scan.directories.length > 1 && (
        <Card title="Where the code lives" right="source lines, tests excluded">
          <div className="space-y-1.5">
            {scan.directories.slice(0, 10).map((d) => (
              <HBar key={d.path} label={d.path} value={d.code} max={maxDir} color={CATEGORY_META.source.color} right={`${formatNumber(d.code)} · ${d.files}f`} title={`${d.path}: ${d.code.toLocaleString()} lines in ${d.files} files`} />
            ))}
          </div>
        </Card>
      )}

      <Card title="Score breakdown">
        <div className="space-y-3">
          <ScoreBar label="Comments (20%)" score={b.comments.score} detail={b.comments.label} />
          <ScoreBar label="Tests (30%)" score={b.tests.score} detail={b.tests.label} />
          <ScoreBar label="Complexity (30%)" score={b.complexity.score} detail={b.complexity.label} />
          <ScoreBar label="Organization (20%)" score={b.organization.score} detail={b.organization.label} />
        </div>
      </Card>

      {insight}
    </div>
  )
}

function LanguageTable({ langs, category }: { langs: LanguageStats[]; category: Category }) {
  const docs = category === 'docs'
  const total = langs.reduce((n, l) => n + (docs ? l.code + l.comments : l.code), 0)
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-vibe-border">
            <th className={th}>Language</th>
            <th className={`${th} text-right`}>Files</th>
            <th className={`${th} text-right`}>{docs ? 'Lines' : 'Code'}</th>
            {!docs && <th className={`${th} text-right`}>Comments</th>}
            <th className={`${th} text-right`}>Blank</th>
            <th className={`${th} text-right`}>%</th>
          </tr>
        </thead>
        <tbody>
          {langs.map((l) => {
            const lines = docs ? l.code + l.comments : l.code
            return [
              <tr key={l.name} className="border-b border-vibe-border/50">
                <td className={td}>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: languageColor(l.name) }} />
                    {l.name}
                    {l.testCode > 0 && <span className="text-green-400" title="test code lines">· {formatNumber(l.testCode)} test</span>}
                    {l.inaccurate && <span className="text-yellow-400" title="Some files could not be read fully">*</span>}
                  </span>
                </td>
                <td className={`${td} text-right text-vibe-muted`}>{l.files}</td>
                <td className={`${td} text-right font-medium`}>{lines.toLocaleString()}</td>
                {!docs && <td className={`${td} text-right text-vibe-muted`}>{l.comments.toLocaleString()}</td>}
                <td className={`${td} text-right text-vibe-muted`}>{l.blanks.toLocaleString()}</td>
                <td className={`${td} text-right`}>{pct(lines, total)}</td>
              </tr>,
              ...l.embedded.filter((e) => e.code > 0).sort((a, z) => z.code - a.code).map((e) => (
                <tr key={`${l.name}>${e.name}`} className="text-vibe-muted">
                  <td className={`${td} pl-6`} colSpan={2}>↳ {e.name} in {l.name}</td>
                  <td className={`${td} text-right`}>{e.code.toLocaleString()}</td>
                  <td className={td} colSpan={docs ? 2 : 3} />
                </tr>
              )),
            ]
          })}
        </tbody>
      </table>
    </div>
  )
}

function LanguagesTab({ scan }: { scan: ScanResult }) {
  return (
    <div className="space-y-4">
      {CATEGORIES.filter((c) => scan.categories[c].files > 0).map((c) => (
        <Card key={c} title={CATEGORY_META[c].label} right={`${CATEGORY_META[c].hint} · ${formatNumber(categoryLines(scan, c))} lines`}>
          <LanguageTable langs={scan.languages.filter((l) => l.category === c)} category={c} />
        </Card>
      ))}
      <p className="text-xs text-vibe-muted">
        Counted by tokei: comments inside lines and nested block comments are handled, and code blocks
        inside Markdown are listed under the Markdown row. Lock files and dependency folders are skipped.
      </p>
    </div>
  )
}

function StackTab({ m }: { m: CodeQualityMetrics }) {
  const { stack, scan } = m
  const [open, setOpen] = useState<string | null>(null)
  const kinds = KIND_ORDER.filter((k) => stack.items.some((t) => t.kind === k))
  return (
    <div className="space-y-4">
      {kinds.length === 0 && <Card><p className="text-sm text-vibe-muted">No known frameworks or libraries found in {scan.manifests.length} manifests.</p></Card>}
      {kinds.length > 0 && (
        <Card title="Technologies">
          <div className="space-y-3">
            {kinds.map((k) => (
              <div key={k} className="flex gap-3">
                <span className="text-xs text-vibe-muted w-28 flex-shrink-0 pt-1">{KIND_LABELS[k]}</span>
                <div className="flex flex-wrap gap-1.5">
                  {stack.items.filter((t) => t.kind === k).map((t) => <TechChip key={t.label} item={t} />)}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
      {stack.ecosystems.length > 0 && (
        <Card title="Dependencies" right={`${stack.dependencyCount} unique, ${scan.manifests.length} manifests`}>
          <div className="space-y-2">
            {stack.ecosystems.map((g) => (
              <div key={g.ecosystem}>
                <button className="w-full flex justify-between text-sm hover:text-vibe-text text-left" onClick={() => setOpen(open === g.ecosystem ? null : g.ecosystem)}>
                  <span>{open === g.ecosystem ? '▾' : '▸'} {g.ecosystem}</span>
                  <span className="text-xs text-vibe-muted">{g.dependencies.length} packages · {g.manifests.length} manifest{g.manifests.length === 1 ? '' : 's'}</span>
                </button>
                {open === g.ecosystem && (
                  <div className="mt-1.5 ml-4 space-y-1.5">
                    <div className="text-[11px] text-vibe-muted">{g.manifests.join(' · ')}</div>
                    <div className="flex flex-wrap gap-1">
                      {g.dependencies.map((d) => <span key={d} className="px-1.5 py-0.5 rounded bg-vibe-bg text-[11px] font-mono">{d}</span>)}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  )
}

function ComplexityTab({ scan }: { scan: ScanResult }) {
  const d = scan.complexity.distribution
  const total = d.low + d.moderate + d.high + d.veryHigh
  const buckets = [
    { label: 'Low (≤ 10)', count: d.low, color: '#22c55e' },
    { label: 'Moderate (11–20)', count: d.moderate, color: '#eab308' },
    { label: 'High (21–30)', count: d.high, color: '#f97316' },
    { label: 'Very high (> 30)', count: d.veryHigh, color: '#ef4444' },
  ]
  const max = Math.max(...buckets.map((b) => b.count), 1)
  const level = densityLevel(scan.complexity.medianDensity)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <MetricCard label="Median per 100 lines" value={scan.complexity.medianDensity} sub={level.label} color="#06b6d4" />
        <MetricCard label="Average per 100 lines" value={scan.complexity.avgDensity} sub={`${total} files rated`} color="#3b82f6" />
        <MetricCard label="Decision points" value={scan.complexity.total} sub="branches, loops, &&, ||" color="#a78bfa" />
      </div>
      <Card title="Files by complexity density" right="decision points per 100 code lines (files ≥ 20 lines)">
        <div className="space-y-1.5">
          {buckets.map((b) => <HBar key={b.label} label={b.label} value={b.count} max={max} color={b.color} right={`${b.count} (${Math.round(pct(b.count, total))}%)`} />)}
        </div>
      </Card>
      {scan.topComplex.length > 0 && <Card title="Most complex files"><FileTable files={scan.topComplex.slice(0, 15)} mode="complex" /></Card>}
      {scan.largest.length > 0 && <Card title="Largest files" right="by code lines, docs excluded"><FileTable files={scan.largest.slice(0, 15)} mode="large" /></Card>}
    </div>
  )
}

function TestsTab({ scan }: { scan: ScanResult }) {
  const src = scan.categories.source
  const nonTest = src.code - scan.testCode
  const langs = scan.languages.filter((l) => l.category === 'source' && l.code > 0)
  return (
    <div className="space-y-4">
      <Card>
        <div className="text-center">
          <div className="text-4xl font-bold text-vibe-text">{pct(scan.testCode, nonTest)}%</div>
          <div className="text-sm text-vibe-muted mt-1">Test code vs. source code</div>
          <div className="text-xs text-vibe-muted mt-2">
            {scan.testCode.toLocaleString()} test lines ({scan.testFiles} test files) / {nonTest.toLocaleString()} source lines ({scan.sourceFiles} files)
          </div>
        </div>
      </Card>
      <Card title="By language" right="test lines / source lines">
        <div className="space-y-1.5">
          {langs.map((l) => {
            const ratio = pct(l.testCode, l.code - l.testCode)
            return (
              <HBar
                key={l.name}
                label={l.name}
                value={Math.min(ratio, 100)}
                max={100}
                color={ratio >= 30 ? '#22c55e' : ratio >= 10 ? '#eab308' : '#ef4444'}
                right={`${ratio}%`}
                title={`${l.testCode.toLocaleString()} test lines in ${l.testFiles} test files`}
              />
            )
          })}
        </div>
      </Card>
      <p className="text-xs text-vibe-muted">
        Test code = files named <code>*.test.*</code>, <code>*.spec.*</code>, <code>*_test.*</code>, <code>test_*</code> or in
        a <code>test(s)</code>/<code>__tests__</code>/<code>spec</code>/<code>e2e</code> folder, plus Rust's inline
        <code> #[cfg(test)]</code> modules. This is a size ratio, not coverage.
      </p>
    </div>
  )
}

// ==================== Main Component ====================

type Tab = 'overview' | 'languages' | 'stack' | 'complexity' | 'tests'

const ICON_PATH = 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z'
const WARN_PATH = 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z'
const BULB_PATH = 'M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z'

function Icon({ d, className }: { d: string; className: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d={d} />
    </svg>
  )
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="h-full w-full flex items-center justify-center bg-vibe-bg">{children}</div>
}

export function CodeQualityTile({ ctx, visible }: TileProps) {
  const model = codeQualityModel(ctx)
  const metrics = model.use((s) => s.metrics)
  const isScanning = model.use((s) => s.isScanning)
  const error = model.use((s) => s.error)
  const pathWarning = model.use((s) => s.pathWarning)
  const llmInsightLoading = model.use((s) => s.llmInsightLoading)
  const llmError = model.use((s) => s.llmError)
  const { scan, forceScan, refresh, requestLlmInsight } = model

  const workingDir = useProjectRoot(ctx)
  const [activeTab, setActiveTab] = useState<Tab>('overview')

  // Scan when shown without results (on mount and after a project switch, which clears them).
  useEffect(() => {
    if (visible && workingDir && !metrics && !isScanning && !error && !pathWarning) {
      void scan()
    }
  }, [visible, workingDir, metrics, isScanning, error, pathWarning, scan])

  const handleRefresh = useCallback(() => {
    void refresh()
  }, [refresh])

  if (!workingDir) {
    return <Centered><p className="text-sm text-vibe-muted">Open a project to see its code quality.</p></Centered>
  }

  if (isScanning) {
    return (
      <Centered>
        <div className="text-center">
          <div className="animate-spin w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-vibe-text font-medium">Scanning project…</p>
        </div>
      </Centered>
    )
  }

  if (error) {
    return (
      <Centered>
        <div className="text-center max-w-sm">
          <Icon d={WARN_PATH} className="w-12 h-12 mx-auto mb-3 text-red-400" />
          <p className="text-vibe-text font-medium mb-2">Scan Failed</p>
          <p className="text-sm text-vibe-muted mb-4">{error}</p>
          <button onClick={handleRefresh} className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 rounded-lg text-sm transition-colors text-white">
            Try Again
          </button>
        </div>
      </Centered>
    )
  }

  if (pathWarning) {
    return (
      <Centered>
        <div className="text-center max-w-sm px-4">
          <Icon d={WARN_PATH} className="w-12 h-12 mx-auto mb-3 text-yellow-400" />
          <p className="text-vibe-text font-medium mb-2">Directory Warning</p>
          <div className="space-y-1.5 mb-3">
            {pathWarning.map((w, i) => <p key={i} className="text-sm text-vibe-muted">{w}</p>)}
          </div>
          <div className="bg-vibe-bg-lighter rounded-lg px-3 py-2 mb-4 border border-vibe-border">
            <p className="text-xs text-vibe-muted mb-0.5">Scan target</p>
            <p className="text-xs font-mono text-vibe-text truncate" title={workingDir}>{workingDir}</p>
          </div>
          <button onClick={() => void forceScan()} className="px-4 py-2 bg-yellow-600 hover:bg-yellow-500 rounded-lg text-sm transition-colors text-white">
            Scan Anyway
          </button>
        </div>
      </Centered>
    )
  }

  if (!metrics) {
    return (
      <Centered>
        <div className="text-center">
          <Icon d={ICON_PATH} className="w-12 h-12 mx-auto mb-3 text-cyan-400" />
          <p className="text-vibe-text font-medium mb-2">Code Quality</p>
          <p className="text-sm text-vibe-muted mb-4">Scan your project to see what it's made of</p>
          <button onClick={() => void scan()} className="px-4 py-2 bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-600 hover:to-blue-600 rounded-lg text-sm transition-colors text-white">
            Start Scan
          </button>
        </div>
      </Centered>
    )
  }

  const totalFiles = CATEGORIES.reduce((n, c) => n + metrics.scan.categories[c].files, 0)

  const insight = (
    <div className="bg-vibe-bg-lighter rounded-lg p-4 border border-vibe-border" data-testid="cq-insight">
      {llmError && !metrics.llmInsight && !llmInsightLoading && (
        <div className="mb-2 rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400" role="alert" data-testid="cq-insight-error">
          <span className="font-medium">AI insight unavailable:</span> {llmError}
        </div>
      )}
      {metrics.llmInsight ? (
        <div>
          <h3 className="text-sm font-medium mb-2 flex items-center gap-2">
            <Icon d={BULB_PATH} className="w-4 h-4 text-cyan-400" />
            AI Assessment
          </h3>
          <p className="text-sm text-vibe-muted leading-relaxed">{metrics.llmInsight}</p>
        </div>
      ) : (
        <button
          onClick={() => void requestLlmInsight()}
          data-testid="cq-insight-button"
          disabled={llmInsightLoading}
          className="w-full flex items-center justify-center gap-2 py-2 text-sm text-cyan-400 hover:text-cyan-300 transition-colors disabled:opacity-50"
        >
          {llmInsightLoading ? (
            <><div className="animate-spin w-4 h-4 border-2 border-cyan-400 border-t-transparent rounded-full" />Analyzing...</>
          ) : (
            <><Icon d={BULB_PATH} className="w-4 h-4" />Get AI Insight</>
          )}
        </button>
      )}
    </div>
  )

  const tabs: { id: Tab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'languages', label: 'Languages' },
    { id: 'stack', label: 'Stack' },
    { id: 'complexity', label: 'Complexity' },
    { id: 'tests', label: 'Tests' },
  ]

  return (
    <div className="h-full w-full flex flex-col bg-vibe-bg text-vibe-text overflow-hidden">
      <div className="flex-shrink-0 border-b border-vibe-border p-3">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Icon d={ICON_PATH} className="w-5 h-5 text-cyan-400" />
            <span className="font-medium">Code Quality</span>
            <span className="text-xs font-semibold" data-testid="cq-grade">{metrics.score.grade} · {totalFiles} files</span>
          </div>
          <button onClick={handleRefresh} className="p-1.5 text-vibe-muted hover:text-vibe-text rounded transition-colors" title="Rescan">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </button>
        </div>
        <div className="flex gap-1 p-1 bg-vibe-bg-lighter rounded-lg">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 px-2 py-1.5 text-xs font-medium rounded transition-colors ${
                activeTab === tab.id ? 'bg-gradient-to-r from-cyan-500 to-blue-500 text-white' : 'text-vibe-muted hover:text-vibe-text'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {activeTab === 'overview' && <OverviewTab m={metrics} insight={insight} />}
        {activeTab === 'languages' && <LanguagesTab scan={metrics.scan} />}
        {activeTab === 'stack' && <StackTab m={metrics} />}
        {activeTab === 'complexity' && <ComplexityTab scan={metrics.scan} />}
        {activeTab === 'tests' && <TestsTab scan={metrics.scan} />}
      </div>

      <div className="flex-shrink-0 border-t border-vibe-border px-3 py-2">
        <div className="flex items-center justify-between text-xs text-vibe-muted">
          <span>Counted by tokei in {metrics.scan.durationMs} ms</span>
          <span>{totalFiles} files · {metrics.scan.languages.length} languages</span>
        </div>
      </div>
    </div>
  )
}
