/**
 * @quadflow/plugin-api — the QuadFlow plugin host API (plugin-system.md §6).
 *
 * One import for both isolation modes (§8.3, §8.4): this module only exports
 * `definePlugin`, types, constants and the React glue for the context object.
 * All functionality is reached through the `ctx` passed to `activate()` and to
 * tile components; the host builds it (trusted: `src/plugins/hostApi/` in the
 * host document, shared through the import map; sandboxed: the RPC client of
 * PL-6). Privileged calls are permission-checked in Rust (§7.1, §11.3) and
 * reject with a {@link HostError} (`code: 'permission_denied'`, …).
 *
 * Feature-detect with `ctx.api.has('<group>.<method>')` (§6.8), e.g.
 * `ctx.api.has('agents.launch')`.
 */
import { createContext, createElement, useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type * as G from './generated/types'
import type { Isolation, JsonValue, TileMode } from './generated/types'

export { PLUGIN_API_VERSION } from './version'

/** Domain types generated from Rust by tauri-specta (data-layer.md §9). */
export type * from './generated/types'

// ---------------------------------------------------------------------------
// §6.1 Plugin module contract
// ---------------------------------------------------------------------------

export interface PluginModule {
  activate?(ctx: PluginContext): void | Promise<void>
  deactivate?(): void | Promise<void>
  /** key = tile contribution id */
  tiles?: Record<string, ComponentType<TileProps>>
  miniWidgets?: Record<string, ComponentType<MiniWidgetProps>>
  settingsPages?: Record<string, ComponentType<SettingsPageProps>>
  commands?: Record<string, (ctx: PluginContext, args?: JsonValue) => unknown | Promise<unknown>>
  paletteProviders?: Record<string, PaletteProvider>
  /** key = `contributes.titleGenerators[].id` (API 1.3). */
  titleGenerators?: Record<string, TitleGenerator>
  /** agent-providers.md §4.2 (typed by AP-1). */
  agentProvider?: AgentProviderImpl
}

/** Identity helper that types a plugin module (`export default definePlugin({...})`). */
export function definePlugin(m: PluginModule): PluginModule {
  return m
}

/** A tool config as {@link UiApi.getToolConfig} returns it (API 1.4). */
export interface ToolConfigInfo {
  id: string
  name: string
  /** The tile / toolbar-item id in this plugin's manifest. */
  contributionId: string
  settings: Record<string, JsonValue>
}

export interface TileProps {
  ctx: PluginContext
  instance: { id: string; title: string; state: JsonValue }
  config: { id: string; name: string; settings: JsonValue }
  mode: TileMode
  visible: boolean
  setTitle(title: string): void
  /** Persisted with the tile instance (debounced). */
  setState(state: JsonValue): void
  setAttention(needsAttention: boolean): void
  close(): void
}
/**
 * API 1.5 — the terminal a `contributes.terminalViews` tile is showing. The host puts it in the
 * tile's `instance.state.terminal` (and refreshes it when, e.g., the agent session gets linked);
 * the rest of `instance.state` is the view's own state (`setState`, saved with the terminal).
 */
export interface TerminalViewContext {
  id: string
  /** The terminal's working directory (where the agent was started). */
  cwd: string
  title: string
  /** The agent running in it (`sessionId` once linked); `null` for a plain shell. */
  agent: G.AgentBinding | null
  /**
   * API 1.7 — the terminal was restored (e.g. after an app restart) and its `agent` is not running
   * yet: it waits to be resumed. A view whose manifest sets `handlesResume` offers that itself —
   * `agents.launch({ providerId, terminalId: id, placement: 'terminal', resumeSessionId, … })` —
   * and should not send input meanwhile; other views are covered by the host's Resume card.
   */
  resumePending?: boolean
}
/** {@link TerminalViewContext} of a tile rendered as a terminal view, else `null`. */
export function terminalViewContext(instance: TileProps['instance']): TerminalViewContext | null {
  const s = instance.state
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null
  const t = (s as Record<string, unknown>).terminal
  if (!t || typeof t !== 'object' || typeof (t as { id?: unknown }).id !== 'string') return null
  return t as unknown as TerminalViewContext
}
export interface MiniWidgetProps {
  ctx: PluginContext
  config: TileProps['config']
}
export interface SettingsPageProps {
  ctx: PluginContext
}

export interface PaletteItem {
  id: string
  title: string
  subtitle?: string
  keywords?: string[]
  run(): void | Promise<void>
}
export interface PaletteProvider {
  search(query: string, ctx: PluginContext): Promise<PaletteItem[]>
}

/** What the shell asks a {@link TitleGenerator} for (API 1.3). */
export interface TitleRequest {
  /** Text to summarize: an agent's first prompt, or a long session summary. */
  text: string
  /** Word range of the title (the user's "Word limit" setting). */
  minWords: number
  maxWords: number
  /** Terminal the title is for, when there is one. */
  terminalId?: string
}
/**
 * `contributes.titleGenerators[]` (API 1.3): generates short terminal titles.
 * The shell asks title generators first (in plugin-id order), then the agent
 * provider's `sessionTitle` hook, then the chat-API fallback. Resolve `null`
 * to pass (e.g. no model downloaded); a rejection is logged and also passes.
 */
export interface TitleGenerator {
  generate(req: TitleRequest, ctx: PluginContext): Promise<string | null>
}

// ---------------------------------------------------------------------------
// Agent-provider hooks (agent-providers.md §4.2). Declared in the manifest's
// `contributes.agentProvider.hooks`; the shell calls them through
// `src/agents/providerRegistry.ts`. Errors are logged and treated as "no data".
// ---------------------------------------------------------------------------

/** One rate-limit window of an account (e.g. "Current session", "Current week"). */
export interface AgentUsageWindow {
  id: string
  label: string
  /** 0–100. */
  usedPercent: number
  /** Epoch ms, when known. */
  resetsAt?: number
  /** Human text as reported by the agent CLI, e.g. "Resets 5pm (Europe/Berlin)". */
  resetsText?: string
}
export interface AgentUsageSnapshot {
  providerId: string
  /** Epoch ms. */
  fetchedAt: number
  plan?: string
  windows: AgentUsageWindow[]
}
export interface AgentContextUsage {
  usedTokens: number
  limitTokens: number | null
  estimated: boolean
}
export interface AgentWorktreeScope {
  /** Project-relative paths the agent may write (empty = unrestricted). */
  allowedPaths: string[]
  /** Paths the agent must never write. */
  readOnlyPaths: string[]
  /** Coordinators may not write files at all. */
  coordinator: boolean
}
/** §4.2 names. */
export type UsageSnapshot = AgentUsageSnapshot
export type ContextUsage = AgentContextUsage
export type WorktreeScope = AgentWorktreeScope

export interface AgentProviderImpl {
  /** Account usage / rate-limit windows. The host enforces a cooldown (≥ 60 s). */
  usage?(ctx: PluginContext): Promise<AgentUsageSnapshot | null>
  /** Context-window usage of a session (terminal header meter). */
  contextUsage?(ctx: PluginContext, s: { sessionId: string; sessionPath: string; model: string | null }): Promise<AgentContextUsage | null>
  /** Human title/summary for a session (terminal titles). */
  sessionTitle?(ctx: PluginContext, s: G.AgentSessionInfo): Promise<string | null>
  /**
   * API 1.6 — what a history list shows for one session: the agent's own title, the first
   * prompt a person typed, and whether the session is empty (nothing typed but commands such
   * as `/exit`). Read cheaply: history asks for many sessions at once.
   */
  sessionInfo?(ctx: PluginContext, s: G.AgentSessionInfo): Promise<AgentSessionPreview | null>
  /** Prepare a git worktree before an agent is launched in it (Missions). */
  prepareWorktree?(ctx: PluginContext, w: { worktreePath: string; scope: AgentWorktreeScope; contextMarkdown: string }): Promise<void>
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** `CoreError.code` values (data-layer.md §3). */
export type HostErrorCode = G.ErrorCode

/** Every rejected host call rejects with this (`instanceof HostError`). */
export class HostError extends Error {
  readonly code: HostErrorCode
  readonly details?: JsonValue
  constructor(code: HostErrorCode, message: string, details?: JsonValue) {
    super(message)
    this.name = 'HostError'
    this.code = code
    this.details = details
  }
  /** The permission a `permission_denied` error names, if any. */
  get permission(): string | undefined {
    const d = this.details as { permission?: unknown } | undefined
    return typeof d?.permission === 'string' ? d.permission : undefined
  }
}

// ---------------------------------------------------------------------------
// §6.2 Context
// ---------------------------------------------------------------------------

export type Disposable = () => void

export interface Logger {
  debug(...a: unknown[]): void
  info(...a: unknown[]): void
  warn(...a: unknown[]): void
  error(...a: unknown[]): void
}

export interface ProjectInfo {
  id: string
  name: string
  root: string
  rootKey: string
  /** `null` until loaded, or when `.quadflow/config.json` cannot be read. */
  config: G.ProjectConfig_Serialize | null
}
export interface ProjectApi {
  current(): ProjectInfo | null
  list(): Promise<ProjectInfo[]>
  onDidChange(cb: (p: ProjectInfo | null) => void): Disposable
}
export interface WorkspaceInfo {
  id: string
  name: string
}
export interface WorkspaceApi {
  current(): WorkspaceInfo | null
  onDidChange(cb: (w: WorkspaceInfo | null) => void): Disposable
}

// ---------------------------------------------------------------------------
// §6.3 Data — every method takes an optional trailing `{ projectRoot }`
// (default: the active project; `project_not_found` if none).
// Permissions: `data:<domain>:read` / `data:<domain>:write`.
// ---------------------------------------------------------------------------

/** Trailing per-call options of project-scoped data methods. */
export interface DataCallOptions {
  projectRoot?: string
}
type P = DataCallOptions
type L<T> = G.ListResult<T>

export interface IdeasDataApi {
  list(q?: G.IdeaQuery_Deserialize, o?: P): Promise<L<G.Idea_Serialize>>
  get(id: string, o?: P): Promise<G.Idea_Serialize>
  stats(o?: P): Promise<G.IdeaStats>
  create(i: G.NewIdea_Deserialize, o?: P): Promise<G.Idea_Serialize>
  update(id: string, p: G.IdeaPatch_Deserialize, o?: P): Promise<G.Idea_Serialize>
  delete(id: string, o?: P): Promise<void>
  merge(ids: string[], keep: string, o?: P): Promise<G.Idea_Serialize>
  addTag(id: string, tag: string, o?: P): Promise<G.Idea_Serialize>
  removeTag(id: string, tag: string, o?: P): Promise<G.Idea_Serialize>
  /** Add `tag` to every idea in `ids` (one transaction; an unknown id writes nothing). API 1.1. */
  bulkTag(ids: string[], tag: string, o?: P): Promise<G.Idea_Serialize[]>
  addNote(id: string, body: string, o?: P): Promise<G.Idea_Serialize>
  deleteNote(id: string, noteId: string, o?: P): Promise<G.Idea_Serialize>
  addSuggestion(id: string, kind: G.SuggestionKind, text: string, o?: P): Promise<G.Idea_Serialize>
  resolveSuggestion(id: string, suggestionId: string, accept: boolean, o?: P): Promise<G.Idea_Serialize>
  deleteSuggestion(id: string, suggestionId: string, o?: P): Promise<G.Idea_Serialize>
  revert(id: string, o?: P): Promise<G.Idea_Serialize>
}

export interface IssuesDataApi {
  list(q?: G.IssueQuery_Deserialize, o?: P): Promise<L<G.Issue_Serialize>>
  /** `ref` = id, `CODE-n`, `n` or `#n`. */
  get(ref: string, o?: P): Promise<G.Issue_Serialize>
  create(i: G.NewIssue_Deserialize, o?: P): Promise<G.Issue_Serialize>
  update(ref: string, p: G.IssuePatch_Deserialize, o?: P): Promise<G.Issue_Serialize>
  setStatus(ref: string, s: G.IssueStatus, o?: P): Promise<G.Issue_Serialize>
  close(ref: string, o?: P): Promise<G.Issue_Serialize>
  reopen(ref: string, o?: P): Promise<G.Issue_Serialize>
  delete(ref: string, o?: P): Promise<void>
  addComment(ref: string, body: string, o?: P): Promise<G.Issue_Serialize>
  deleteComment(ref: string, commentId: string, o?: P): Promise<G.Issue_Serialize>
  toggleCriterion(ref: string, criterionId: string, checked?: boolean, o?: P): Promise<G.Issue_Serialize>
  claim(ref: string, claim: G.ClaimInput_Deserialize, o?: P): Promise<G.Issue_Serialize>
  heartbeat(ref: string, o?: P): Promise<G.Issue_Serialize>
  release(ref: string, o?: P): Promise<G.Issue_Serialize>
  /** `CODE-n` from the (current) project's code; synchronous, from the cached config. */
  displayRef(issue: Pick<G.Issue_Serialize, 'number'>, o?: P): string
  labels: {
    list(o?: P): Promise<G.Label_Serialize[]>
    upsert(l: G.Label_Deserialize, renameFrom?: string | null, o?: P): Promise<G.Label_Serialize[]>
    delete(name: string, o?: P): Promise<G.Label_Serialize[]>
  }
  epics: {
    list(o?: P): Promise<L<G.Epic_Serialize>>
    get(id: string, o?: P): Promise<G.Epic_Serialize>
    create(e: G.NewEpic_Deserialize, o?: P): Promise<G.Epic_Serialize>
    update(id: string, p: G.EpicPatch_Deserialize, o?: P): Promise<G.Epic_Serialize>
    delete(id: string, o?: P): Promise<void>
  }
}

export interface PlansDataApi {
  list(q?: G.PlanQuery_Deserialize, o?: P): Promise<L<G.Plan_Serialize>>
  get(id: string, o?: P): Promise<G.Plan_Serialize>
  create(i: G.NewPlan_Deserialize, o?: P): Promise<G.Plan_Serialize>
  update(id: string, p: G.PlanPatch_Deserialize, o?: P): Promise<G.Plan_Serialize>
  delete(id: string, o?: P): Promise<void>
  stepAdd(planId: string, s: G.NewPlanStep_Deserialize, o?: P): Promise<G.Plan_Serialize>
  stepUpdate(planId: string, stepId: string, p: G.PlanStepPatch_Deserialize, o?: P): Promise<G.Plan_Serialize>
  stepDelete(planId: string, stepId: string, o?: P): Promise<G.Plan_Serialize>
  stepsReorder(planId: string, ids: string[], o?: P): Promise<G.Plan_Serialize>
  commentAdd(planId: string, c: { body: string; kind: G.PlanCommentKind }, o?: P): Promise<G.Plan_Serialize>
  commentDelete(planId: string, commentId: string, o?: P): Promise<G.Plan_Serialize>
  /** Needs `data:plans:write` and `data:issues:write`. */
  promoteStep(planId: string, stepId: string, o?: P): Promise<G.PlanPromotion_Serialize>
  promoteAll(planId: string, o?: P): Promise<G.PlanPromotion_Serialize>
}

export interface DiscoveryDataApi {
  list(q?: G.DiscoveryQuery_Deserialize, o?: P): Promise<L<G.DiscoveryProject_Serialize>>
  get(id: string, o?: P): Promise<G.DiscoveryProject_Serialize>
  create(i: G.NewDiscoveryProject_Deserialize, o?: P): Promise<G.DiscoveryProject_Serialize>
  update(id: string, p: G.DiscoveryPatch_Deserialize, o?: P): Promise<G.DiscoveryProject_Serialize>
  delete(id: string, o?: P): Promise<void>
  itemAdd(id: string, i: G.NewDiscoveryItem_Deserialize, o?: P): Promise<G.DiscoveryProject_Serialize>
  itemUpdate(id: string, itemId: string, p: G.DiscoveryItemPatch_Deserialize, o?: P): Promise<G.DiscoveryProject_Serialize>
  itemDelete(id: string, itemId: string, o?: P): Promise<G.DiscoveryProject_Serialize>
  itemsReorder(id: string, itemIds: string[], o?: P): Promise<G.DiscoveryProject_Serialize>
  linked(id: string, o?: P): Promise<G.DiscoveryLinks_Serialize>
}

export interface ScriptsDataApi {
  list(q?: G.ScriptQuery_Deserialize, o?: P): Promise<L<G.Script_Serialize>>
  get(id: string, o?: P): Promise<G.Script_Serialize>
  create(i: G.ScriptInput_Deserialize, o?: P): Promise<G.Script_Serialize>
  update(id: string, p: G.ScriptPatch_Deserialize, o?: P): Promise<G.Script_Serialize>
  delete(id: string, o?: P): Promise<void>
  resolveCommand(id: string, opts?: G.ScriptResolveOptions_Deserialize, o?: P): Promise<G.ScriptResolvedCommand_Serialize>
  groups: {
    list(o?: P): Promise<L<G.ScriptGroup_Serialize>>
    get(id: string, o?: P): Promise<G.ScriptGroup_Serialize>
    create(g: G.ScriptGroupInput_Deserialize, o?: P): Promise<G.ScriptGroup_Serialize>
    update(id: string, p: G.ScriptGroupPatch_Deserialize, o?: P): Promise<G.ScriptGroup_Serialize>
    delete(id: string, o?: P): Promise<void>
    addMember(groupId: string, m: G.ScriptGroupMemberInput_Deserialize, o?: P): Promise<G.ScriptGroup_Serialize>
    removeMember(groupId: string, scriptId: string, o?: P): Promise<G.ScriptGroup_Serialize>
  }
  environments: {
    list(): Promise<G.TerminalEnvironment_Serialize[]>
    /** Needs `data:scripts:write` (stores detected environments). */
    detect(): Promise<G.TerminalEnvironment_Serialize[]>
  }
}

export interface ShipDataApi {
  configGet(o?: P): Promise<G.ShipConfig_Serialize | null>
  configSave(c: G.ShipConfig_Deserialize, o?: P): Promise<G.ShipConfig_Serialize>
  validate(o?: P): Promise<G.ShipValidation>
  status(o?: P): Promise<G.ShipStatus_Serialize>
  readiness(o?: P): Promise<G.ShipReadinessCheck_Serialize[]>
  /** Streams run events; resolves with the finished run. Answer `externalRequest` events with `externalComplete`. */
  run(opts: G.ShipRunOptions, onEvent: (e: G.ShipRunEvent_Serialize) => void, o?: P): Promise<G.ShipRun_Serialize>
  externalComplete(requestId: string, result: G.ShipExternalResult_Deserialize): Promise<void>
  abort(runId?: string | null, o?: P): Promise<G.ShipRun_Serialize>
  runs(o?: P): Promise<L<G.ShipRun_Serialize>>
  runGet(id: string, o?: P): Promise<G.ShipRun_Serialize>
  // ---- API 1.4: setup, diagnostics, recovery ----
  /** Built-in pipeline templates (`data:ship:read`). */
  templates(): Promise<G.ShipTemplateInfo_Serialize[]>
  /** Write a config from a template (`data:ship:write`; `force` overwrites an existing one). */
  init(options: G.ShipInitOptions_Deserialize, o?: P): Promise<G.ShipConfig_Serialize>
  /** Installed release tools and project facts that templates use. */
  detect(o?: P): Promise<G.ShipEnvDetection_Serialize>
  /** Config file / parse / version-file diagnostics. */
  diagnostics(o?: P): Promise<G.ShipDiagnostics_Serialize>
  /** Re-run one readiness check. */
  readinessOne(checkId: string, o?: P): Promise<G.ShipReadinessCheck_Serialize>
  /** Run the check's own fix command (`data:ship:write`); streams its output, resolves with the re-run check. */
  runFix(checkId: string, onLine: (l: G.ShipLineEvent) => void, o?: P): Promise<G.ShipReadinessCheck_Serialize>
  /** Delete the config (a backup is kept; `data:ship:write`). */
  configDelete(o?: P): Promise<G.ShipConfigDeleteResult_Serialize>
  /** Restore orphan `*.ship-bak` files of a crashed run (`data:ship:write`); returns the restored paths. */
  restoreBackups(o?: P): Promise<string[]>
}

export interface ChatDataApi {
  conversations(o?: { projectRootKey?: string | null }): Promise<G.ChatConversation[]>
  get(id: string): Promise<G.ChatConversation>
  create(i: G.ChatConversationCreate): Promise<G.ChatConversation>
  messages(id: string): Promise<G.ChatMessage[]>
  /** Streams `ChatStreamEvent`s; resolves with the final result. */
  send(id: string, content: string, onEvent: (e: G.ChatStreamEvent_Serialize) => void): Promise<G.ChatSendResult>
  rename(id: string, title: string): Promise<G.ChatConversation>
  delete(id: string): Promise<void>
  // ---- API 1.4 ----
  /**
   * Endpoint settings (namespace `chat`). `hasApiKey` is true when a key is stored — the Chat
   * plugin's secret `apiKey` (read first) or `chat.apiKey` from `quadflow chat key set`; the key
   * itself is never returned. Changes arrive as `settings` change events with `chat/<key>` ids.
   */
  settingsGet(): Promise<G.ChatSettings>
  /** `data:chat:write`. */
  settingsUpdate(patch: G.ChatSettingsPatch_Deserialize): Promise<G.ChatSettings>
  /** Models the configured endpoint offers (default timeout 5 s). */
  models(timeoutMs?: number | null): Promise<string[]>
  /**
   * One question to the configured endpoint; nothing is stored (`data:chat:write`, as it uses
   * the user's endpoint and key). Rejects with the host's error when the request fails.
   */
  ask(question: string, o?: { systemPrompt?: string | null; model?: string | null }): Promise<string>
}

export interface MissionsDataApi {
  list(q?: { status?: G.MissionStatus | null }, o?: P): Promise<L<G.Mission_Serialize>>
  get(id: string, o?: P): Promise<G.Mission_Serialize>
  create(i: G.NewMission_Deserialize, o?: P): Promise<G.Mission_Serialize>
  update(id: string, p: G.MissionPatch_Deserialize, o?: P): Promise<G.Mission_Serialize>
  delete(id: string, o?: P): Promise<void>
  progress(id: string, o?: P): Promise<G.MissionProgress>
  /** Needs `data:issues:read` too. */
  issues(id: string, o?: P): Promise<L<G.Issue_Serialize>>
  memberAdd(id: string, m: G.MissionMemberAddInput_Deserialize, o?: P): Promise<G.MissionMember_Serialize>
  memberUpdate(id: string, memberRef: string, p: G.MissionMemberPatch_Deserialize, o?: P): Promise<G.MissionMember_Serialize>
  memberRemove(id: string, memberRef: string, o?: P): Promise<void>
  messages(id: string, q?: G.MissionMessageQuery_Deserialize, o?: P): Promise<L<G.MissionMessage_Serialize>>
  send(id: string, m: G.NewMissionMessage_Deserialize, o?: P): Promise<G.MissionMessage_Serialize>
  activity(id: string, q?: { since?: string | null; limit?: number | null }, o?: P): Promise<L<G.MissionActivity_Serialize>>
  /** Needs `data:issues:write` too. */
  assignIssues(id: string, issueRefs: string[], o?: P): Promise<G.Issue_Serialize[]>
  claimNextIssue(id: string, memberRef: string, o?: P): Promise<G.Issue_Serialize | null>
  // ---- API 1.4 ----
  /** Record the human's decision on a coordinator proposal. */
  proposalSetStatus(id: string, proposalId: string, status: G.MissionProposalStatus, o?: P): Promise<G.MissionProposal_Serialize>
  /** Update a merge-queue entry (status, priority, skip reason). */
  mergeUpdate(id: string, entryId: string, patch: G.MissionMergeEntryPatch_Deserialize, o?: P): Promise<G.MissionMergeEntry_Serialize>
  /** Append to the mission's activity log. */
  logActivity(id: string, activity: G.NewMissionActivity_Deserialize, o?: P): Promise<G.MissionActivity_Serialize>
  /** Mark messages read for `reader` (`'human'` or a member id) up to `upTo` (default: the newest). */
  markRead(id: string, reader: string, upTo?: string | null, o?: P): Promise<G.MissionReads_Serialize>
  templates: {
    list(o?: P): Promise<L<G.MissionTemplate_Serialize>>
    upsert(t: G.MissionTemplateInput_Deserialize, o?: P): Promise<G.MissionTemplate_Serialize>
    delete(id: string, o?: P): Promise<void>
  }
  agentDefinitions: {
    list(): Promise<G.AgentDefinition[]>
    upsert(d: G.AgentDefinitionInput_Deserialize): Promise<G.AgentDefinition>
    delete(id: string): Promise<void>
  }
}

export interface DataApi {
  ideas: IdeasDataApi
  issues: IssuesDataApi
  plans: PlansDataApi
  discovery: DiscoveryDataApi
  scripts: ScriptsDataApi
  ship: ShipDataApi
  chat: ChatDataApi
  missions: MissionsDataApi
  projectConfig: {
    get(o?: P): Promise<G.ProjectConfig_Serialize>
    /** Needs `project:config:write`. */
    update(p: G.ProjectConfigPatch_Deserialize, o?: P): Promise<G.ProjectConfig_Serialize>
  }
  /** Change events of the given domains (each needs its `data:<domain>:read`). */
  onDidChange(filter: { domain: G.Domain | G.Domain[]; projectRoot?: string }, cb: (e: G.ChangeEvent) => void): Disposable
  /** Keep a non-active project's watcher alive (external edits produce events). */
  watchProject(projectRoot: string): Disposable
}

// ---------------------------------------------------------------------------
// §6.4 Terminals and agents
// ---------------------------------------------------------------------------

export interface SpawnTerminalOptions {
  /** Default: project root. */
  cwd?: string
  shell?: 'default' | 'cmd' | 'powershell' | 'pwsh' | 'bash' | 'zsh' | 'sh'
  /**
   * Absolute path of the shell executable (e.g. `scripts.resolveCommand().shellPath`,
   * Git Bash's `bash.exe`); overrides `shell` and the environment's shell. API 1.2.
   */
  shellPath?: string
  environmentId?: string
  env?: Record<string, string>
  cols?: number
  rows?: number
  /** Typed into the shell after start (user-authored content only). */
  initCommands?: string[]
  /** `'none'` = headless (default). */
  placement?: 'none' | 'tile' | 'split-active' | 'replace-empty'
  title?: string
}
export interface TerminalHandle {
  id: string
  pid: number | null
  cwd: string
}
export interface TerminalSummary {
  id: string
  title: string
  cwd: string
  ownerPluginId: string | null
  /**
   * The agent running in the terminal (provider, model, `sessionId` once linked), `null` for a
   * plain shell. Filled since API 1.5; follow later links with `agents.onSessionLinked`.
   */
  agent: G.AgentBinding | null
}
export interface TerminalsApi {
  /** `terminal:spawn` */
  spawn(o: SpawnTerminalOptions): Promise<TerminalHandle>
  /** Own terminals; all with `terminal:io`. */
  list(): Promise<TerminalSummary[]>
  /** Own, or `terminal:io`. */
  write(id: string, data: string): Promise<void>
  resize(id: string, cols: number, rows: number): Promise<void>
  kill(id: string): Promise<void>
  onData(id: string, cb: (chunk: string) => void): Disposable
  onExit(id: string, cb: (e: { code: number | null }) => void): Disposable
  /** Scrollback snapshot (own terminals from spawn; others from the first read on). */
  readBuffer(id: string, maxBytes?: number): Promise<string>
  /** Make the terminal the active one in the layout (own, or `terminal:io`). API 1.4. */
  focus(id: string): Promise<void>
  /** Trusted only: mount an xterm view of the terminal into `el`. */
  attach(id: string, el: HTMLElement): Disposable
}

/**
 * agent-providers.md §5 (generated from AP-1's core types). `isDefault` (API 1.4): the provider
 * `"default"` resolves to (setting `agents.defaultProvider`, else the first installed one).
 */
export type ProviderInfo = G.AgentProviderInfo & { isDefault: boolean }
/** Options of {@link AgentsApi.oneShot}. */
export interface AgentOneShotOptions {
  prompt: string
  /** Absolute existing directory; default: the active project's root. */
  cwd?: string
  /** Default: the default provider when it has a one-shot mode, else the first provider that has one. */
  providerId?: string
}
/** Options of {@link AgentsApi.prepareWorktree}. */
export interface AgentPrepareWorktreeOptions {
  /** Absolute existing directory (the agent's git worktree). */
  worktreePath: string
  contextMarkdown: string
  scope: AgentWorktreeScope
}
export type DetectionResult = G.AgentDetection
export type ModelInfo = G.AgentModelInfo
/** `AgentLaunchOptions` + the project to launch for (default: the active project). */
export type LaunchAgentOptions = G.AgentLaunchOptions & {
  projectRoot?: string
  /**
   * With `issueRef`: close the agent's terminal once the issue reaches `qa` /
   * `done` and the agent has exited (shell-side; default: the user's setting
   * "auto-close issue terminals"). API 1.2.
   */
  closeOnIssueDone?: boolean
}
export interface AgentLaunchHandle extends TerminalHandle {
  /** A new PTY was created (the host places it in the layout). */
  createdTerminal: boolean
  binding: G.AgentBinding
}
/** Options of {@link AgentsApi.usage}. */
export interface AgentUsageRequest {
  /** Only this provider (default: every provider whose manifest declares the `usage` hook). */
  providerId?: string
  /** Reuse a snapshot younger than this (seconds; clamped to ≥ 60, the host minimum). */
  cooldownSeconds?: number
  /** Re-run the hook unless the last run is younger than the host minimum (60 s). */
  force?: boolean
}
export interface AgentsApi {
  /** `agents:read` */
  providers(): Promise<ProviderInfo[]>
  detect(providerId: string): Promise<DetectionResult>
  models(providerId: string): Promise<ModelInfo[]>
  /**
   * `agents:read` — account usage windows from the providers' `usage` hooks
   * (agent-providers.md §4.2), run by the host with its cooldown. One snapshot
   * per provider that reported data; providers without data are left out.
   */
  usage(o?: AgentUsageRequest): Promise<AgentUsageSnapshot[]>
  /**
   * `agents:launch`. A terminal the launch creates (`createdTerminal`) belongs
   * to the calling plugin like a `terminals.spawn` one (API 1.2): it may
   * `onData` / `onExit` / `readBuffer` / `write` / `kill` it without `terminal:io`.
   */
  launch(o: LaunchAgentOptions): Promise<AgentLaunchHandle>
  /**
   * `agents:launch` (API 1.4) — run a prompt non-interactively (the provider's one-shot mode,
   * prompt on stdin) and resolve with its output.
   */
  oneShot(o: AgentOneShotOptions): Promise<string>
  /**
   * `agents:read` (API 1.4) — where every active provider keeps its session transcripts:
   * `glob` is relative to `root`; `cwdSegments` leading segments below `root` encode the project.
   */
  sessionRoots(): Promise<{ providerId: string; root: string; glob: string; cwdSegments: number }[]>
  /**
   * `agents:launch` (API 1.4) — run the provider's `prepareWorktree` hook (context file + file
   * scope) for an agent about to be launched in `worktreePath`. `providerId` may be `"default"`.
   * Resolves `false` when the provider declares no such hook.
   */
  prepareWorktree(providerId: string, w: AgentPrepareWorktreeOptions): Promise<boolean>
  onSessionLinked(cb: (e: { terminalId: string; providerId: string; sessionId: string }) => void): Disposable
  /**
   * `agents:read` (API 1.5) — the transcript file of one session, `null` when it does not exist
   * (yet). `cwd` is the directory the agent was started in (the terminal's `cwd`). Reading it needs
   * the matching `fs` permission: `fs:read:home` with `homePath` and the `home` scope, or `fs:read:any`
   * with `path` and the `absolute` scope.
   */
  sessionFile(o: { providerId: string; sessionId: string; cwd: string }): Promise<AgentSessionFile | null>
  /**
   * `agents:settings` (API 1.13) — the running agents QuadFlow started with this plugin's
   * `contributes.agentLaunch` settings, oldest first. `agentName` is the readable name core
   * gives the agent (`{agentName}`), the same for a resumed session.
   */
  launchedWith(): Promise<AgentLaunchedWith[]>
}
/** {@link AgentsApi.launchedWith} (API 1.13). */
export interface AgentLaunchedWith {
  terminalId: string
  providerId: string
  sessionId: string | null
  agentName: string
  cwd: string
  launchedAt: number
}
/** {@link AgentProviderImpl.sessionInfo} (API 1.6). */
export interface AgentSessionPreview {
  /** The agent's own name for the session (a rename, an AI title, a summary); `null` = none. */
  title: string | null
  /** The first message a person typed, on one line; `null` = none. */
  firstPrompt: string | null
  /** Nothing a person typed (only commands like `/exit`): history hides it by default. */
  empty: boolean
}

/** {@link AgentsApi.sessionFile} (API 1.5). */
export interface AgentSessionFile {
  /** Absolute path. */
  path: string
  /** Path relative to the user's home (`/`-separated), when inside it. */
  homePath: string | null
  size: number
  modifiedAt: number
}

/**
 * One of the plugin's own context modules (`contributes.agentContextDocs`) in
 * {@link PluginAgentContextState} (API 1.9).
 */
export interface PluginContextModule {
  /** Module id: `<pluginId>` or `<pluginId>.<docId>`. */
  id: string
  title: string
  /** On for the project. */
  enabled: boolean
  /** On for all projects. */
  global: boolean
  /** How many skills name this module. */
  skills: number
}
/** One of the plugin's skills (`agentSkills` or `agentSkillSources`) in {@link PluginAgentContextState}. */
export interface PluginContextSkill {
  id: string
  requires: string[]
  requiresAny: string[]
  /** `<pluginId>/<sourceId>` of the outside source it comes from; `null` for a bundled skill. */
  source: string | null
  /**
   * Its modules are on for the project (or for all projects) and it is not switched off: the
   * agents get it.
   */
  active: boolean
  /** Switched off for the project with {@link AgentContextApi.setSkill} (API 1.10; absent before). */
  disabled?: boolean
  /** Switched off for all projects (API 1.10; absent before). */
  disabledGlobal?: boolean
}
/** One of the plugin's `agentSkillSources` in {@link PluginAgentContextState}. */
export interface PluginSkillSourceStatus {
  id: string
  title: string
  /** GitHub `owner/repo`. */
  repo: string
  /** The pinned commit in effect (the `refSetting` value when it holds a SHA, else the manifest's). */
  ref: string
  /** The manifest's pin. */
  defaultRef: string
  refSetting: string | null
  license: string | null
  /** The pinned commit is downloaded. */
  cached: boolean
  /** The plugin holds `network:codeload.github.com`. */
  permitted: boolean
  /** Skill ids it provides. */
  skills: string[]
}
/** {@link AgentContextApi.state} (API 1.9). */
export interface PluginAgentContextState {
  modules: PluginContextModule[]
  skills: PluginContextSkill[]
  sources: PluginSkillSourceStatus[]
}
/**
 * API 1.9 — the plugin's **own** agent context modules (plugin-system.md §9.3): show and flip
 * them in the plugin's UI (e.g. one switch per group of skills), per project or for all
 * projects. No permission: only modules the plugin declares. `projectRoot` defaults to the active
 * project.
 */
export interface AgentContextApi {
  state(o?: { projectRoot?: string }): Promise<PluginAgentContextState>
  /**
   * Turn one of the plugin's modules on or off for the project (`allProjects`: for all projects).
   * Turning on a module whose skills come from an outside source downloads them first; offline,
   * it rejects (`external`) and the module stays off.
   */
  setModule(moduleId: string, enabled: boolean, o?: { allProjects?: boolean; projectRoot?: string }): Promise<PluginAgentContextState>
  /**
   * Re-sync the plugin's skills into the project's (and the user-wide) skills directories, e.g.
   * after moving the pin of an `agentSkillSources` entry through its `refSetting`: the new commit
   * is downloaded and unchanged copies are updated (edited ones are kept). Rejects when one of
   * the plugin's sources cannot be downloaded.
   */
  syncSkills(o?: { projectRoot?: string }): Promise<PluginAgentContextState>
  /**
   * API 1.10 — switch one of the plugin's own skills off (or on again) while its modules are on:
   * for the project (kept in `agentContext.disabledSkills` of `.quadflow/config.json`, shared with
   * the project) or, with `allProjects`, for every project (a skill switched off there is written
   * nowhere). An off skill is removed like one whose module went off; an edited copy is kept.
   * Feature-detect with `ctx.api.has('agentContext.setSkill')`.
   */
  setSkill(skillId: string, enabled: boolean, o?: { allProjects?: boolean; projectRoot?: string }): Promise<PluginAgentContextState>
}

// ---------------------------------------------------------------------------
// §6.5 Events, storage, settings, secrets
// ---------------------------------------------------------------------------

export type HostTopic =
  | 'project.changed'
  | 'workspace.changed'
  | 'theme.changed'
  | 'settings.changed'
  | 'terminal.created'
  | 'terminal.exited'
  | 'agent.sessionLinked'
  | 'plugin.activated'
  | 'plugin.deactivated'

export interface EventsApi {
  on(topic: HostTopic, cb: (payload: JsonValue) => void): Disposable
  /** Published as `"<pluginId>:<topic>"`. */
  emit(topic: string, payload?: JsonValue): void
  onPlugin(pluginId: string, topic: string, cb: (payload: JsonValue) => void): Disposable
}

export type StorageScope = 'global' | 'project'
/** plugin_kv; no permission needed; 1 MiB per value, 50 MiB per plugin. */
export interface StorageApi {
  get<T = JsonValue>(key: string, scope?: StorageScope): Promise<T | undefined>
  set(key: string, value: JsonValue, scope?: StorageScope): Promise<void>
  delete(key: string, scope?: StorageScope): Promise<void>
  keys(prefix?: string, scope?: StorageScope): Promise<string[]>
}
/** Namespace `plugin:<id>`; schema = `contributes.settings` (validated in Rust). */
export interface SettingsApi {
  /** Synchronous: cached snapshot (defaults from the schema included). */
  get<T = JsonValue>(key: string): T | undefined
  getAll(): Record<string, JsonValue>
  set(key: string, value: JsonValue): Promise<void>
  onDidChange(cb: (key: string, value: JsonValue) => void): Disposable
}
/** Permission `secrets`; keychain entries `plugin:<id>:<name>`. */
export interface SecretsApi {
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
  delete(name: string): Promise<void>
}

// ---------------------------------------------------------------------------
// §6.6 Notifications, fs, shell, http, clipboard
// ---------------------------------------------------------------------------

/** A button on a toast: runs one of this plugin's commands (`<plugin>/<command>`) with `args`. */
export interface ToastActionInput {
  label: string
  command: string
  args?: JsonValue
  /** API 1.14 — an icon of `@quadflow/ui` (`play`, `pause`, `skip-next`, `music`, `bell`, …). */
  icon?: string
  /** API 1.14 — show only the icon (the label becomes the tooltip). */
  iconOnly?: boolean
  /** API 1.14 — the filled, accented button. */
  primary?: boolean
  /** API 1.14 — keep the toast open after the click. */
  keepOpen?: boolean
}

/**
 * {@link NotificationsApi.toast}. `title`, `body`, `kind` and `action` work on every host; the
 * rest arrived with API 1.14 and older hosts ignore them (`api.has('notifications.dismissToast')`
 * tells you the host has them).
 */
export interface ToastInput {
  title: string
  body?: string
  kind?: 'info' | 'success' | 'warning' | 'error'
  action?: { label: string; command: string; args?: JsonValue }
  /** Same `id` = the same toast: showing it again updates it in place and restarts its timer. Per plugin. */
  id?: string
  /** A small all-caps line above the title ("NOW PLAYING"). */
  label?: string
  /** A second line under the title. */
  subtitle?: string
  /**
   * An image instead of the icon (cover art, avatar): a `data:image/…` URL, a path inside the
   * plugin (`assets/logo.png`), or an `https:` URL on a host the plugin has `network:` permission
   * for. Trusted plugins may also pass `blob:` and any `https:` URL.
   */
  image?: string
  imageShape?: 'square' | 'round'
  /** An icon of `@quadflow/ui` instead of the kind's. */
  icon?: string
  /** CSS colors: the stripe, label, buttons and bars; the media variant blends `accent` → `accent2`. */
  accent?: string
  accent2?: string
  /** Up to 4 buttons (after `action`, if given). */
  actions?: ToastActionInput[]
  /** Clicking the card runs this command, then closes it. */
  click?: { command: string; args?: JsonValue }
  /** ms; 0 = until dismissed. Default 4000, 6000 with buttons. */
  duration?: number
  /** 0…1: a progress bar (update it by showing the same `id` again). */
  progress?: number | null
  /** A shrinking bar showing the time left. */
  countdown?: boolean
  /** The close button (default true). */
  dismissible?: boolean
  /** `media`: a large image and colors from `accent`/`accent2` (now playing, photos). */
  variant?: 'default' | 'media'
}

export interface NotificationsApi {
  toast(t: ToastInput): void
  /** API 1.14 — close this plugin's toast shown with `id`. */
  dismissToast(id: string): void
  /** `notifications` */
  system(n: { title: string; body?: string }): Promise<void>
  /** Tile glow / taskbar flash. */
  attention(instanceId: string, on: boolean): void
  /**
   * API 1.11 — set (or with `null` clear) the plugin's attention item `id` for a project (default:
   * the active one; `projectRoot` for another, e.g. the project a CLI command runs in). The shell
   * shows a badge on that project in the sidebar until the item ends — cleared, expired
   * (`expiresInMs`, default 15 min, at most 24 h) or its `pid` exited — and, when the project is
   * not open, a toast with **Go there** (switches to it, then runs `action.command` with
   * `action.args`). `{project}` in `title` is replaced by the project's name. No permission; works
   * from a CLI-mode sidecar too (`host.call('notifications.projectAttention', { id, item })`).
   * Feature-detect with `ctx.api.has('notifications.projectAttention')`.
   */
  projectAttention(id: string, item: ProjectAttentionInput | null, o?: { projectRoot?: string }): Promise<G.ProjectAttention | null>
  /** API 1.11 — the plugin's own live attention items, in every project. */
  projectAttentionList(): Promise<G.ProjectAttention[]>
}

/** API 1.11 — an attention item to set ({@link NotificationsApi.projectAttention}). */
export interface ProjectAttentionInput {
  /** One line (badge tooltip, toast); `{project}` becomes the project's name. At most 300 characters. */
  title: string
  body?: string
  /** Run after **Go there** switched to the project: a command `<plugin>/<command>` and its args. */
  action?: { command: string; args?: JsonValue }
  /** Lifetime in ms (1 s … 24 h, default 15 min). */
  expiresInMs?: number
  /** The item ends when this process exits (a waiting CLI command passes its own `process.pid`). */
  pid?: number
}

export type FsScope = 'project' | 'pluginData' | 'projectPluginData' | 'projectPluginLocal' | 'home' | 'absolute'
export interface FsEntry {
  name: string
  kind: 'file' | 'dir'
  size: number
  modifiedAt: number
}
export interface FsStat {
  kind: 'file' | 'dir'
  size: number
  modifiedAt: number
}
/** Options of {@link FsApi.readRange} / {@link FsApi.tail} (API 1.5). */
export interface FsRangeOptions {
  /** Most bytes to read (default 1 MiB, at most 16 MiB). With `lines`, one line longer than this is still returned whole. */
  maxBytes?: number
  /**
   * Return only complete lines (cut after the last `
`). A partial last line — one the writer is
   * still appending — is left for the next read. Use it for JSONL and log files.
   */
  lines?: boolean
}
/** A chunk of a file (API 1.5). */
export interface FsRange {
  /** UTF-8 text of `[offset, nextOffset)`; invalid sequences are replaced. */
  text: string
  offset: number
  /** Pass this as `offset` to read on from where this chunk ended. */
  nextOffset: number
  /** File size when read. */
  size: number
  /** This read reached the end of the file (with `lines`: only a partial line, if anything, is left). */
  eof: boolean
  /** `offset` was past the end: the file shrank or was replaced. Nothing returned — start over (`0` or `tail`). */
  truncated: boolean
}
/**
 * Paths are relative to the scope root (default `'project'`); `..`, absolute
 * paths and symlink escapes are rejected in Rust. `'absolute'` needs
 * `fs:*:any` or a path picked with `ui.pickFile`. The project's `.quadflow/`
 * folder is not reachable through `'project'` (use `data.*`).
 */
export interface FsApi {
  readText(path: string, scope?: FsScope, o?: FsProjectOptions): Promise<string>
  readBytes(path: string, scope?: FsScope, o?: FsProjectOptions): Promise<Uint8Array>
  /**
   * API 1.5 — read from byte `offset` (default 0) on, for incremental reads of append-only files:
   * keep `nextOffset` and call again when `watch` reports a change. Same permission as `readText`.
   */
  readRange(path: string, scope?: FsScope, o?: FsRangeOptions & FsProjectOptions & { offset?: number }): Promise<FsRange>
  /** API 1.5 — the last `maxBytes` of the file (with `lines`: starting at a line start). Then `readRange` from `nextOffset`. */
  tail(path: string, scope?: FsScope, o?: FsRangeOptions & FsProjectOptions): Promise<FsRange>
  /** Atomic (data-layer.md §4.1); creates parent folders. */
  writeText(path: string, content: string, scope?: FsScope, o?: FsProjectOptions): Promise<void>
  writeBytes(path: string, content: Uint8Array, scope?: FsScope, o?: FsProjectOptions): Promise<void>
  list(path: string, scope?: FsScope, o?: FsProjectOptions): Promise<FsEntry[]>
  stat(path: string, scope?: FsScope, o?: FsProjectOptions): Promise<FsStat | null>
  remove(path: string, scope?: FsScope, o?: { recursive?: boolean } & FsProjectOptions): Promise<void>
  mkdir(path: string, scope?: FsScope, o?: FsProjectOptions): Promise<void>
  watch(path: string, scope: FsScope, cb: (e: { paths: string[] }) => void): Disposable
  /** API 1.11 — with an explicit project (see {@link FsProjectOptions}). */
  watch(path: string, scope: FsScope, o: FsProjectOptions, cb: (e: { paths: string[] }) => void): Disposable
}
/**
 * API 1.11 — the project of the `project`, `projectPluginData` and `projectPluginLocal` scopes:
 * default the active project; `projectRoot` names another QuadFlow project (a folder with its own
 * data folder, e.g. a worktree, or the project a tile belongs to while another one is open). The
 * same permissions apply; earlier hosts ignore it and use the active project.
 */
export interface FsProjectOptions {
  projectRoot?: string
}

export interface ExecOptions {
  /** Bare program name (resolved from PATH); needs `shell:exec:<program>`. */
  program: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  timeoutMs?: number
  stdin?: string
}
export type ShellSpawnEvent = { stream: 'stdout' | 'stderr'; data: string } | { exit: number | null }
export interface ShellApi {
  exec(o: ExecOptions): Promise<{ code: number | null; stdout: string; stderr: string }>
  spawn(o: ExecOptions, onEvent: (e: ShellSpawnEvent) => void): Promise<{ kill(): Promise<void> }>
  /** `shell:open-external` (http/https/mailto only). */
  openExternal(url: string): Promise<void>
  /** Read permission of the scope. */
  revealInFileManager(path: string, scope?: FsScope): Promise<void>
}

export interface HttpResponse {
  status: number
  headers: Record<string, string>
  body: Uint8Array
  text(): string
  json<T = JsonValue>(): T
}
/** `network:<host>` / `network:*`; executed in Rust; 50 MiB cap; redirects are returned, not followed. */
export interface HttpApi {
  fetch(
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; timeoutMs?: number },
  ): Promise<HttpResponse>
}
export interface ClipboardApi {
  /** `clipboard:read` */
  readText(): Promise<string>
  /** `clipboard:write` */
  writeText(t: string): Promise<void>
  writeImage(png: Uint8Array): Promise<void>
}

// ---------------------------------------------------------------------------
// §6.7 Sidecar, commands, UI, overlay, native
// ---------------------------------------------------------------------------

export interface SidecarStatus {
  state: 'stopped' | 'starting' | 'running' | 'restarting' | 'failed'
  restarts: number
  lastError?: string
  /** OS process id while running. */
  pid?: number
}
/**
 * The plugin's own sidecar process (plugin-system.md §10), declared in the
 * manifest's `sidecar`. `api.has('sidecar.request')` is true only for plugins
 * that declare one. Started on the first request/notify (or at startup for
 * `activation: "onStartup"`); restarted with backoff after a crash; `failed`
 * after 5 crashes in 5 minutes until `restart()`.
 */
export interface SidecarApi {
  /** Methods starting with `$/`, `host/`, `cli/`, `ui/` and the lifecycle methods are reserved. Default timeout 30 s. */
  request<T = JsonValue>(method: string, params?: JsonValue, opts?: { timeoutMs?: number }): Promise<T>
  notify(method: string, params?: JsonValue): void
  /** The sidecar's `ui/<method>` notifications. (Its `host/emit` goes to `ctx.events.onPlugin(<own id>, topic, …)`.) */
  onNotification(method: string, cb: (params: JsonValue) => void): Disposable
  status(): Promise<SidecarStatus>
  onStatus(cb: (s: SidecarStatus) => void): Disposable
  restart(): Promise<void>
  /** Last 200 lines of its stderr and `host/log` output. */
  logs(): Promise<string[]>
}
export interface CommandsApi {
  /** `id` must be declared in the manifest (`contributes.commands`). */
  register(id: string, handler: (args?: JsonValue) => unknown): Disposable
  /** `"<plugin>/<cmd>"` or `"core/<cmd>"`. */
  execute<T = unknown>(id: string, args?: JsonValue): Promise<T>
}

/** Resolved theme tokens (plugin-system.md §14.1; same shape as `@quadflow/ui` `ThemeSnapshot`). */
export interface ThemeSnapshot {
  mode: 'dark' | 'light'
  preference: 'dark' | 'light' | 'system'
  colors: Record<string, string>
  terminal: Record<string, string>
  scalars: Record<string, string>
}
export interface UiApi {
  /**
   * Resolves with the new tile instance id. `state` becomes the new tile's
   * `instance.state` (pane tiles; honoured since API 1.2 — `@quadflow/plugin-kit`
   * `openTileWithState` also covers older hosts).
   */
  openTile(
    contributionId: string,
    o?: { state?: JsonValue; placement?: 'split-active' | 'replace-empty' | 'flyout'; toolConfigId?: string },
  ): Promise<string>
  closeTile(instanceId: string): void
  focusTile(instanceId: string): void
  /**
   * One of this plugin's tiles was closed for good (not merely unmounted: hidden
   * flyouts, layout changes and workspace switches unmount tiles too). Release
   * what the tile owned — its PTY, child webview, … API 1.2; feature-detect with
   * `api.has('ui.onTileClosed')`.
   */
  onTileClosed(cb: (e: { instanceId: string; contributionId: string }) => void): Disposable
  /**
   * A tool config of one of this plugin's contributions (tile or toolbar item), e.g. the
   * `toolConfigId` a toolbar command receives; `null` for unknown ids or another plugin's. API 1.4.
   */
  getToolConfig(id: string): Promise<ToolConfigInfo | null>
  /**
   * Merge `settings` into that tool config's settings (the manifest `configSchema` fields; a key
   * set to `null` is removed) and resolve with the updated config. Own configs only. API 1.4.
   */
  updateToolConfigSettings(id: string, settings: Record<string, JsonValue>): Promise<ToolConfigInfo>
  confirm(o: { title: string; message: string; confirmLabel?: string; danger?: boolean }): Promise<boolean>
  prompt(o: { title: string; label?: string; initial?: string }): Promise<string | null>
  /** Open Settings at one of this plugin's `contributes.settingsPages` (API 1.4); unknown ids reject `not_found`. */
  openSettings(pageId: string): Promise<void>
  /**
   * API 1.5 — show one of this plugin's `contributes.terminalViews` in a terminal's tile:
   * `replace` (the view covers the terminal; default) or `split` (side by side). `viewId: null`
   * or `layout: 'terminal'` goes back to the terminal alone. Rejects `not_found` for unknown
   * terminals / views and `invalid_input` when the view does not apply to the terminal.
   */
  showTerminalView(o: { terminalId: string; viewId: string | null; layout?: 'terminal' | 'replace' | 'split' }): Promise<void>
  /**
   * API 1.5 — files and folders dragged from the OS (Explorer, Finder, the desktop) over one of
   * this plugin's tiles or terminal views. `enter` / `over` / `leave` while the user drags
   * (`x`/`y` in CSS px, viewport coordinates), then `drop`. Only the plugin whose tile is under the
   * cursor gets them; check `e.instanceId` against your tile's `instance.id` (and `e.terminalId`
   * for a terminal view). On `drop` the paths have joined this plugin's fs `'absolute'` allowlist
   * for the session (like {@link UiApi.pickFile}), so `fs.readBytes/readText/stat/list(p, 'absolute')`
   * work without `fs:read:any`. While a plugin listens, its tiles are highlighted as drop targets.
   * Feature-detect with `api.has('ui.onFileDrop')`; see also {@link useFileDrop}.
   */
  onFileDrop(cb: (e: FileDropEvent) => void): Disposable
  /** Picked paths join this plugin's fs `'absolute'` allowlist for the session. */
  pickFile(o?: { directory?: boolean; multiple?: boolean; filters?: { name: string; extensions: string[] }[] }): Promise<string[] | null>
  theme(): ThemeSnapshot
  onThemeChange(cb: (t: ThemeSnapshot) => void): Disposable
  /**
   * API 1.13 — show a small badge in the header of any tile: a terminal or agent (its terminal
   * id), one of this plugin's tiles or another plugin's (its instance id). `null` removes it.
   * `key` lets a plugin keep up to two badges on one tile (default `"default"`). The shell draws
   * badges in a fixed slot after the title, clamps the text, and lets the user hide a plugin's
   * badges; they are removed when the plugin unloads. No permission needed: badges are data.
   * Feature-detect with `api.has('ui.decorate')`.
   */
  decorate(tileId: string, decoration: TileDecoration | null, key?: string): void
}

/** A badge in a tile's header ({@link UiApi.decorate}, API 1.13). Needs a `dot` or a `label`. */
export interface TileDecoration {
  /** Short text, at most 32 characters (e.g. an agent's name). Hidden when the header is narrow. */
  label?: string
  /** A coloured dot before the label. */
  dot?: 'success' | 'warning' | 'error' | 'info' | 'muted' | 'primary'
  /** Shown on hover (the shell adds "From <plugin>"). */
  tooltip?: string
  /** One of this plugin's own commands, run on click with `{ tileId }`. */
  command?: string
}

/** A native file drag over / drop onto one of the plugin's tiles (`ui.onFileDrop`, API 1.5). */
export interface FileDropEvent {
  kind: 'enter' | 'over' | 'drop' | 'leave'
  /** Absolute paths of the dragged files / folders (the same on every event of one drag). */
  paths: string[]
  /** The tile under the cursor (`TileProps['instance'].id`). */
  instanceId?: string
  /** Set when that tile is a terminal view (`contributes.terminalViews`): its terminal. */
  terminalId?: string
  /** Cursor position, CSS px in viewport coordinates (absent on `leave`). */
  x?: number
  y?: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}
export interface OverlayApi {
  isAnyOpen(): boolean
  /** CSS px, viewport coordinates. */
  onChange(cb: (s: { anyOpen: boolean; rects: Rect[] }) => void): Disposable
  /** The plugin's own overlays (menus/modals not built with `@quadflow/ui`). */
  register(id: string, open: boolean): void
}
export interface TileGeometry {
  css: Rect
  physical: Rect
  scaleFactor: number
  /** False while an overlay intersects the tile, it is minimized/hidden, or the workspace changed. */
  visible: boolean
}
export interface ChildWebview {
  id: string
  navigate(url: string): Promise<void>
  eval(js: string): Promise<void>
  close(): Promise<void>
}
/** {@link NativeApi.monitorOf} (API 1.4). Physical pixels; `scaleFactor` = DPR of that monitor. */
export interface MonitorInfo {
  name: string | null
  x: number
  y: number
  width: number
  height: number
  scaleFactor: number
}
/** `native:windows` / `native:webview` / `native:screen-capture`. */
export interface NativeApi {
  /** HWND (Windows) / NSWindow pointer (macOS), decimal string. */
  mainWindowHandle(): Promise<string>
  tileGeometry(instanceId: string): TileGeometry
  /** Fires on resize/move/visibility/overlay changes. Native views **must** hide on `visible: false`. */
  onTileGeometry(instanceId: string, cb: (g: TileGeometry) => void): Disposable
  /**
   * Trusted only. The host keeps the webview on the tile and hides it under overlays.
   * `anchor` (API 1.2): CSS selector of an element inside the tile that the webview
   * covers instead of the whole tile (e.g. the area below the plugin's own toolbar). It
   * is looked up in the tile on every update, so it survives remounts and follows the
   * element's size; while it is missing the webview is hidden. API 1.4: `anchor` may also be
   * the element itself (hidden while it is detached), and `userAgent` overrides the webview's
   * user agent (e.g. a mobile layout).
   */
  createChildWebview(o: { instanceId: string; url: string; anchor?: string | HTMLElement; userAgent?: string }): Promise<ChildWebview>
  /**
   * `native:webview` (API 1.4): a separate top-level window showing an http(s) `url` (e.g. a
   * pop-out player). The handle navigates / evals / closes it like a child webview.
   */
  openWindow(o: { url: string; title?: string; width?: number; height?: number; userAgent?: string }): Promise<ChildWebview>
  /**
   * `native:windows` (API 1.4): the monitor the tile is on (its center), in physical pixels —
   * e.g. to map screen positions onto an OBS canvas. `null` when the tile is not mounted.
   */
  monitorOf(instanceId: string): Promise<MonitorInfo | null>
  /** Absolute physical pixels → PNG. */
  captureRegion(r: Rect): Promise<Uint8Array>
  /** `native:windows`, Windows only (API 1.4): let process `pid` take the foreground (AllowSetForegroundWindow) — call it from a user action before the plugin's sidecar focuses that process's window. */
  allowSetForeground(pid: number): Promise<void>
}

export interface PluginContext {
  readonly plugin: { id: string; version: string; isolation: Isolation }
  /** `has('<group>.<method>')`: does this host implement it (in this isolation mode)? */
  readonly api: { version: string; has(method: string): boolean }
  readonly log: Logger
  readonly project: ProjectApi
  readonly workspace: WorkspaceApi
  readonly data: DataApi
  readonly terminals: TerminalsApi
  readonly agents: AgentsApi
  /** API 1.9 — the plugin's own agent context modules and skills (per-skill switches: 1.10). */
  readonly agentContext: AgentContextApi
  readonly events: EventsApi
  readonly storage: StorageApi
  readonly settings: SettingsApi
  readonly secrets: SecretsApi
  readonly notifications: NotificationsApi
  readonly fs: FsApi
  readonly shell: ShellApi
  readonly http: HttpApi
  readonly clipboard: ClipboardApi
  readonly sidecar: SidecarApi
  readonly commands: CommandsApi
  readonly ui: UiApi
  readonly overlay: OverlayApi
  readonly native: NativeApi
}

// ---------------------------------------------------------------------------
// React glue: the host provides the context of the plugin a component belongs
// to, so deep components need not drill `ctx` through props.
// ---------------------------------------------------------------------------

const PluginReactContext = createContext<PluginContext | null>(null)
PluginReactContext.displayName = 'QuadFlowPluginContext'

/** Host-side provider (TileHost and the sandbox runtime wrap every tile in it). */
export function PluginContextProvider(props: { value: PluginContext; children?: ReactNode }) {
  return createElement(PluginReactContext.Provider, { value: props.value }, props.children)
}

/**
 * The `PluginContext` of the plugin rendering this component. Throws when used
 * outside a QuadFlow tile (e.g. the module was bundled instead of shared).
 */
export function usePluginContext(): PluginContext {
  const ctx = useContext(PluginReactContext)
  if (!ctx) {
    throw new Error('usePluginContext() must be used inside a QuadFlow plugin tile')
  }
  return ctx
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

/** {@link useFileDrop} state: a native file drag is over this tile. */
export interface FileDropState {
  /** True between `enter` and `drop` / `leave` over this tile. */
  over: boolean
  /** The dragged paths while `over`. */
  paths: string[]
}

/**
 * API 1.5 — files dropped from the OS onto the tile `instanceId` (`TileProps['instance'].id`).
 * Calls `onDrop` with the dropped paths (already readable with the `'absolute'` fs scope) and
 * returns whether a drag is over the tile, for a drop hint. A no-op on hosts without
 * `ui.onFileDrop`. Must be rendered inside a plugin tile ({@link usePluginContext}).
 */
export function useFileDrop(instanceId: string, onDrop: (paths: string[], e: FileDropEvent) => void): FileDropState {
  const ctx = usePluginContext()
  const [state, setState] = useState<FileDropState>({ over: false, paths: [] })
  const cb = useRef(onDrop)
  cb.current = onDrop
  useEffect(() => {
    if (!ctx.api.has('ui.onFileDrop')) return
    const off = ctx.ui.onFileDrop((e) => {
      if (e.instanceId !== instanceId) {
        if (e.kind !== 'drop') setState((s) => (s.over ? { over: false, paths: [] } : s))
        return
      }
      if (e.kind === 'enter' || e.kind === 'over') {
        setState((s) => (s.over && sameList(s.paths, e.paths) ? s : { over: true, paths: e.paths }))
      } else {
        setState({ over: false, paths: [] })
        if (e.kind === 'drop') cb.current(e.paths, e)
      }
    })
    return () => off()
  }, [ctx, instanceId])
  return state
}
