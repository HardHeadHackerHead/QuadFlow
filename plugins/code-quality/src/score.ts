/**
 * The quality score, from source code only (config, docs, styles and markup don't count).
 *
 *  - Comments (20%): comment lines / (code + comment lines) of source; 8–25 % is ideal.
 *  - Tests (30%): test code / non-test source code; ≥ 40 % is ideal.
 *  - Complexity (30%): median decision points per 100 lines (fair to big files), minus the share
 *    of files in the "very high" band.
 *  - Organization (20%): README, tests, docs, few very complex files, CI.
 */
import type { QualityGrade, QualityScore, ScanResult } from './types'

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(n)))
const lerp = (x: number, x0: number, x1: number, y0: number, y1: number) => y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)

export function commentScore(ratio: number): number {
  if (ratio >= 0.08 && ratio <= 0.25) return 100
  if (ratio < 0.08) return clamp((ratio / 0.08) * 100)
  return clamp(Math.max(50, lerp(ratio, 0.25, 0.5, 100, 50)))
}

export function testScore(ratio: number): number {
  if (ratio >= 0.4) return 100
  if (ratio >= 0.2) return clamp(lerp(ratio, 0.2, 0.4, 75, 100))
  if (ratio >= 0.05) return clamp(lerp(ratio, 0.05, 0.2, 35, 75))
  return clamp((ratio / 0.05) * 35)
}

export function densityScore(median: number): number {
  if (median <= 10) return 100
  if (median <= 20) return clamp(lerp(median, 10, 20, 100, 70))
  if (median <= 30) return clamp(lerp(median, 20, 30, 70, 40))
  return clamp(Math.max(10, lerp(median, 30, 50, 40, 10)))
}

export function gradeFor(overall: number): QualityGrade {
  if (overall >= 85) return 'A'
  if (overall >= 70) return 'B'
  if (overall >= 55) return 'C'
  if (overall >= 40) return 'D'
  return 'F'
}

export function computeQualityScore(scan: ScanResult): QualityScore {
  const src = scan.categories.source
  const commentRatio = src.code + src.comments > 0 ? src.comments / (src.code + src.comments) : 0
  const nonTest = src.code - scan.testCode
  const testRatio = nonTest > 0 ? scan.testCode / nonTest : 0

  const d = scan.complexity.distribution
  const rated = d.low + d.moderate + d.high + d.veryHigh
  const veryHighShare = rated > 0 ? d.veryHigh / rated : 0
  const complexity = clamp(densityScore(scan.complexity.medianDensity) - Math.min(20, veryHighShare * 100))

  let organization = 40
  if (scan.hasReadme) organization += 20
  if (scan.testFiles > 0 || scan.testCode > 0) organization += 15
  if (scan.categories.docs.files > 1) organization += 10
  if (veryHighShare < 0.05) organization += 10
  if (scan.hasCi) organization += 5
  organization = clamp(organization)

  const comments = commentScore(commentRatio)
  const tests = testScore(testRatio)
  const overall = Math.round(comments * 0.2 + tests * 0.3 + complexity * 0.3 + organization * 0.2)

  return {
    overall,
    grade: gradeFor(overall),
    breakdown: {
      comments: { score: comments, weight: 0.2, label: `${(commentRatio * 100).toFixed(1)}% of source lines` },
      tests: { score: tests, weight: 0.3, label: `${Math.round(testRatio * 100)}% test code` },
      complexity: { score: complexity, weight: 0.3, label: `median ${scan.complexity.medianDensity} / 100 lines` },
      organization: { score: organization, weight: 0.2, label: [scan.hasReadme && 'README', scan.categories.docs.files > 1 && 'docs', scan.hasCi && 'CI'].filter(Boolean).join(' · ') || 'no README' },
    },
  }
}
