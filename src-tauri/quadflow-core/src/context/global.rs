//! Global (all-projects) context modules (agent-providers.md §7.4).
//!
//! Besides the per-project modules (`ProjectConfig.agentContext`, [`super::writer`]), modules can
//! be enabled for every project. They are stored in the app DB (setting `context/globalModules`)
//! and written into a managed region of each agent's **user-wide** instructions file — the
//! `contextFiles.user` of the agent-provider specs (e.g. `{home}/.agent/AGENT.md`;
//! the first-party agents declare theirs). Core names no agent: the files come from provider manifests.
//!
//! Rules:
//! - Content outside the markers is never touched; files are written atomically.
//! - A file is created only when its directory exists (the agent is set up on this machine);
//!   otherwise it is reported as skipped.
//! - A module on globally is rendered once, in the user-wide files: project regions leave it out
//!   and name it instead ([`super::ContextRegistry::with_global`]).
//! - With no (known) global module, the region is removed again from every file it was written
//!   to (`context/globalFiles` records them) and from the current targets; a file left empty is
//!   deleted.
//! - The skills of the modules on for all projects go to the providers' user-wide skills
//!   directories (`skills.user`) the same way ([`super::skills::sync_user_dirs`]).
//! - Synced when the global set changes, when plugins change (their docs and provider specs) and
//!   at app start.

use super::registry::ContextRegistry;
use super::writer::{apply_region_with, remove_region_with, unknown_module};
use crate::agents::detect::ProcessEnv;
use crate::agents::providers::ProviderSet;
use crate::domains::app::settings;
use crate::error::{CoreError, Result};
use crate::store::{atomic_write, AppDb};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

/// App-settings namespace of the global context state.
pub const SETTINGS_NS: &str = "context";
/// Module ids enabled for all projects (`string[]`).
pub const KEY_GLOBAL_MODULES: &str = "globalModules";
/// Absolute paths the global region was last written to (`string[]`), for cleanup.
pub const KEY_GLOBAL_FILES: &str = "globalFiles";
/// User-wide skills directories that hold skills QuadFlow wrote (`string[]`), for cleanup.
pub const KEY_GLOBAL_SKILL_DIRS: &str = "globalSkillDirs";
/// Plugin skills turned off for all projects (`string[]`), whatever modules are on.
pub const KEY_DISABLED_SKILLS: &str = "disabledSkills";
/// Home directory override for the user-wide files (tests, isolated runs).
pub const ENV_HOME_DIR: &str = "QUADFLOW_HOME_DIR";

pub const GLOBAL_MARKER_START: &str = "<!-- quadflow:global-context:start — managed by QuadFlow, do not edit -->";
pub const GLOBAL_MARKER_END: &str = "<!-- quadflow:global-context:end -->";
const MARKERS: (&str, &str) = (GLOBAL_MARKER_START, GLOBAL_MARKER_END);

