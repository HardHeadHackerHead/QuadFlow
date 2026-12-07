/**
 * Code Quality state, one model per plugin context (the pane and the flyout tile share it).
 *
 * The scan runs in the plugin's sidecar (`sidecar/`, tokei): `ctx.sidecar.request('scan', {root})`.
 * The UI then reads the dependency manifests the scan found (`ctx.fs`, `project` scope) to build
 * the "Built with" stack, and scores the result (./score.ts). The AI insight is a one-off question
 * to the Chat endpoint through `ctx.data.chat.ask` (`chatAsk`); a failing insight is shown in the tile.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { chatAsk, errorMessage } from '@quadflow/plugin-kit'
import { create as createZustand, type StoreApi, type UseBoundStore } from 'zustand'
import { validateProjectPath, type ScanFs } from './pathCheck'
import { computeQualityScore } from './score'
import { detectStack, KIND_LABELS } from './techStack'
import type { CodeQualityMetrics, ScanResult } from './types'

export interface CodeQualityState {
  /** Project root the metrics / warning belong to. */
  root: string | null
  metrics: CodeQualityMetrics | null
  isScanning: boolean
  error: string | null
  llmInsightLoading: boolean
  llmError: string | null
  pathWarning: string[] | null
}

export interface CodeQualityModel {
  store: UseBoundStore<StoreApi<CodeQualityState>>
  use<T>(sel: (s: CodeQualityState) => T): T
  /** Validate the project path, then scan (or show the path warning). */
  scan(): Promise<void>
  /** Scan without the path check ("Scan Anyway"). */
  forceScan(): Promise<void>
  refresh(): Promise<void>
  requestLlmInsight(): Promise<void>
}

/** `ctx.fs` with the `project` scope, for the path check. */
export function projectFs(ctx: PluginContext): ScanFs {
  return { stat: (p) => ctx.fs.stat(p, 'project') }
}

const models = new WeakMap<PluginContext, CodeQualityModel>()

export function codeQualityModel(ctx: PluginContext): CodeQualityModel {
  let m = models.get(ctx)
  if (!m) {
    m = create(ctx)
    models.set(ctx, m)
  }
  return m
}

/** A short text summary of a scan, for the AI insight prompt. */
export function summarize(m: CodeQualityMetrics): string {
  const { scan, score, stack } = m
  const c = scan.categories
  const lines = (k: keyof typeof c) => c[k].code + c[k].comments
  const stackLine = stack.items
    .slice(0, 12)
    .map((t) => `${t.label} (${KIND_LABELS[t.kind]})`)
    .join(', ')
  return [
    `Source code: ${c.source.code} lines in ${c.source.files} files, ${c.source.comments} comment lines; test code ${scan.testCode} lines (${scan.testFiles} test files)`,
    `Config/data: ${lines('config')} lines in ${c.config.files} files; docs: ${lines('docs')} lines in ${c.docs.files} files; styles: ${c.styles.code} lines`,
    `Languages: ${scan.languages.filter((l) => l.category === 'source').slice(0, 6).map((l) => `${l.name} ${l.code}`).join(', ')}`,
    `Built with: ${stackLine || 'no known frameworks'} (${stack.dependencyCount} dependencies)`,
    `Complexity: median ${scan.complexity.medianDensity} decision points per 100 lines; ${scan.complexity.distribution.veryHigh} very complex files`,
    `Largest areas: ${scan.directories.slice(0, 5).map((d) => `${d.path} ${d.code}`).join(', ')}`,
    `Quality score ${score.overall}/100 (${score.grade}): comments ${score.breakdown.comments.label}, tests ${score.breakdown.tests.label}`,
  ].join('\n')
}

function create(ctx: PluginContext): CodeQualityModel {
  const store = createZustand<CodeQualityState>()(() => ({
    root: null,
    metrics: null,
    isScanning: false,
    error: null,
    llmInsightLoading: false,
    llmError: null,
    pathWarning: null,
  }))
  const set = store.setState
  const get = store.getState

  const currentRoot = () => ctx.project.current()?.root ?? null

  async function forceScan() {
    if (get().isScanning) return
    const root = currentRoot()
    if (!root) {
      set({ error: 'No project is open. Open a project to scan it.', root: null })
      return
    }
    set({ root, isScanning: true, error: null, pathWarning: null, llmError: null })
    try {
      const scan = await ctx.sidecar.request<ScanResult>('scan', { root }, { timeoutMs: 120_000 })
      const stack = await detectStack(scan.manifests, (p) => ctx.fs.readText(p, 'project'))
      if (currentRoot() !== root) return
      set({ metrics: { scan, stack, score: computeQualityScore(scan) }, isScanning: false })
    } catch (e) {
      ctx.log.error('code quality scan failed', e)
      set({ error: errorMessage(e) || 'Failed to scan project', isScanning: false })
    } finally {
      if (get().isScanning && currentRoot() !== root) set({ isScanning: false })
    }
  }

  async function scan() {
    if (get().isScanning) return
    const root = currentRoot()
    if (!root) {
      set({ error: 'No project is open. Open a project to scan it.', root: null })
      return
    }
    try {
      const validation = await validateProjectPath(root, projectFs(ctx))
      if (!validation.safe) {
        set({ root, pathWarning: validation.warnings, metrics: null, error: null })
        return
      }
    } catch {
      // If validation itself fails, proceed with the scan anyway.
    }
    await forceScan()
  }

  async function requestLlmInsight() {
    const { metrics, llmInsightLoading } = get()
    if (!metrics || llmInsightLoading) return
    set({ llmInsightLoading: true, llmError: null })
    try {
      const insight = await chatAsk(
        ctx,
        `Here are the code quality metrics for this project:\n\n${summarize(metrics)}\n\nGive a brief 2-3 sentence assessment.`,
        {
          systemPrompt:
            'You are a senior software engineer reviewing code metrics. Give a concise 2-3 sentence assessment of what the project is and its health, based on the metrics provided. Be specific and actionable. Do not use markdown formatting.',
        },
      )
      set((s) => ({
        metrics: s.metrics ? { ...s.metrics, llmInsight: insight.trim() } : s.metrics,
        llmInsightLoading: false,
      }))
    } catch (e) {
      ctx.log.warn('code quality insight failed', e)
      set({ llmInsightLoading: false, llmError: errorMessage(e) || 'The AI insight request failed' })
    }
  }

  const model: CodeQualityModel = {
    store,
    use: (sel) => store(sel),
    scan,
    forceScan,
    async refresh() {
      set({ metrics: null, pathWarning: null, error: null, llmError: null })
      await scan()
    },
    requestLlmInsight,
  }

  // A project switch invalidates the old project's metrics; the tile rescans when visible.
  ctx.project.onDidChange((p) => {
    if ((p?.root ?? null) !== get().root) {
      set({ root: p?.root ?? null, metrics: null, pathWarning: null, error: null, llmError: null, isScanning: false })
    }
  })
  return model
}
