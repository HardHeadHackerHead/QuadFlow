//! Managed region of the provider context files (agent-providers.md §7.2),
//! e.g. `AGENTS.md` at the project root, driven by
//! `ProjectConfig.agentContext`. The region holds exactly the modules turned on for the project
//! (each module stands alone); with none on there is no region, and a file that held nothing else
//! is deleted. Content outside the markers is preserved byte-for-byte; a start marker without an
//! end marker is `corrupt`.

use super::registry::ContextRegistry;
use super::skills::{self, CliPermissionChange, SkillsDirReport};
use crate::domains::project_config::{self, AgentContextConfig};
use crate::error::{CoreError, Result};
use crate::model::Actor;
use crate::store::{atomic_write, ProjectStore};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::OnceLock;

pub const MARKER_START: &str = "<!-- quadflow:context:start — managed by QuadFlow, do not edit -->";
pub const MARKER_END: &str = "<!-- quadflow:context:end -->";

fn file_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9._-]+\.md$").unwrap())
}

/// Context file names are plain root-level `*.md` names.
pub fn validate_file_name(name: &str) -> Result<()> {
    if file_re().is_match(name) && !name.starts_with('.') && name.len() <= 64 {
        Ok(())
    } else {
        Err(CoreError::invalid_input(format!("invalid context file name {name:?}: expected <name>.md (letters, digits, . _ -)")))
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextFileResult {
    pub file: String,
    /// `true` if the file was written (created or region changed).
    pub changed: bool,
    pub created: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextSyncReport {
    pub files: Vec<ContextFileResult>,
    /// Enabled modules no registered doc exists for (e.g. plugin disabled).
    pub unknown_modules: Vec<String>,
    /// Skills directories the sync changed or found something to report in ([`skills`]).
    pub skills: Vec<SkillsDirReport>,
    /// `cliPermission` rules added or removed.
    pub permissions: Vec<CliPermissionChange>,
    /// Outside skill sources that could not be downloaded (their skills wait, [`super::sources`]).
    #[serde(default)]
    pub source_errors: Vec<super::sources::SkillSourceIssue>,
}

/// The managed region (markers included, trailing newline): the docs of the enabled modules, in
/// the order they were turned on. Modules enabled for all projects are left out (they are in the
/// agents' user-wide files, `context::global`); unknown ids are skipped. `None` when nothing is left.
pub fn render_region(registry: &ContextRegistry, modules: &[String]) -> Option<String> {
    let docs: Vec<&str> = modules
        .iter()
        .filter(|m| !registry.is_global(m))
        .filter_map(|m| registry.get(m))
        .map(|m| m.markdown.as_str())
        .collect();
    if docs.is_empty() {
        return None;
    }
    let mut s = format!("{MARKER_START}\n");
    for md in docs {
        push_doc(&mut s, md);
    }
    s.push_str(MARKER_END);
    s.push('\n');
    Some(s)
}

fn push_doc(s: &mut String, md: &str) {
    s.push_str(md.trim_end());
    s.push_str("\n\n");
}

/// Replace (or append) the region in `current`. `repair` truncates a dangling
/// start marker instead of failing.
pub fn apply_region(current: &str, region: &str, file: &Path, repair: bool) -> Result<String> {
    apply_region_with(current, region, file, repair, (MARKER_START, MARKER_END))
}

/// [`apply_region`] for a region delimited by `markers` (`(start, end)`).
pub fn apply_region_with(current: &str, region: &str, file: &Path, repair: bool, markers: (&str, &str)) -> Result<String> {
    let (marker_start, marker_end) = markers;
    let start = current.find(marker_start);
    let end = start.and_then(|s| current[s..].find(marker_end).map(|e| s + e));
    Ok(match (start, end) {
        (Some(s), Some(e)) => {
            let after = &current[e + marker_end.len()..];
            let after = after.strip_prefix("\r\n").or_else(|| after.strip_prefix('\n')).unwrap_or(after);
            format!("{}{region}{after}", &current[..s])
        }
        (Some(s), None) => {
            if !repair {
                return Err(CoreError::corrupt(
                    file,
                    "QuadFlow context start marker without end marker; fix the file or run `quadflow context sync --repair` (`--global` for user-wide files)",
                ));
            }
            format!("{}{region}", &current[..s])
        }
        _ => {
            let mut s = current.to_string();
            if !s.is_empty() {
                if !s.ends_with('\n') {
                    s.push('\n');
                }
                s.push('\n');
            }
            s.push_str(region);
            s
        }
    })
}

/// `current` without the region delimited by `markers` (and the blank line [`apply_region_with`]
/// put before it); `None` when there is no complete region. Content outside is kept.
pub fn remove_region_with(current: &str, markers: (&str, &str)) -> Option<String> {
    let (marker_start, marker_end) = markers;
    let s = current.find(marker_start)?;
    let e = s + current[s..].find(marker_end)?;
    let before = &current[..s];
    // `apply_region_with` separated the region from earlier content with one blank line.
    let before = if before.ends_with("\n\n") || before.ends_with("\r\n\n") { &before[..before.len() - 1] } else { before };
    let after = &current[e + marker_end.len()..];
    let after = after.strip_prefix("\r\n").or_else(|| after.strip_prefix('\n')).unwrap_or(after);
    Some(format!("{before}{after}"))
}

/// Rewrite the managed region of every configured context file and bring the agents' skills
/// directories and permission rules in line ([`skills::sync_project`]), under the project lock.
///
/// Outside skill sources the turned-on modules need are downloaded first (outside the lock); one
/// that cannot be is reported in `sourceErrors` and its skills are left as they are.
pub fn sync(project: &ProjectStore, registry: &ContextRegistry, actor: &Actor, repair: bool) -> Result<ContextSyncReport> {
    let root = project.root().path.clone();
    let source_errors = if registry.remote_sources().is_empty() {
        Vec::new()
    } else {
        let ac = project_config::read(project)?.agent_context;
        super::sources::ensure_for_project(registry, &ac.modules, &ac.disabled_skills)
    };
    project.write(actor, |tx| {
        let cfg: project_config::ProjectConfig = tx.read_singleton()?;
        let mut report = sync_files(&root, &cfg.agent_context, registry, repair)?;
        let (skills, permissions) = skills::sync_project(tx, &root, &cfg.agent_context, registry)?;
        report.skills = skills;
        report.permissions = permissions;
        report.source_errors = source_errors;
        Ok(report)
    })
}

fn sync_files(root: &Path, ac: &AgentContextConfig, registry: &ContextRegistry, repair: bool) -> Result<ContextSyncReport> {
    let region = render_region(registry, &ac.modules);
    let mut report = ContextSyncReport {
        unknown_modules: ac.modules.iter().filter(|m| registry.get(m).is_none()).cloned().collect(),
        ..Default::default()
    };
    for name in &ac.files {
        validate_file_name(name)?;
        let path = root.join(name);
        let existing = match std::fs::read(&path) {
            Ok(b) => Some(String::from_utf8(b).map_err(|_| CoreError::corrupt(&path, "not UTF-8"))?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(CoreError::io(&path, e)),
        };
        let next = match (&region, existing.as_deref()) {
            (Some(region), cur) => Some(apply_region(cur.unwrap_or(""), region, &path, repair)?),
            // Nothing to write: never create a file for it.
            (None, None) => None,
            (None, Some(cur)) => Some(without_region(cur, &path, repair)?),
        };
        let Some(next) = next else {
            report.files.push(ContextFileResult { file: name.clone(), changed: false, created: false });
            continue;
        };
        let changed = existing.as_deref() != Some(next.as_str());
        if changed && region.is_none() && next.trim().is_empty() {
            // The file held only QuadFlow's region.
            std::fs::remove_file(&path).map_err(|e| CoreError::io(&path, e))?;
        } else if changed {
            atomic_write(&path, next.as_bytes())?;
        }
        report.files.push(ContextFileResult { file: name.clone(), changed, created: existing.is_none() });
    }
    Ok(report)
}

/// `current` without the managed region (unchanged when it has none).
fn without_region(current: &str, file: &Path, repair: bool) -> Result<String> {
    if let Some(next) = remove_region_with(current, (MARKER_START, MARKER_END)) {
        return Ok(next);
    }
    match current.find(MARKER_START) {
        None => Ok(current.to_string()),
        Some(_) if !repair => Err(CoreError::corrupt(
            file,
            "QuadFlow context start marker without end marker; fix the file or run `quadflow context sync --repair` (`--global` for user-wide files)",
        )),
        Some(s) => {
            let before = current[..s].trim_end_matches(['\r', '\n']);
            Ok(if before.is_empty() { String::new() } else { format!("{before}\n") })
        }
    }
}

/// Update `agentContext` (validated) and sync.
pub fn update_config(
    project: &ProjectStore,
    registry: &ContextRegistry,
    actor: &Actor,
    f: impl FnOnce(&mut AgentContextConfig) -> Result<()>,
) -> Result<(AgentContextConfig, ContextSyncReport)> {
    let mut ac = project_config::read(project)?.agent_context;
    f(&mut ac)?;
    let mut seen = std::collections::HashSet::new();
    ac.modules.retain(|m| seen.insert(m.clone()));
    let mut seen = std::collections::HashSet::new();
    ac.disabled_skills.retain(|m| seen.insert(m.clone()));
    let mut seen = std::collections::HashSet::new();
    for f in &ac.files {
        validate_file_name(f)?;
    }
    ac.files.retain(|f| seen.insert(f.to_lowercase()));
    project_config::update(
        project,
        actor,
        project_config::ProjectConfigPatch { agent_context: Some(ac.clone()), ..Default::default() },
    )?;
    let report = sync(project, registry, actor, false)?;
    Ok((ac, report))
}

pub fn enable_module(project: &ProjectStore, registry: &ContextRegistry, actor: &Actor, id: &str) -> Result<ContextSyncReport> {
    if registry.get(id).is_none() {
        return Err(unknown_module(registry, id));
    }
    // The skills it brings from outside sources are downloaded first: offline, it stays off.
    let ac = project_config::read(project)?.agent_context;
    if !ac.modules.iter().any(|m| m == id) {
        super::sources::ensure_for_enable(registry, &ac.modules, &ac.disabled_skills, id, false)?;
    }
    update_config(project, registry, actor, |ac| {
        if !ac.modules.iter().any(|m| m == id) {
            ac.modules.push(id.to_string());
        }
        Ok(())
    })
    .map(|(_, r)| r)
}

pub fn disable_module(project: &ProjectStore, registry: &ContextRegistry, actor: &Actor, id: &str) -> Result<ContextSyncReport> {
    update_config(project, registry, actor, |ac| {
        let before = ac.modules.len();
        ac.modules.retain(|m| m != id);
        if before == ac.modules.len() && registry.get(id).is_none() {
            return Err(unknown_module(registry, id));
        }
        Ok(())
    })
    .map(|(_, r)| r)
}

/// Turn every module off for the project (its docs and skills go).
pub fn reset_modules(project: &ProjectStore, registry: &ContextRegistry, actor: &Actor) -> Result<ContextSyncReport> {
    update_config(project, registry, actor, |ac| {
        ac.modules.clear();
        Ok(())
    })
    .map(|(_, r)| r)
}

/// Turn a plugin skill on or off for the project (`agentContext.disabledSkills`) and sync: an
/// off skill is removed from the project's skills directories like one whose module went off
/// (an edited copy is kept), and written again when turned back on while its modules are on.
/// Skills installed for all projects are switched with [`super::global::set_global_skill`].
pub fn set_skill(project: &ProjectStore, registry: &ContextRegistry, actor: &Actor, id: &str, enabled: bool) -> Result<ContextSyncReport> {
    if registry.skill(id).is_none() {
        return Err(unknown_skill(registry, id));
    }
    update_config(project, registry, actor, |ac| {
        if enabled {
            ac.disabled_skills.retain(|s| s != id);
        } else if !ac.disabled_skills.iter().any(|s| s == id) {
            ac.disabled_skills.push(id.to_string());
        }
        Ok(())
    })
    .map(|(_, r)| r)
}

pub fn unknown_skill(registry: &ContextRegistry, id: &str) -> CoreError {
    let ids: Vec<&str> = registry.skills().iter().map(|s| s.id.as_str()).collect();
    CoreError::not_found(format!("unknown skill {id:?}; known: {}", ids.join(", ")))
}

pub fn unknown_module(registry: &ContextRegistry, id: &str) -> CoreError {
    CoreError::not_found(format!("unknown context module {id:?}; known: {}", registry.ids().join(", ")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::TempProject;

    /// Builtin registry + a test doc `gamma` (no domain doc is core-bundled anymore).
    fn reg() -> ContextRegistry {
        let mut r = ContextRegistry::builtin();
        r.add("gamma", "Gamma", "test", "# Gamma\n\nGamma docs.\n");
        r
    }

    fn files(p: &TempProject, names: &[&str]) {
        update_config(&p.store, &reg(), &Actor::human("tester"), |ac| {
            ac.files = names.iter().map(|s| s.to_string()).collect();
            Ok(())
        })
        .unwrap();
    }

    fn read(p: &TempProject, name: &str) -> String {
        std::fs::read_to_string(p.store.root().path.join(name)).unwrap()
    }

    #[test]
    fn region_layout() {
        let mut registry = reg();
        registry.add("alpha", "Alpha", "test", "# Alpha\n\nAlpha docs.\n");
        registry.add("beta", "Beta", "test", "# Beta\n\nBeta docs.\n");
        let r = render_region(&registry, &["beta".into(), "gone".into(), "alpha".into()]).unwrap();
        assert_eq!(r, format!("{MARKER_START}\n# Beta\n\nBeta docs.\n\n# Alpha\n\nAlpha docs.\n\n{MARKER_END}\n"));
        assert!(!r.contains("Gamma") && !r.contains("quadflow docs"), "only the enabled modules, nothing else");
        assert_eq!(render_region(&registry, &[]), None);
        assert_eq!(render_region(&registry, &["gone".into()]), None);
    }

    #[test]
    fn nothing_enabled_writes_nothing_and_removes_the_region() {
        let p = TempProject::new();
        let root = p.store.root().path.clone();
        std::fs::write(root.join("MINE.md"), "# Mine\n\nKeep me.\n").unwrap();
        files(&p, &["MINE.md", "AGENTS.md"]);
        assert_eq!(read(&p, "MINE.md"), "# Mine\n\nKeep me.\n");
        assert!(!root.join("AGENTS.md").exists(), "no file is created for an empty context");

        enable_module(&p.store, &reg(), &Actor::human("tester"), "gamma").unwrap();
        assert!(read(&p, "MINE.md").contains("# Gamma"));
        assert!(read(&p, "AGENTS.md").starts_with(MARKER_START));
        disable_module(&p.store, &reg(), &Actor::human("tester"), "gamma").unwrap();
        assert_eq!(read(&p, "MINE.md"), "# Mine\n\nKeep me.\n");
        assert!(!root.join("AGENTS.md").exists(), "a file that held only the region is deleted");
    }

    #[test]
    fn creates_preserves_and_is_idempotent() {
        let p = TempProject::new();
        let root = p.store.root().path.clone();
        std::fs::write(root.join("ALPHA.md"), "# Mine\r\n\r\nKeep me.\r\n").unwrap();
        files(&p, &["ALPHA.md", "AGENTS.md"]);
        enable_module(&p.store, &reg(), &Actor::human("tester"), "gamma").unwrap();
        let with = read(&p, "ALPHA.md");
        assert!(with.starts_with("# Mine\r\n\r\nKeep me.\r\n\n"));
        assert!(with.contains("# Gamma"));
        assert!(read(&p, "AGENTS.md").starts_with(MARKER_START), "created with only the region");
        std::fs::write(root.join("ALPHA.md"), format!("{with}trailer\n")).unwrap();
        let rep = disable_module(&p.store, &reg(), &Actor::human("tester"), "gamma").unwrap();
        assert!(rep.files.iter().all(|f| f.changed));
        let without = read(&p, "ALPHA.md");
        assert!(without.starts_with("# Mine\r\n\r\nKeep me.\r\n") && without.ends_with("trailer\n"));
        assert!(!without.contains("# Gamma"));
        // No change → no write.
        let rep = sync(&p.store, &reg(), &Actor::human("tester"), false).unwrap();
        assert!(rep.files.iter().all(|f| !f.changed));
        assert_eq!(project_config::read(&p.store).unwrap().agent_context.files, ["ALPHA.md", "AGENTS.md"]);
    }

    #[test]
    fn dangling_marker_is_corrupt_until_repaired() {
        for modules in [vec!["gamma".to_string()], vec![]] {
            let p = TempProject::new();
            let root = p.store.root().path.clone();
            std::fs::write(root.join("AGENTS.md"), format!("top\n{MARKER_START}\nhalf")).unwrap();
            let err = update_config(&p.store, &reg(), &Actor::human("tester"), |ac| {
                ac.files = vec!["AGENTS.md".into()];
                ac.modules = modules.clone();
                Ok(())
            })
            .unwrap_err();
            assert_eq!(err.code, crate::error::ErrorCode::Corrupt);
            assert!(err.message.contains("AGENTS.md") || format!("{err:?}").contains("AGENTS.md"));
            sync(&p.store, &reg(), &Actor::human("tester"), true).unwrap();
            let s = read(&p, "AGENTS.md");
            assert!(!s.contains("half"));
            if modules.is_empty() {
                assert_eq!(s, "top\n");
            } else {
                assert!(s.starts_with("top\n") && s.ends_with(&format!("{MARKER_END}\n")));
            }
        }
    }

    #[test]
    fn validation() {
        let p = TempProject::new();
        for bad in ["../x.md", "a/b.md", "x.txt", ".hidden.md", "a b.md"] {
            assert!(validate_file_name(bad).is_err(), "{bad}");
        }
        assert!(enable_module(&p.store, &reg(), &Actor::human("tester"), "nope").is_err());
    }
}