/// One agent's user-wide instructions file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GlobalContextTarget {
    pub provider_id: String,
    pub display_name: String,
    /// Absolute path (the provider's `contextFiles.user`, expanded).
    pub path: String,
    /// Its directory exists, so the file can be written.
    pub available: bool,
    /// The provider's user-wide skills directory (`skills.user`, expanded), where the skills of the
    /// modules on for all projects go ([`super::skills`]).
    pub skills_dir: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GlobalContextFileResult {
    pub path: String,
    /// The provider whose `contextFiles.user` this is (`None`: a file the region was written to
    /// before, no longer a target).
    pub provider_id: Option<String>,
    pub changed: bool,
    pub created: bool,
    /// The region was taken out (no global module, or the file is no longer a target).
    pub removed: bool,
    /// Why the file was not written (its directory does not exist).
    pub skipped: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GlobalContextSyncReport {
    /// The global modules as stored.
    pub modules: Vec<String>,
    pub files: Vec<GlobalContextFileResult>,
    /// Global modules no registered doc exists for (e.g. plugin disabled).
    pub unknown_modules: Vec<String>,
    /// User-wide skills directories the sync changed or found something to report in.
    pub skills: Vec<super::skills::SkillsDirReport>,
    /// Outside skill sources that could not be downloaded (their skills wait).
    #[serde(default)]
    pub source_errors: Vec<super::sources::SkillSourceIssue>,
}

/// The process environment for expanding `contextFiles.user`, honoring [`ENV_HOME_DIR`]
/// (`home_override`, e.g. the env var's value) for the home directory.
pub fn process_env(home_override: Option<PathBuf>) -> ProcessEnv {
    let mut env = ProcessEnv::current();
    if let Some(h) = home_override.filter(|h| !h.as_os_str().is_empty()) {
        env.home = Some(h);
    }
    env
}

/// The app's environment: [`ENV_HOME_DIR`] from the process environment.
pub fn app_process_env() -> ProcessEnv {
    process_env(std::env::var_os(ENV_HOME_DIR).map(PathBuf::from))
}

/// Expand and check a `contextFiles.user` template: absolute, `*.md`, no `..`.
pub fn expand_user_file(template: &str, env: &ProcessEnv) -> Result<PathBuf> {
    let p = env
        .expand(template)
        .ok_or_else(|| CoreError::invalid_input(format!("cannot expand context file {template:?} (unknown or unset variable)")))?;
    let md = p.extension().is_some_and(|e| e.eq_ignore_ascii_case("md"));
    if !p.is_absolute() || !md || p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(CoreError::invalid_input(format!("invalid user context file {}: expected an absolute *.md path", p.display())));
    }
    // Native separators (templates use `/`).
    Ok(p.components().collect())
}

/// Expand and check a `skills.user` template: an absolute directory, no `..`.
pub fn expand_user_dir(template: &str, env: &ProcessEnv) -> Result<PathBuf> {
    let p = env
        .expand(template)
        .ok_or_else(|| CoreError::invalid_input(format!("cannot expand skills directory {template:?} (unknown or unset variable)")))?;
    if !p.is_absolute() || p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(CoreError::invalid_input(format!("invalid user skills directory {}: expected an absolute path", p.display())));
    }
    Ok(p.components().collect())
}

/// The user-wide files of every provider that declares one (`contextFiles.user`), deduplicated.
pub fn targets(providers: &ProviderSet, env: &ProcessEnv) -> Vec<GlobalContextTarget> {
    let mut out: Vec<GlobalContextTarget> = Vec::new();
    for e in providers.list() {
        let Some(t) = &e.spec.context_files.user else { continue };
        match expand_user_file(t, env) {
            Ok(p) => {
                let path = p.display().to_string();
                let skills_dir = e.spec.skills.as_ref().and_then(|s| s.user.as_deref()).and_then(|t| match expand_user_dir(t, env) {
                    Ok(d) => Some(d.display().to_string()),
                    Err(err) => {
                        log::warn!("[context] provider {:?}: {}", e.spec.id, err.message);
                        None
                    }
                });
                if let Some(x) = out.iter_mut().find(|x| same_path(&x.path, &path)) {
                    if x.skills_dir.is_none() {
                        x.skills_dir = skills_dir;
                    }
                    continue;
                }
                let available = p.parent().is_some_and(Path::is_dir);
                out.push(GlobalContextTarget {
                    provider_id: e.spec.id.clone(),
                    display_name: e.spec.display_name.clone(),
                    path,
                    available,
                    skills_dir,
                });
            }
            Err(err) => log::warn!("[context] provider {:?}: {}", e.spec.id, err.message),
        }
    }
    out
}

