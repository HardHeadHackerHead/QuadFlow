/** What kind of file a language is. Only `source` counts as lines of code. */
export type Category = 'source' | 'markup' | 'styles' | 'config' | 'docs' | 'build'

export const CATEGORIES: Category[] = ['source', 'markup', 'styles', 'config', 'docs', 'build']

export interface LineCounts {
  files: number
  code: number
  comments: number
  blanks: number
}

export interface EmbeddedStats {
  name: string
  code: number
  comments: number
}

export interface LanguageStats extends LineCounts {
  /** tokei's language name (`TypeScript`, `TSX`, `JSON`, …). */
  name: string
  category: Category
  testFiles: number
  /** Code lines that are tests (test files + Rust inline `#[cfg(test)]` modules). */
  testCode: number
  /** Average decision points per 100 code lines (source files with ≥ 20 code lines). */
  avgDensity: number
  /** Code inside this language's files in another language (e.g. code blocks in Markdown). */
  embedded: EmbeddedStats[]
  inaccurate: boolean
}

export interface FileStats {
  /** Relative to the project root, `/`-separated. */
  path: string
  language: string
  category: Category
  code: number
  comments: number
  blanks: number
  /** 1 + decision points (branches, loops, catch, `&&`/`||`, ternaries); comments and strings excluded. */
  complexity: number
  /** Complexity per 100 lines of code. */
  density: number
  isTest: boolean
  testCode: number
}

export interface ComplexityDistribution {
  low: number      // ≤ 10 per 100 lines
  moderate: number // ≤ 20
  high: number     // ≤ 30
  veryHigh: number // > 30
}

/** The scan, as the sidecar (tokei) returns it. */
export interface ScanResult {
  engine: 'tokei'
  root: string
  categories: Record<Category, LineCounts>
  languages: LanguageStats[]
  testCode: number
  testFiles: number
  sourceFiles: number
  complexity: {
    medianDensity: number
    avgDensity: number
    total: number
    distribution: ComplexityDistribution
  }
  topComplex: FileStats[]
  largest: FileStats[]
  directories: { path: string; files: number; code: number }[]
  /** Dependency manifests (package.json, Cargo.toml, …), relative paths. */
  manifests: string[]
  hasReadme: boolean
  hasCi: boolean
  durationMs: number
}

export type TechKind =
  | 'desktop' | 'framework' | 'ui' | 'state' | 'styling' | 'backend' | 'database'
  | 'build' | 'testing' | 'cli' | 'ai' | 'tooling'

export interface TechItem {
  label: string
  kind: TechKind
  /** Package names that matched. */
  packages: string[]
  /** Manifests it was found in. */
  sources: string[]
}

export interface DependencyGroup {
  ecosystem: string
  manifests: string[]
  dependencies: string[]
}

export interface TechStack {
  items: TechItem[]
  ecosystems: DependencyGroup[]
  dependencyCount: number
}

export type QualityGrade = 'A' | 'B' | 'C' | 'D' | 'F'

export interface ScorePart {
  score: number
  weight: number
  /** The measured value, already formatted for display. */
  label: string
}

export interface QualityScore {
  overall: number  // 0-100
  grade: QualityGrade
  breakdown: {
    comments: ScorePart
    tests: ScorePart
    complexity: ScorePart
    organization: ScorePart
  }
}

export interface CodeQualityMetrics {
  scan: ScanResult
  score: QualityScore
  stack: TechStack
  llmInsight?: string
}
