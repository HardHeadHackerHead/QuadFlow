//! Agent framework commands (agent-providers.md §8.1). No logic here: each
//! command calls `crate::agents::AgentsState` / `quadflow_core::agents` off the
//! async runtime.

use crate::agents::{AgentCatalogUpdated, AgentRelaunchOptions, AgentRestoreEntry, AgentsState};
use crate::core_state::{blocking, CoreState};
use crate::terminal::TerminalManager;
use quadflow_core::agents::catalog::AgentCatalogStatus;
use quadflow_core::agents::{
    one_shot::one_shot, AgentBinding, AgentDetection, AgentLaunchOptions, AgentLaunchResult, AgentModelInfo,
    AgentProviderInfo, AgentSessionInfo,
};
use quadflow_core::context::skills::{self, AgentLegacySkills};
use quadflow_core::context::writer::{self, ContextSyncReport};
use quadflow_core::context::global::{self, GlobalContextSyncReport, GlobalContextTarget};
use quadflow_core::context::{ContextModuleInfo, ContextRegistry};
use quadflow_core::domains::project_config;
use quadflow_core::{CoreError, ErrorCode};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, State};
use tauri_specta::Event;

type Agents<'a> = State<'a, Arc<AgentsState>>;
type Terminals<'a> = State<'a, Arc<TerminalManager>>;

#[tauri::command]
#[specta::specta]
pub async fn agents_providers(core: State<'_, CoreState>, agents: Agents<'_>) -> Result<Vec<AgentProviderInfo>, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || Ok(a.providers(&c)?.list().iter().map(|e| e.info()).collect())).await
}

#[tauri::command]
#[specta::specta]
pub async fn agents_detect(
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    provider_id: String,
    refresh: bool,
) -> Result<AgentDetection, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || {
        let e = a.provider(&c, &provider_id)?;
        Ok(a.detect(&e, refresh))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn agents_detect_all(
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    refresh: bool,
) -> Result<Vec<AgentDetection>, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || Ok(a.providers(&c)?.list().iter().map(|e| a.detect(e, refresh)).collect())).await
}

/// `system-default` ++ catalog ++ custom models (agent-providers.md §6.4).
#[tauri::command]
#[specta::specta]
pub async fn agents_models(
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    provider_id: String,
) -> Result<Vec<AgentModelInfo>, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || a.models(&c, &provider_id)).await
}

#[tauri::command]
#[specta::specta]
pub async fn agents_catalog_status(core: State<'_, CoreState>, agents: Agents<'_>) -> Result<AgentCatalogStatus, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || Ok(a.catalog_status(&c))).await
}

/// Refresh the model catalog now (ignores the 6 h cache).
#[tauri::command]
#[specta::specta]
pub async fn agents_catalog_refresh(
    app: AppHandle,
    core: State<'_, CoreState>,
    agents: Agents<'_>,
) -> Result<AgentCatalogStatus, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    let (status, changed) = blocking(move || Ok(a.refresh_catalog(&c, true))).await?;
    if changed {
        let _ = AgentCatalogUpdated(status.clone()).emit(&app);
    }
    Ok(status)
}

#[tauri::command]
#[specta::specta]
pub async fn agents_launch(
    app: AppHandle,
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    terminals: Terminals<'_>,
    project_root: String,
    options: AgentLaunchOptions,
) -> Result<AgentLaunchResult, CoreError> {
    let (c, actor, a, t) = (core.core.clone(), core.actor.clone(), agents.inner().clone(), terminals.inner().clone());
    blocking(move || a.launch(&app, &c, &actor, &t, &PathBuf::from(project_root), options)).await
}

/// Exit the agent in a terminal and launch it again (same terminal).
#[tauri::command]
#[specta::specta]
pub async fn agents_relaunch(
    app: AppHandle,
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    terminals: Terminals<'_>,
    project_root: String,
    terminal_id: String,
    binding: AgentBinding,
    options: AgentRelaunchOptions,
) -> Result<AgentBinding, CoreError> {
    let (c, actor, a, t) = (core.core.clone(), core.actor.clone(), agents.inner().clone(), terminals.inner().clone());
    blocking(move || a.relaunch(&app, &c, &actor, &t, &PathBuf::from(project_root), &terminal_id, binding, options)).await
}

#[tauri::command]
#[specta::specta]
pub async fn agents_sessions_list(
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    provider_id: String,
    cwd: String,
) -> Result<Vec<AgentSessionInfo>, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || {
        let e = a.provider(&c, &provider_id)?;
        a.list_sessions(&e, &PathBuf::from(cwd))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn agents_session_exists(
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    provider_id: String,
    cwd: String,
    session_id: String,
) -> Result<bool, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || {
        let e = a.provider(&c, &provider_id)?;
        Ok(a.scanner.exists(&e.spec, &PathBuf::from(cwd), &session_id, &a.env))
    })
    .await
}