fn same_path(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

fn string_list(db: &AppDb, key: &str) -> Result<Vec<String>> {
    Ok(match settings::get_value(db, SETTINGS_NS, key)? {
        Some(serde_json::Value::Array(a)) => a.into_iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
        _ => Vec::new(),
    })
}

/// Module ids enabled for all projects.
pub fn global_modules(db: &AppDb) -> Result<Vec<String>> {
    string_list(db, KEY_GLOBAL_MODULES)
}

/// Skills turned off for all projects ([`ContextRegistry::with_disabled_skills`]).
pub fn disabled_skills(db: &AppDb) -> Result<Vec<String>> {
    string_list(db, KEY_DISABLED_SKILLS)
}

/// The managed region of the user-wide files; `None` when no known module is on.
pub fn render_global_region(registry: &ContextRegistry, modules: &[String]) -> Option<String> {
    let known: Vec<_> = modules.iter().filter_map(|m| registry.get(m)).collect();
    if known.is_empty() {
        return None;
    }
    let mut s = format!("{GLOBAL_MARKER_START}\n");
    for m in known {
        s.push_str(m.markdown.trim_end());
        s.push_str("\n\n");
    }
    s.push_str(GLOBAL_MARKER_END);
    s.push('\n');
    Some(s)
}

fn read_opt(path: &Path) -> Result<Option<String>> {
    match std::fs::read(path) {
        Ok(b) => Ok(Some(String::from_utf8(b).map_err(|_| CoreError::corrupt(path, "not UTF-8"))?)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(CoreError::io(path, e)),
    }
}

/// Take the region out of `path`; deletes the file when nothing else is left.
fn remove_from(path: &Path, provider_id: Option<String>) -> Result<Option<GlobalContextFileResult>> {
    let Some(current) = read_opt(path)? else { return Ok(None) };
    let Some(next) = remove_region_with(&current, MARKERS) else { return Ok(None) };
    if next.trim().is_empty() {
        std::fs::remove_file(path).map_err(|e| CoreError::io(path, e))?;
    } else {
        atomic_write(path, next.as_bytes())?;
    }
    Ok(Some(GlobalContextFileResult {
        path: path.display().to_string(),
        provider_id,
        changed: true,
        created: false,
        removed: true,
        skipped: None,
    }))
}

/// Rewrite (or remove) the global region in every user-wide file. `repair` truncates a dangling
/// start marker instead of failing.
pub fn sync_global(db: &AppDb, registry: &ContextRegistry, targets: &[GlobalContextTarget], repair: bool) -> Result<GlobalContextSyncReport> {
    let modules = global_modules(db)?;
    // The skills turned off for all projects, as stored (the registry may predate a change).
    let disabled = disabled_skills(db)?;
    let with_disabled;
    let registry = if registry.disabled_skills() == disabled.as_slice() {
        registry
    } else {
        with_disabled = registry.clone().with_disabled_skills(disabled);
        &with_disabled
    };
    let recorded = string_list(db, KEY_GLOBAL_FILES)?;
    let region = render_global_region(registry, &modules);
    let mut report = GlobalContextSyncReport {
        unknown_modules: modules.iter().filter(|m| registry.get(m).is_none()).cloned().collect(),
        modules,
        files: Vec::new(),
        skills: Vec::new(),
        source_errors: Vec::new(),
    };
    let mut written: Vec<String> = Vec::new();
    if let Some(region) = &region {
        for t in targets {
            let path = PathBuf::from(&t.path);
            if !t.available {
                let dir = path.parent().map(|p| p.display().to_string()).unwrap_or_default();
                report.files.push(GlobalContextFileResult {
                    path: t.path.clone(),
                    provider_id: Some(t.provider_id.clone()),
                    changed: false,
                    created: false,
                    removed: false,
                    skipped: Some(format!("{dir} does not exist ({} not set up on this machine?)", t.display_name)),
                });
                continue;
            }
            let existing = read_opt(&path)?;
            let next = apply_region_with(existing.as_deref().unwrap_or(""), region, &path, repair, MARKERS)?;
            let changed = existing.as_deref() != Some(next.as_str());
            if changed {
                atomic_write(&path, next.as_bytes())?;
            }
            written.push(t.path.clone());
            report.files.push(GlobalContextFileResult {
                path: t.path.clone(),
                provider_id: Some(t.provider_id.clone()),
                changed,
                created: existing.is_none(),
                removed: false,
                skipped: None,
            });
        }
    }
    // Remove the region where it no longer belongs: files written before that are no longer
    // targets, or every file when no global module is on.
    let mut stale: Vec<(String, Option<String>)> = recorded.iter().filter(|r| !written.iter().any(|w| same_path(w, r))).map(|r| (r.clone(), None)).collect();
    if region.is_none() {
        for t in targets {
            match stale.iter_mut().find(|(p, _)| same_path(p, &t.path)) {
                Some(s) => s.1 = Some(t.provider_id.clone()),
                None => stale.push((t.path.clone(), Some(t.provider_id.clone()))),
            }
        }
    } else {
        for (p, id) in stale.iter_mut() {
            *id = targets.iter().find(|t| same_path(&t.path, p)).map(|t| t.provider_id.clone());
        }
    }
    for (p, provider_id) in stale {
        let path = PathBuf::from(&p);
        if !path.is_absolute() {
            continue;
        }
        match remove_from(&path, provider_id) {
            Ok(Some(r)) => report.files.push(r),
            Ok(None) => {}
            Err(e) => log::warn!("[context] removing the global region from {}: {}", path.display(), e.message),
        }
    }
    if written != recorded {
        let v = serde_json::Value::Array(written.into_iter().map(serde_json::Value::String).collect());
        settings::set(db, SETTINGS_NS, KEY_GLOBAL_FILES, v)?;
    }
    // Skills of the modules on for all projects, in the user-wide skills directories.
    let skill_dirs: Vec<PathBuf> = targets.iter().filter_map(|t| t.skills_dir.as_ref().map(PathBuf::from)).collect();
    let previous = string_list(db, KEY_GLOBAL_SKILL_DIRS)?;
    report.source_errors = super::sources::ensure(registry, &super::skills::user_skills(registry, &report.modules));
    let (skills, now) = super::skills::sync_user_dirs(registry, &report.modules, &skill_dirs, &previous)?;
    report.skills = skills;
    if now != previous {
        let v = serde_json::Value::Array(now.into_iter().map(serde_json::Value::String).collect());
        settings::set(db, SETTINGS_NS, KEY_GLOBAL_SKILL_DIRS, v)?;
    }
    Ok(report)
}

/// Turn `id` on or off for all projects and sync the user-wide files.
pub fn set_global_module(
    db: &AppDb,
    registry: &ContextRegistry,
    targets: &[GlobalContextTarget],
    id: &str,
    enabled: bool,
) -> Result<GlobalContextSyncReport> {
    let mut modules = global_modules(db)?;
    if enabled {
        if registry.get(id).is_none() {
            return Err(unknown_module(registry, id));
        }
        if !modules.iter().any(|m| m == id) {
            // The skills it brings from outside sources are downloaded first: offline, it stays off.
            super::sources::ensure_for_enable(registry, &[], &[], id, true)?;
            modules.push(id.to_string());
        }
    } else {
        let before = modules.len();
        modules.retain(|m| m != id);
        if before == modules.len() && registry.get(id).is_none() {
            return Err(unknown_module(registry, id));
        }
    }
    set_global_modules(db, &modules)?;
    sync_global(db, registry, targets, false)
}

/// Turn plugin skill `id` on or off for all projects (`context/disabledSkills`) and sync the
/// user-wide skills directories. Projects follow on their next sync (with a registry built with
/// the new list): an off skill is written nowhere.
pub fn set_global_skill(
    db: &AppDb,
    registry: &ContextRegistry,
    targets: &[GlobalContextTarget],
    id: &str,
    enabled: bool,
) -> Result<GlobalContextSyncReport> {
    if registry.skill(id).is_none() {
        return Err(super::writer::unknown_skill(registry, id));
    }
    let mut list = disabled_skills(db)?;
    if enabled {
        list.retain(|s| s != id);
    } else if !list.iter().any(|s| s == id) {
        list.push(id.to_string());
    }
    settings::set(db, SETTINGS_NS, KEY_DISABLED_SKILLS, serde_json::Value::Array(list.into_iter().map(serde_json::Value::String).collect()))?;
    sync_global(db, registry, targets, false)
}

/// Replace the global module list (deduplicated) without syncing.
pub fn set_global_modules(db: &AppDb, modules: &[String]) -> Result<()> {
    let mut seen = std::collections::HashSet::new();
    let list: Vec<serde_json::Value> = modules
        .iter()
        .filter(|m| seen.insert(m.as_str()))
        .map(|m| serde_json::Value::String(m.clone()))
        .collect();
    settings::set(db, SETTINGS_NS, KEY_GLOBAL_MODULES, serde_json::Value::Array(list))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::context::writer::{self, MARKER_START};
    use crate::model::Actor;
    use crate::testing::{TempApp, TempProject};

    fn reg() -> ContextRegistry {
        let mut r = ContextRegistry::builtin();
        r.add("gamma", "Gamma", "test", "# Gamma\n\nGamma docs.\n");
        r.add("delta", "Delta", "test", "# Delta\n\nDelta docs.\n");
        r
    }

    /// Two agents in a fake home: `.alpha/` exists, `.beta/` does not.
    fn home() -> (tempfile::TempDir, Vec<GlobalContextTarget>) {
        let h = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(h.path().join(".alpha")).unwrap();
        let env = process_env(Some(h.path().to_path_buf()));
        let mk = |id: &str, tpl: &str| {
            let p = expand_user_file(tpl, &env).unwrap();
            GlobalContextTarget {
                provider_id: id.into(),
                display_name: id.to_uppercase(),
                available: p.parent().unwrap().is_dir(),
                path: p.display().to_string(),
                skills_dir: None,
            }
        };
        let t = vec![mk("alpha", "{home}/.alpha/ALPHA.md"), mk("beta", "{home}/.beta/BETA.md")];
        (h, t)
    }

    #[test]
    fn expand_checks_templates() {
        let h = tempfile::tempdir().unwrap();
        let env = process_env(Some(h.path().to_path_buf()));
        assert_eq!(expand_user_file("{home}/.a/A.md", &env).unwrap(), h.path().join(".a").join("A.md"));
        assert!(expand_user_file("{home}/../x.md", &env).is_err());
        assert!(expand_user_file("{home}/.a/A.txt", &env).is_err());
        assert!(expand_user_file("relative/A.md", &env).is_err());
        assert!(expand_user_file("{nope}/A.md", &env).is_err());
    }

    #[test]
    fn enable_writes_user_files_preserving_content_and_disable_removes_it() {
        let app = TempApp::new();
        let (h, t) = home();
        let alpha = h.path().join(".alpha").join("ALPHA.md");
        std::fs::write(&alpha, "# My global rules\r\n\r\nBe nice.\r\n").unwrap();

        let rep = set_global_module(&app.db, &reg(), &t, "gamma", true).unwrap();
        assert_eq!(rep.modules, ["gamma"]);
        let a = std::fs::read_to_string(&alpha).unwrap();
        assert!(a.starts_with("# My global rules\r\n\r\nBe nice.\r\n"), "{a}");
        assert!(a.contains(GLOBAL_MARKER_START) && a.contains("# Gamma") && a.ends_with(&format!("{GLOBAL_MARKER_END}\n")));
        assert!(!a.contains(MARKER_START), "not the project markers");
        // .beta/ does not exist: skipped, not created.
        let beta = rep.files.iter().find(|f| f.provider_id.as_deref() == Some("beta")).unwrap();
        assert!(beta.skipped.is_some() && !h.path().join(".beta").exists());
        assert_eq!(string_list(&app.db, KEY_GLOBAL_FILES).unwrap(), [alpha.display().to_string()]);

        // Idempotent.
        let rep = sync_global(&app.db, &reg(), &t, false).unwrap();
        assert!(rep.files.iter().all(|f| !f.changed));

        // A second module, then user edits after the region survive.
        set_global_module(&app.db, &reg(), &t, "delta", true).unwrap();
        let a = std::fs::read_to_string(&alpha).unwrap();
        std::fs::write(&alpha, format!("{a}after\n")).unwrap();
        set_global_module(&app.db, &reg(), &t, "gamma", false).unwrap();
        let a = std::fs::read_to_string(&alpha).unwrap();
        assert!(a.contains("# Delta") && !a.contains("# Gamma") && a.ends_with("after\n"));

        // Last one off: region gone, the user's content stays.
        let rep = set_global_module(&app.db, &reg(), &t, "delta", false).unwrap();
        assert!(rep.files.iter().any(|f| f.removed));
        let a = std::fs::read_to_string(&alpha).unwrap();
        assert!(!a.contains(GLOBAL_MARKER_START), "{a}");
        assert!(a.starts_with("# My global rules\r\n\r\nBe nice.\r\n") && a.ends_with("after\n"), "{a:?}");
        assert!(string_list(&app.db, KEY_GLOBAL_FILES).unwrap().is_empty());
    }

    #[test]
    fn created_file_is_deleted_again_and_dropped_targets_are_cleaned() {
        let app = TempApp::new();
        let (h, t) = home();
        let alpha = h.path().join(".alpha").join("ALPHA.md");
        set_global_module(&app.db, &reg(), &t, "gamma", true).unwrap();
        assert!(alpha.is_file());
        // The provider (plugin) goes away: its file is no longer a target → region removed.
        sync_global(&app.db, &reg(), &[], false).unwrap();
        assert!(!alpha.exists(), "created only for the region, so deleted with it");
        // Back again.
        sync_global(&app.db, &reg(), &t, false).unwrap();
        assert!(alpha.is_file());
        // Unknown modules (plugin disabled) render nothing: removed.
        let rep = sync_global(&app.db, &ContextRegistry::builtin(), &t, false).unwrap();
        assert_eq!(rep.unknown_modules, ["gamma"]);
        assert!(!alpha.exists());
    }

    #[test]
    fn validation_and_dangling_marker() {
        let app = TempApp::new();
        let (h, t) = home();
        assert_eq!(set_global_module(&app.db, &reg(), &t, "nope", true).unwrap_err().code, crate::error::ErrorCode::NotFound);
        let alpha = h.path().join(".alpha").join("ALPHA.md");
        std::fs::write(&alpha, format!("top\n{GLOBAL_MARKER_START}\nhalf")).unwrap();
        assert_eq!(set_global_module(&app.db, &reg(), &t, "gamma", true).unwrap_err().code, crate::error::ErrorCode::Corrupt);
        sync_global(&app.db, &reg(), &t, true).unwrap();
        let a = std::fs::read_to_string(&alpha).unwrap();
        assert!(a.starts_with("top\n") && !a.contains("half") && a.contains("# Gamma"));
    }

    #[test]
    fn project_region_leaves_global_modules_out() {
        let p = TempProject::new();
        let actor = Actor::human("tester");
        let r = reg().with_global(vec!["gamma".into()]);
        writer::update_config(&p.store, &r, &actor, |ac| {
            ac.files = vec!["AGENTS.md".into()];
            ac.modules = vec!["gamma".into(), "delta".into()];
            Ok(())
        })
        .unwrap();
        let s = std::fs::read_to_string(p.store.root().path.join("AGENTS.md")).unwrap();
        assert!(s.contains("# Delta"), "project module rendered");
        assert!(!s.contains("Gamma"), "global module rendered once, in the user-wide files, not named here");
    }
}