/// Manually link a session to a terminal (for `unlinked` bindings).
#[tauri::command]
#[specta::specta]
pub async fn agents_session_link(
    agents: Agents<'_>,
    terminal_id: String,
    provider_id: String,
    session_id: String,
) -> Result<(), CoreError> {
    let a = agents.inner().clone();
    blocking(move || {
        quadflow_core::agents::validate_session_id(&session_id, quadflow_core::agents::spec::IdFormat::Any)?;
        a.claims
            .claim(&provider_id, &session_id, &terminal_id)
            .map_err(|other| CoreError::conflict(format!("session {session_id} is already linked to terminal {other}")))
    })
    .await
}

/// Workspace restore (§8.5): seed claims, resume discovery of pending bindings.
#[tauri::command]
#[specta::specta]
pub async fn agents_restore(
    app: AppHandle,
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    entries: Vec<AgentRestoreEntry>,
) -> Result<(), CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || a.restore(&app, &c, entries)).await
}

/// A terminal closed: drop its pending discovery and release its session claim.
#[tauri::command]
#[specta::specta]
pub async fn agents_terminal_closed(agents: Agents<'_>, terminal_id: String) -> Result<(), CoreError> {
    agents.claims.release_terminal(&terminal_id);
    Ok(())
}

/// Non-interactive run; the prompt goes to stdin (§8.7).
#[tauri::command]
#[specta::specta]
pub async fn agents_one_shot(
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    provider_id: String,
    cwd: String,
    prompt: String,
) -> Result<String, CoreError> {
    let (c, a) = (core.core.clone(), agents.inner().clone());
    blocking(move || {
        let e = a.provider(&c, &provider_id)?;
        let det = a.detect(&e, false);
        one_shot(&e.spec, &det, &prompt, &PathBuf::from(cwd), &a.env)
    })
    .await
}

// ---- project context (§7) ----

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentContextModuleState {
    pub module: ContextModuleInfo,
    /// On for this project. In the all-projects state: on globally.
    pub enabled: bool,
    /// On for all projects (written into the agents' user-wide instruction files).
    pub global: bool,
}

/// The all-projects context modules (agent-providers.md §7.4).
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentGlobalContextState {
    /// Every optional module; `enabled` = on for all projects.
    pub modules: Vec<AgentContextModuleState>,
    /// The agents' user-wide instruction files (`contextFiles.user` of the providers).
    pub files: Vec<GlobalContextTarget>,
}

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentContextState {
    pub modules: Vec<AgentContextModuleState>,
    /// Managed context files at the project root, e.g. `["AGENTS.md"]`.
    pub files: Vec<String>,
}

pub(crate) fn open_store(c: &quadflow_core::Core, root: &str) -> Result<Arc<quadflow_core::store::ProjectStore>, CoreError> {
    let path = PathBuf::from(root);
    match c.project(&path) {
        Ok(s) => Ok(s),
        Err(e) if e.code == ErrorCode::ProjectNotFound && path.is_dir() => {
            Ok(c.adopt_project(project_config::open_or_init(&path, c.profile(), c.bus.clone())?))
        }
        Err(e) => Err(e),
    }
}

/// Core context modules + the active plugins' `agentContextDocs` and `agentSkills` and the
/// providers' skill directories (plugin-system.md §9.3),
/// from the app's cached plugin-registry snapshot (no extra disk scan / DB write).
pub(crate) fn context_registry(app: &AppHandle, c: &quadflow_core::Core) -> ContextRegistry {
    use tauri::Manager;
    let Some(state) = app.try_state::<crate::plugin_host::PluginHostState>() else {
        return ContextRegistry::builtin();
    };
    let globals = c.app_db().and_then(|db| global::global_modules(&db)).unwrap_or_else(|e| {
        log::warn!("[agents] all-projects context modules unavailable: {e}");
        Vec::new()
    });
    let disabled = c.app_db().and_then(|db| global::disabled_skills(&db)).unwrap_or_else(|e| {
        log::warn!("[agents] skills switched off for all projects unavailable: {e}");
        Vec::new()
    });
    match state.registry(c) {
        Ok(reg) => {
            let db = c.app_db().ok();
            let cache = quadflow_core::context::sources::cache_root(&c.paths);
            ContextRegistry::with_plugins(&reg).with_sources(&reg, &cache, db.as_deref(), Some(quadflow_core::context::sources::Fetcher::http()))
        }
        Err(e) => {
            log::warn!("[agents] plugin context docs unavailable: {e}");
            ContextRegistry::builtin()
        }
    }
    .with_global(globals)
    .with_disabled_skills(disabled)
}

/// The user-wide instruction files of the active providers (`QUADFLOW_HOME_DIR` overrides home).
pub(crate) fn global_targets(app: &AppHandle, c: &quadflow_core::Core) -> Vec<GlobalContextTarget> {
    use tauri::Manager;
    let providers = app
        .try_state::<crate::plugin_host::PluginHostState>()
        .and_then(|s| s.registry(c).ok())
        .map(|r| quadflow_core::agents::ProviderSet::from_registry(&r))
        .unwrap_or_default();
    global::targets(&providers, &global::app_process_env())
}

fn global_state(app: &AppHandle, c: &quadflow_core::Core, reg: &ContextRegistry) -> AgentGlobalContextState {
    AgentGlobalContextState {
        modules: reg
            .list()
            .iter()
            .map(|m| {
                let g = reg.is_global(&m.info.id);
                AgentContextModuleState { enabled: g, global: g, module: m.info.clone() }
            })
            .collect(),
        files: global_targets(app, c),
    }
}

/// Rewrite the managed region of the agents' user-wide files (app start and plugin changes call
/// this through [`sync_global_context_on_plugin_change`]).
pub fn sync_global_context(app: &AppHandle, c: &quadflow_core::Core) -> Result<GlobalContextSyncReport, CoreError> {
    let reg = context_registry(app, c);
    global::sync_global(&*c.app_db()?, &reg, &global_targets(app, c), false)
}

/// Plugins (docs, skills, provider specs) may have changed: re-sync the user-wide files and
/// skills, and the active project's context files and skills, in the background when the
/// registry's fingerprint differs from the last sync. The first call (the shell's first
/// `plugins_list` at app start) always syncs.
pub fn sync_global_context_on_plugin_change(app: &AppHandle, c: &Arc<quadflow_core::Core>, reg: &quadflow_core::plugins::PluginRegistry) {
    use parking_lot::Mutex;
    use std::collections::BTreeMap;
    static LAST: Mutex<Option<BTreeMap<String, quadflow_core::plugins::live::PluginFingerprint>>> = Mutex::new(None);
    let next = reg.fingerprints();
    {
        let mut last = LAST.lock();
        if last.as_ref() == Some(&next) {
            return;
        }
        *last = Some(next);
    }
    let (app, c) = (app.clone(), Arc::clone(c));
    std::thread::spawn(move || {
        match sync_global_context(&app, &c) {
            Ok(r) => {
                for f in r.files.iter().filter(|f| f.changed) {
                    log::info!("[context] {} {}", if f.removed { "removed the all-projects region from" } else { "updated" }, f.path);
                }
                for s in r.skills.iter().filter(|s| s.changed()) {
                    log::info!("[context] skills in {}: {s:?}", s.dir);
                }
            }
            Err(e) => log::warn!("[context] all-projects context sync: {e}"),
        }
        // The active project: plugin docs and skills come and go with their plugins.
        let active = c.app_db().ok().and_then(|db| quadflow_core::domains::app::projects::active(&db).ok().flatten());
        if let Some(p) = active {
            let synced = open_store(&c, &p.root).and_then(|store| writer::sync(&store, &context_registry(&app, &c), &quadflow_core::model::Actor::os_user(), false));
            if let Err(e) = synced {
                log::warn!("[context] project context sync after a plugin change: {e}");
            }
        }
    });
}

fn context_state(store: &quadflow_core::store::ProjectStore, reg: &ContextRegistry) -> Result<AgentContextState, CoreError> {
    let ac = project_config::read(store)?.agent_context;
    Ok(AgentContextState {
        modules: reg
            .list()
            .iter()
            .map(|m| AgentContextModuleState {
                enabled: ac.modules.contains(&m.info.id),
                global: reg.is_global(&m.info.id),
                module: m.info.clone(),
            })
            .collect(),
        files: ac.files,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn agents_context_get(app: AppHandle, core: State<'_, CoreState>, project_root: String) -> Result<AgentContextState, CoreError> {
    let c = core.core.clone();
    blocking(move || context_state(&*open_store(&c, &project_root)?, &context_registry(&app, &c))).await
}

#[tauri::command]
#[specta::specta]
pub async fn agents_context_set_module(
    app: AppHandle,
    core: State<'_, CoreState>,
    project_root: String,
    module: String,
    enabled: bool,
) -> Result<AgentContextState, CoreError> {
    let (c, actor) = (core.core.clone(), core.actor.clone());
    blocking(move || {
        let store = open_store(&c, &project_root)?;
        let reg = context_registry(&app, &c);
        if enabled {
            writer::enable_module(&store, &reg, &actor, &module)?;
        } else {
            writer::disable_module(&store, &reg, &actor, &module)?;
        }
        context_state(&store, &reg)
    })
    .await
}

/// The all-projects context modules and the user-wide files they are written to.
#[tauri::command]
#[specta::specta]
pub async fn agents_context_global_get(app: AppHandle, core: State<'_, CoreState>) -> Result<AgentGlobalContextState, CoreError> {
    let c = core.core.clone();
    blocking(move || Ok(global_state(&app, &c, &context_registry(&app, &c)))).await
}

/// Turn a module on/off for all projects: rewrites the agents' user-wide files and, when given,
/// the region of `projectRoot` (which leaves globally enabled modules out).
#[tauri::command]
#[specta::specta]
pub async fn agents_context_set_global_module(
    app: AppHandle,
    core: State<'_, CoreState>,
    module: String,
    enabled: bool,
    project_root: Option<String>,
) -> Result<AgentGlobalContextState, CoreError> {
    let (c, actor) = (core.core.clone(), core.actor.clone());
    blocking(move || {
        let reg = context_registry(&app, &c);
        global::set_global_module(&*c.app_db()?, &reg, &global_targets(&app, &c), &module, enabled)?;
        let reg = context_registry(&app, &c);
        if let Some(root) = project_root {
            writer::sync(&*open_store(&c, &root)?, &reg, &actor, false)?;
        }
        Ok(global_state(&app, &c, &reg))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn agents_context_reset(app: AppHandle, core: State<'_, CoreState>, project_root: String) -> Result<AgentContextState, CoreError> {
    let (c, actor) = (core.core.clone(), core.actor.clone());
    blocking(move || {
        let store = open_store(&c, &project_root)?;
        let reg = context_registry(&app, &c);
        writer::reset_modules(&store, &reg, &actor)?;
        context_state(&store, &reg)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn agents_context_set_files(
    app: AppHandle,
    core: State<'_, CoreState>,
    project_root: String,
    files: Vec<String>,
) -> Result<AgentContextState, CoreError> {
    let (c, actor) = (core.core.clone(), core.actor.clone());
    blocking(move || {
        let store = open_store(&c, &project_root)?;
        let reg = context_registry(&app, &c);
        writer::update_config(&store, &reg, &actor, |ac| {
            ac.files = files;
            Ok(())
        })?;
        context_state(&store, &reg)
    })
    .await
}

/// Rewrite the managed regions (project open). With `initFiles`, a project
/// without configured context files gets the `contextFile` of every provider
/// whose CLI is detected (§7.1).
#[tauri::command]
#[specta::specta]
pub async fn agents_context_sync(
    app: AppHandle,
    core: State<'_, CoreState>,
    agents: Agents<'_>,
    project_root: String,
    init_files: bool,
) -> Result<ContextSyncReport, CoreError> {
    let (c, actor, a) = (core.core.clone(), core.actor.clone(), agents.inner().clone());
    blocking(move || {
        let store = open_store(&c, &project_root)?;
        let reg = context_registry(&app, &c);
        if init_files && project_config::read(&store)?.agent_context.files.is_empty() {
            let mut files: Vec<String> = Vec::new();
            for e in a.providers(&c)?.list() {
                if a.detect(e, false).installed && !files.contains(&e.spec.context_file) {
                    files.push(e.spec.context_file.clone());
                }
            }
            if !files.is_empty() {
                return Ok(writer::update_config(&store, &reg, &actor, |ac| {
                    ac.files = files;
                    Ok(())
                })?
                .1);
            }
        }
        writer::sync(&store, &reg, &actor, false)
    })
    .await
}

// ---- one-time cleanup of unrecorded QuadFlow skills (agent-providers.md §7.3) ----

/// Unrecorded copies of QuadFlow's skills in the project's skills directories, to offer removing
/// once; empty once answered.
#[tauri::command]
#[specta::specta]
pub async fn agents_skills_legacy(app: AppHandle, core: State<'_, CoreState>, project_root: String) -> Result<Vec<AgentLegacySkills>, CoreError> {
    let (c, actor) = (core.core.clone(), core.actor.clone());
    blocking(move || skills::legacy_skills(&*open_store(&c, &project_root)?, &context_registry(&app, &c), &actor)).await
}

/// Answer the cleanup offer: `remove` deletes those copies (then the skills of the modules that
/// are on are written again in their current version). Never asked again for the project.
/// Returns the removed directories.
#[tauri::command]
#[specta::specta]
pub async fn agents_skills_legacy_resolve(
    app: AppHandle,
    core: State<'_, CoreState>,
    project_root: String,
    remove: bool,
) -> Result<Vec<String>, CoreError> {
    let (c, actor) = (core.core.clone(), core.actor.clone());
    blocking(move || {
        let store = open_store(&c, &project_root)?;
        let reg = context_registry(&app, &c);
        let removed = skills::resolve_legacy_skills(&store, &reg, &actor, remove)?;
        if !removed.is_empty() {
            writer::sync(&store, &reg, &actor, false)?;
        }
        Ok(removed)
    })
    .await
}
