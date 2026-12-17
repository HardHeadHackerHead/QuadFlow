//! Agent skills of the turned-on context modules (agent-providers.md §7.3, plugin-system.md §9.3).
//!
//! A plugin's `agentSkills` entry is written into an agent's skills directory (the provider's
//! `skills.project`, e.g. `.agent/skills/<id>/`) while every context module it `requires` is on,
//! and removed again when one is turned off. One switch per feature: the module that puts a
//! feature's doc into the context files also puts its skills into the skills directories.
//!
//! Rules:
//! - **Tracked ownership.** Each skills directory QuadFlow writes to holds a record,
//!   [`RECORD_FILE`], of the skills it wrote there with a content fingerprint. The record lives
//!   next to the copies it describes, so one mechanism serves the project directories and the
//!   user-wide ones, and a skills directory committed to git carries its record along.
//! - QuadFlow updates or removes only recorded skills whose content still matches the record. A
//!   recorded skill edited since is kept as it is (reported as `edited`); when it is no longer
//!   wanted it also leaves the record (it is the user's now). A directory not in the record (the
//!   user's own skills) is never touched; a wanted skill whose name it holds is a `conflict`,
//!   unless its content equals QuadFlow's copy, which is then adopted into the record.
//! - Where: a provider takes part in a project when its `contextFile` is one of the project's
//!   managed context files (`agentContext.files`). Skills whose modules are all on for all
//!   projects go to the providers' user-wide directories instead (synced with the user-wide
//!   context files, [`super::global`]), like the docs.
//! - The provider's `cliPermission` rule is added to its settings file while any module is on
//!   for the project (or all projects) and removed again, only if QuadFlow added it, when none is.
//!   What QuadFlow added, and the project directories it wrote skills to, are machine-local state
//!   (`.quadflow/local/agent-setup.json`), so a provider that goes away is cleaned up too.
//! - One-time cleanup: projects set up before skills were tracked hold unrecorded copies of
//!   QuadFlow's skills; [`legacy_skills`] finds them once and [`resolve_legacy_skills`] removes
//!   them on the user's confirmation.

use super::registry::{AgentSkillTarget, ContextRegistry, SkillSource};
use crate::domains::project_config::AgentContextConfig;
use crate::error::{CoreError, Result};
use crate::events::Domain;
use crate::model::Actor;
use crate::store::{atomic_write, ProjectStore, Singleton, Tx};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// The record of the skills QuadFlow wrote into a skills directory.
pub const RECORD_FILE: &str = ".quadflow-skills.json";

/// Skills QuadFlow shipped before they belonged to plugins and no plugin declares any more. The
/// one-time cleanup recognises copies of them besides the ids plugins declare.
pub const RETIRED_SKILL_IDS: &[&str] = &["plugin-dev"];

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    #[serde(default)]
    skills: BTreeMap<String, RecordEntry>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordEntry {
    /// The plugin that declared the skill.
    plugin: String,
    /// Fingerprint of the directory as QuadFlow wrote it ([`fingerprint`]).
    hash: String,
}

/// Machine-local agent setup state of a project (`.quadflow/local/agent-setup.json`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSetupLocal {
    /// Project-relative skills directories QuadFlow wrote skills to (cleaned when no provider
    /// names them any more).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skill_dirs: Vec<String>,
    /// `cliPermission` rules QuadFlow added (and may remove again).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub added_rules: Vec<AddedRule>,
    /// The one-time cleanup of unrecorded QuadFlow skills was answered (or found nothing).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub legacy_skills_answered: bool,
}

impl Singleton for AgentSetupLocal {
    const DOMAIN: Domain = Domain::ProjectConfig;
    const FILE: &'static str = "local/agent-setup.json";
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddedRule {
    pub file: String,
    pub path: Vec<String>,
    pub rule: String,
}

/// What a sync did in one skills directory.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkillsDirReport {
    /// The directory: project-relative (`/`-separated) or absolute for a user-wide one.
    pub dir: String,
    pub written: Vec<String>,
    pub updated: Vec<String>,
    pub removed: Vec<String>,
    /// Identical copies QuadFlow had not recorded, now recorded.
    pub adopted: Vec<String>,
    /// Skills QuadFlow wrote that were edited since: kept as they are (not updated, not removed).
    pub edited: Vec<String>,
    /// Wanted skills whose directory holds something QuadFlow did not write: left alone.
    pub conflicts: Vec<String>,
    /// Why nothing was written (the agent's directory does not exist on this machine).
    pub skipped: Option<String>,
    /// Wanted skills whose outside source is not downloaded (offline): left as they are.
    #[serde(default)]
    pub unavailable: Vec<String>,
}

impl SkillsDirReport {
    pub fn changed(&self) -> bool {
        !(self.written.is_empty() && self.updated.is_empty() && self.removed.is_empty() && self.adopted.is_empty())
    }

    /// Anything worth reporting (a change, or something left alone).
    pub fn notable(&self) -> bool {
        self.changed() || !self.edited.is_empty() || !self.conflicts.is_empty() || !self.unavailable.is_empty()
    }
}

/// A `cliPermission` rule added to or removed from a settings file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CliPermissionChange {
    pub file: String,
    pub rule: String,
    /// `true` = added, `false` = removed.
    pub added: bool,
}

/// Unrecorded copies of QuadFlow skills in one project skills directory ([`legacy_skills`]).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentLegacySkills {
    /// Project-relative directory.
    pub dir: String,
    pub names: Vec<String>,
}

// ---- fingerprints and copies ----

/// Fingerprint of a skill directory: every file (sorted by its `/`-separated relative path) with
/// line endings normalised to LF, so a git checkout with CRLF still matches. `None` when `dir` is
/// not a directory.
pub fn fingerprint(dir: &Path) -> Result<Option<String>> {
    if !dir.is_dir() {
        return Ok(None);
    }
    let mut files: Vec<(String, PathBuf)> = Vec::new();
    for e in walkdir::WalkDir::new(dir).follow_links(false) {
        let e = e.map_err(|e| CoreError::internal(format!("{}: {e}", dir.display())))?;
        if e.file_type().is_file() {
            let rel = e.path().strip_prefix(dir).expect("walk stays under dir").to_string_lossy().replace('\\', "/");
            files.push((rel, e.path().to_path_buf()));
        }
    }
    files.sort();
    let mut h = Sha256::new();
    for (rel, path) in files {
        let bytes = std::fs::read(&path).map_err(|e| CoreError::io(&path, e))?;
        h.update(rel.as_bytes());
        h.update([0]);
        let mut prev_cr = false;
        for &b in &bytes {
            if prev_cr && b != b'\n' {
                h.update([b'\r']);
            }
            prev_cr = b == b'\r';
            if !prev_cr {
                h.update([b]);
            }
        }
        if prev_cr {
            h.update([b'\r']);
        }
        h.update([0]);
    }
    Ok(Some(format!("{:x}", h.finalize())))
}

fn copy_dir(src: &Path, dst: &Path) -> Result<()> {
    if dst.exists() {
        std::fs::remove_dir_all(dst).map_err(|e| CoreError::io(dst, e))?;
    }
    for e in walkdir::WalkDir::new(src).follow_links(false) {
        let e = e.map_err(|e| CoreError::internal(format!("{}: {e}", src.display())))?;
        let rel = e.path().strip_prefix(src).expect("walk stays under src");
        let target = dst.join(rel);
        if e.file_type().is_dir() {
            std::fs::create_dir_all(&target).map_err(|e| CoreError::io(&target, e))?;
        } else if e.file_type().is_file() {
            let bytes = std::fs::read(e.path()).map_err(|err| CoreError::io(e.path(), err))?;
            atomic_write(&target, &bytes)?;
        }
    }
    Ok(())
}

fn read_record(dir: &Path) -> Result<Record> {
    let path = dir.join(RECORD_FILE);
    match std::fs::read(&path) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| CoreError::corrupt(&path, e)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Record::default()),
        Err(e) => Err(CoreError::io(&path, e)),
    }
}

fn write_record(dir: &Path, record: &Record) -> Result<()> {
    let mut bytes = serde_json::to_vec_pretty(record).map_err(|e| CoreError::internal(e.to_string()))?;
    bytes.push(b'\n');
    atomic_write(&dir.join(RECORD_FILE), &bytes)
}

fn is_empty_dir(dir: &Path) -> bool {
    std::fs::read_dir(dir).map(|mut d| d.next().is_none()).unwrap_or(false)
}

/// Bring `dir` to exactly the `wanted` skills (as far as QuadFlow owns them). `may_create`: the
/// directory may be created when missing. When the record empties, the record file goes and empty
/// directories are removed from `dir` up to `stop` (exclusive; `None` = `dir` only).
pub fn sync_dir(dir: &Path, shown: String, wanted: &[&SkillSource], may_create: bool, stop: Option<&Path>) -> Result<SkillsDirReport> {
    let mut report = SkillsDirReport { dir: shown, ..Default::default() };
    if !dir.is_dir() && (wanted.is_empty() || !may_create) {
        if !wanted.is_empty() {
            report.skipped = Some(format!("{} does not exist", dir.parent().unwrap_or(dir).display()));
        }
        return Ok(report);
    }
    let before = read_record(dir)?;
    let mut record = before.clone();
    for s in wanted {
        let target = dir.join(&s.id);
        let Some(src_hash) = fingerprint(&s.dir)? else {
            // An outside source not downloaded (yet): leave the copy as it is.
            if s.source.is_none() {
                return Err(CoreError::not_found(format!("skill source {}", s.dir.display())));
            }
            report.unavailable.push(s.id.clone());
            continue;
        };
        let disk = fingerprint(&target)?;
        match (record.skills.get(&s.id).map(|e| e.hash.clone()), disk) {
            (_, None) => {
                copy_dir(&s.dir, &target)?;
                report.written.push(s.id.clone());
            }
            (Some(rec), Some(disk)) if disk == rec => {
                if src_hash == rec {
                    continue;
                }
                copy_dir(&s.dir, &target)?;
                report.updated.push(s.id.clone());
            }
            (Some(_), Some(_)) => {
                report.edited.push(s.id.clone());
                continue;
            }
            (None, Some(disk)) if disk == src_hash => report.adopted.push(s.id.clone()),
            (None, Some(_)) => {
                report.conflicts.push(s.id.clone());
                continue;
            }
        }
        record.skills.insert(s.id.clone(), RecordEntry { plugin: s.plugin_id.clone(), hash: src_hash });
    }
    let wanted_ids: BTreeSet<&str> = wanted.iter().map(|s| s.id.as_str()).collect();
    let stale: Vec<(String, RecordEntry)> =
        record.skills.iter().filter(|(id, _)| !wanted_ids.contains(id.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect();
    for (id, entry) in stale {
        let target = dir.join(&id);
        match fingerprint(&target)? {
            Some(disk) if disk == entry.hash => {
                std::fs::remove_dir_all(&target).map_err(|e| CoreError::io(&target, e))?;
                report.removed.push(id.clone());
            }
            Some(_) => report.edited.push(id.clone()),
            None => {}
        }
        record.skills.remove(&id);
    }
    if record == before {
        return Ok(report);
    }
    if !record.skills.is_empty() {
        write_record(dir, &record)?;
        return Ok(report);
    }
    let path = dir.join(RECORD_FILE);
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| CoreError::io(&path, e))?;
    }
    prune_empty(dir, stop);
    Ok(report)
}

/// Remove `dir` if empty, then its empty parents up to `stop` (exclusive; `None` = `dir` only).
fn prune_empty(dir: &Path, stop: Option<&Path>) {
    let mut d = dir.to_path_buf();
    loop {
        if stop.is_some_and(|stop| d == stop || !d.starts_with(stop)) {
            break;
        }
        if !is_empty_dir(&d) || std::fs::remove_dir(&d).is_err() {
            break;
        }
        match (d.parent(), stop) {
            (Some(p), Some(stop)) if p != stop && p.starts_with(stop) => d = p.to_path_buf(),
            _ => break,
        }
    }
}

// ---- which skills go where ----

/// Skills whose modules are on in `on` (all of `requires`, one of `requiresAny`).
pub fn skills_for<'a>(registry: &'a ContextRegistry, on: &BTreeSet<&str>) -> Vec<&'a SkillSource> {
    registry.skills().iter().filter(|s| s.wanted_with(on)).collect()
}

/// Known modules of `global`.
fn known<'a>(registry: &ContextRegistry, global: &'a [String]) -> BTreeSet<&'a str> {
    global.iter().filter(|m| registry.get(m).is_some()).map(String::as_str).collect()
}

fn global_on(registry: &ContextRegistry) -> BTreeSet<&str> {
    known(registry, registry.global())
}

/// Skills for the user-wide directories: every required module is on for all projects (`global`)
/// and the skill is not turned off for all projects ([`ContextRegistry::disabled_skills`]).
pub fn user_skills<'a>(registry: &'a ContextRegistry, global: &[String]) -> Vec<&'a SkillSource> {
    skills_for(registry, &known(registry, global)).into_iter().filter(|s| !registry.is_skill_disabled(&s.id)).collect()
}

/// Skills for the project directories: their modules are on (for the project or for all
/// projects) and not already through the modules on for all projects alone (those skills are in
/// the user-wide directories), and the skill is turned off neither for the project (`disabled`,
/// `agentContext.disabledSkills`) nor for all projects.
pub fn project_skills<'a>(registry: &'a ContextRegistry, modules: &[String], disabled: &[String]) -> Vec<&'a SkillSource> {
    let global = global_on(registry);
    let mut on = global.clone();
    on.extend(modules.iter().filter(|m| registry.get(m).is_some()).map(String::as_str));
    skills_for(registry, &on)
        .into_iter()
        .filter(|s| !s.wanted_with(&global) && !registry.is_skill_disabled(&s.id) && !disabled.contains(&s.id))
        .collect()
}

/// Does `agent` take part in a project with these context files?
fn takes_part(agent: &AgentSkillTarget, ac: &AgentContextConfig) -> bool {
    ac.files.iter().any(|f| f.eq_ignore_ascii_case(&agent.context_file))
}

fn rel_shown(dir: &str) -> String {
    dir.trim_end_matches('/').to_string()
}

fn project_dir_path(root: &Path, rel: &str) -> Result<PathBuf> {
    if !crate::agents::spec::is_safe_project_path(rel) {
        return Err(CoreError::invalid_input(format!("skills directory {rel:?} must be a project-relative path")));
    }
    Ok(root.join(rel))
}

/// Project part of the context sync (called by [`super::writer::sync`] inside the project's write
/// transaction): the skills directories and the `cliPermission` rules.
pub fn sync_project(
    tx: &mut Tx,
    root: &Path,
    ac: &AgentContextConfig,
    registry: &ContextRegistry,
) -> Result<(Vec<SkillsDirReport>, Vec<CliPermissionChange>)> {
    let local: AgentSetupLocal = tx.read_singleton()?;
    let wanted = project_skills(registry, &ac.modules, &ac.disabled_skills);
    let any_on = ac.modules.iter().chain(registry.global()).any(|m| registry.get(m).is_some());

    // `cliPermission` rules: the one for `quadflow` while any module is on, and one per program a
    // plugin puts on the terminals' PATH while that plugin's module is on (API 1.12).
    let mut desired: Vec<AddedRule> = Vec::new();
    if any_on {
        let on = |m: &str| ac.modules.iter().chain(registry.global()).any(|x| x == m);
        for a in registry.agents().iter().filter(|a| takes_part(a, ac)) {
            if let Some(cp) = &a.cli_permission {
                let mut rules = vec![cp.rule.clone()];
                if let Some(template) = &cp.program_rule {
                    for (module, program) in registry.programs() {
                        if on(module) {
                            rules.push(template.replace("{program}", program));
                        }
                    }
                }
                for rule in rules {
                    let r = AddedRule { file: cp.json_file.clone(), path: cp.path.clone(), rule };
                    if !desired.contains(&r) {
                        desired.push(r);
                    }
                }
            }
        }
    }
    let mut added = local.added_rules.clone();
    let mut changes = Vec::new();
    added.retain(|r| {
        if desired.contains(r) {
            return true;
        }
        match edit_rule(root, r, false) {
            Ok(true) => changes.push(CliPermissionChange { file: r.file.clone(), rule: r.rule.clone(), added: false }),
            Ok(false) => {}
            Err(e) => log::warn!("[context] could not remove {:?} from {}: {e}", r.rule, r.file),
        }
        false
    });
    for r in desired {
        if added.contains(&r) {
            continue;
        }
        match edit_rule(root, &r, true) {
            Ok(true) => {
                changes.push(CliPermissionChange { file: r.file.clone(), rule: r.rule.clone(), added: true });
                added.push(r);
            }
            Ok(false) => {} // already there: the user's own, never removed
            Err(e) => log::warn!("[context] could not add {:?} to {}: {e}", r.rule, r.file),
        }
    }

    // Skills: every directory a provider names (wanted skills where it takes part, none elsewhere)
    // and every directory written to before.
    let mut dirs: Vec<(String, bool)> = Vec::new();
    for a in registry.agents() {
        let Some(d) = &a.project_dir else { continue };
        let d = rel_shown(d);
        let part = takes_part(a, ac);
        match dirs.iter_mut().find(|(x, _)| *x == d) {
            Some(e) => e.1 |= part,
            None => dirs.push((d, part)),
        }
    }
    for d in &local.skill_dirs {
        if !dirs.iter().any(|(x, _)| x == d) {
            dirs.push((d.clone(), false));
        }
    }
    let mut reports = Vec::new();
    let mut skill_dirs = Vec::new();
    for (d, part) in dirs {
        let path = project_dir_path(root, &d)?;
        let w: &[&SkillSource] = if part { &wanted } else { &[] };
        let r = sync_dir(&path, d.clone(), w, true, Some(root))?;
        if path.join(RECORD_FILE).is_file() {
            skill_dirs.push(d);
        }
        if r.notable() {
            reports.push(r);
        }
    }

    if skill_dirs != local.skill_dirs || added != local.added_rules {
        tx.update_singleton(|l: &mut AgentSetupLocal| {
            l.skill_dirs = skill_dirs;
            l.added_rules = added;
        })?;
    }
    Ok((reports, changes))
}

/// Add (`add`) or remove `r.rule` in the array at `r.path` of the JSON file `r.file`. Returns
/// whether the file changed. Removing prunes the containers it empties and deletes a file left
/// as `{}`.
fn edit_rule(root: &Path, r: &AddedRule, add: bool) -> Result<bool> {
    if !crate::agents::spec::is_safe_project_path(&r.file) || r.path.is_empty() {
        return Err(CoreError::invalid_input(format!("invalid permission target {:?}", r.file)));
    }
    let path = root.join(&r.file);
    let mut doc: Value = match std::fs::read(&path) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| CoreError::corrupt(&path, e))?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if !add {
                return Ok(false);
            }
            Value::Object(Default::default())
        }
        Err(e) => return Err(CoreError::io(&path, e)),
    };
    let rule = Value::String(r.rule.clone());
    let changed = if add { add_at(&mut doc, &r.path, rule) } else { remove_at(&mut doc, &r.path, &rule) };
    if !changed {
        return Ok(false);
    }
    if !add && doc.as_object().is_some_and(|o| o.is_empty()) {
        std::fs::remove_file(&path).map_err(|e| CoreError::io(&path, e))?;
        if let Some(parent) = path.parent() {
            prune_empty(parent, Some(root));
        }
        return Ok(true);
    }
    let mut bytes = serde_json::to_vec_pretty(&doc).map_err(|e| CoreError::internal(e.to_string()))?;
    bytes.push(b'\n');
    atomic_write(&path, &bytes)?;
    Ok(true)
}

fn add_at(node: &mut Value, path: &[String], rule: Value) -> bool {
    let Some(obj) = node.as_object_mut() else { return false };
    let (key, rest) = path.split_first().expect("non-empty path");
    if rest.is_empty() {
        let arr = obj.entry(key.clone()).or_insert_with(|| Value::Array(Vec::new()));
        let Some(arr) = arr.as_array_mut() else { return false };
        if arr.contains(&rule) {
            return false;
        }
        arr.push(rule);
        return true;
    }
    add_at(obj.entry(key.clone()).or_insert_with(|| Value::Object(Default::default())), rest, rule)
}

fn remove_at(node: &mut Value, path: &[String], rule: &Value) -> bool {
    let Some(obj) = node.as_object_mut() else { return false };
    let (key, rest) = path.split_first().expect("non-empty path");
    let Some(child) = obj.get_mut(key) else { return false };
    let changed = if rest.is_empty() {
        let Some(arr) = child.as_array_mut() else { return false };
        let n = arr.len();
        arr.retain(|v| v != rule);
        arr.len() != n
    } else {
        remove_at(child, rest, rule)
    };
    let empty = match child {
        Value::Array(a) => a.is_empty(),
        Value::Object(o) => o.is_empty(),
        _ => false,
    };
    if changed && empty {
        obj.remove(key);
    }
    changed
}

// ---- user-wide directories (all-projects modules) ----

/// Sync the skills of the modules on for all projects (`global`) into `dirs` (absolute user-wide
/// skills directories of the providers; a directory is created only when its parent exists) and
/// clean the directories written before (`previous`) that are no longer targets. Returns the
/// reports and the directories that now hold QuadFlow skills.
pub fn sync_user_dirs(
    registry: &ContextRegistry,
    global: &[String],
    dirs: &[PathBuf],
    previous: &[String],
) -> Result<(Vec<SkillsDirReport>, Vec<String>)> {
    let wanted = user_skills(registry, global);
    let mut all: Vec<(PathBuf, bool)> = dirs.iter().map(|d| (d.clone(), true)).collect();
    for p in previous {
        let p = PathBuf::from(p);
        if !all.iter().any(|(d, _)| same_path(d, &p)) {
            all.push((p, false));
        }
    }
    let mut reports = Vec::new();
    let mut now = Vec::new();
    for (d, target) in all {
        let w: &[&SkillSource] = if target { &wanted } else { &[] };
        let may_create = d.parent().is_some_and(Path::is_dir);
        let r = sync_dir(&d, d.display().to_string(), w, may_create, None)?;
        if d.join(RECORD_FILE).is_file() {
            now.push(d.display().to_string());
        }
        if r.notable() || r.skipped.is_some() {
            reports.push(r);
        }
    }
    Ok((reports, now))
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
    } else {
        a == b
    }
}

// ---- launching a skill the agent does not have ----

/// A launch prompt that runs a QuadFlow skill as a slash command (`/<id> <args>`), for an agent
/// that does not have that skill: its module is off, the agent reads no skills, or it works in a
/// directory without them (a worktree). Returns the skill's instructions inline (frontmatter
/// dropped, `$ARGUMENTS` replaced), so plugin buttons that start skills work regardless; `None`
/// when the prompt is not such a command or the agent has the skill (`cwd`'s skills directory of
/// `provider_id`, or its user-wide one).
pub fn inline_missing_skill(
    registry: &ContextRegistry,
    provider_id: &str,
    cwd: &Path,
    env: &crate::agents::detect::ProcessEnv,
    prompt: &str,
) -> Option<String> {
    let rest = prompt.trim_start().strip_prefix('/')?;
    let (id, args) = match rest.find(char::is_whitespace) {
        Some(i) => (&rest[..i], rest[i..].trim()),
        None => (rest.trim_end(), ""),
    };
    let skill = registry.skill(id)?;
    if let Some(agent) = registry.agents().iter().find(|a| a.provider_id == provider_id) {
        let has = |dir: Option<PathBuf>| dir.is_some_and(|d| d.join(id).join("SKILL.md").is_file());
        let project = agent.project_dir.as_deref().filter(|d| crate::agents::spec::is_safe_project_path(d)).map(|d| cwd.join(d));
        let user = agent.user_dir.as_deref().and_then(|t| super::global::expand_user_dir(t, env).ok());
        if has(project) || has(user) {
            return None;
        }
    }
    let md = std::fs::read_to_string(skill.dir.join("SKILL.md")).ok()?.replace("\r\n", "\n");
    // Drop the frontmatter (`---` … `---`).
    let body = md
        .strip_prefix("---\n")
        .and_then(|r| r.find("\n---").map(|i| &r[i + 4..]))
        .map(|b| b.split_once('\n').map_or("", |(_, after)| after))
        .unwrap_or(&md);
    let body = body.replace("$ARGUMENTS", args);
    let given = if args.is_empty() { String::new() } else { format!(" Arguments: {args}") };
    Some(format!("Follow the QuadFlow skill \"{id}\" below.{given}\n\n{}", body.trim()))
}

// ---- one-time cleanup of unrecorded copies ----

/// Top-level entries under `rel` that git tracks (none when git cannot tell).
fn git_tracked(root: &Path, rel: &str) -> BTreeSet<String> {
    let mut cmd = std::process::Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd
        .args(["ls-files", "-z", "--", rel])
        .current_dir(root)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output();
    let Ok(out) = out else { return BTreeSet::new() };
    if !out.status.success() {
        return BTreeSet::new();
    }
    let prefix = format!("{}/", rel.trim_end_matches('/'));
    String::from_utf8_lossy(&out.stdout)
        .split('\0')
        .filter_map(|f| f.strip_prefix(&prefix))
        .filter_map(|f| f.split('/').next().map(str::to_string))
        .collect()
}

fn legacy_in(root: &Path, rel: &str, registry: &ContextRegistry) -> Result<Vec<String>> {
    let dir = project_dir_path(root, rel)?;
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let record = read_record(&dir)?;
    let known = registry.known_skill_ids();
    let mut names: Vec<String> = Vec::new();
    for e in std::fs::read_dir(&dir).map_err(|e| CoreError::io(&dir, e))? {
        let e = e.map_err(|e| CoreError::io(&dir, e))?;
        let name = e.file_name().to_string_lossy().to_string();
        let ours = known.contains(&name) || RETIRED_SKILL_IDS.contains(&name.as_str());
        if ours && e.path().join("SKILL.md").is_file() && !record.skills.contains_key(&name) {
            names.push(name);
        }
    }
    if names.is_empty() {
        return Ok(names);
    }
    let tracked = git_tracked(root, rel);
    names.retain(|n| !tracked.contains(n));
    names.sort();
    Ok(names)
}

/// Unrecorded copies of QuadFlow's skills (an id a plugin declares, or a retired one) in the
/// project's skills directories that git does not track. Empty once the user answered
/// ([`resolve_legacy_skills`]); finding nothing marks the project answered.
pub fn legacy_skills(store: &ProjectStore, registry: &ContextRegistry, actor: &Actor) -> Result<Vec<AgentLegacySkills>> {
    let local: AgentSetupLocal = store.read_singleton()?;
    if local.legacy_skills_answered {
        return Ok(Vec::new());
    }
    let root = store.root().path.clone();
    let mut dirs: Vec<String> = Vec::new();
    for a in registry.agents() {
        if let Some(d) = &a.project_dir {
            let d = rel_shown(d);
            if !dirs.contains(&d) {
                dirs.push(d);
            }
        }
    }
    let mut out = Vec::new();
    for d in dirs {
        let names = legacy_in(&root, &d, registry)?;
        if !names.is_empty() {
            out.push(AgentLegacySkills { dir: d, names });
        }
    }
    if out.is_empty() && !registry.agents().is_empty() {
        store.write(actor, |tx| tx.update_singleton(|l: &mut AgentSetupLocal| l.legacy_skills_answered = true).map(|_| ()))?;
    }
    Ok(out)
}

/// Answer the one-time cleanup: with `remove`, delete the unrecorded copies [`legacy_skills`]
/// reports (checked again). Either way the project is not asked again. Returns the removed
/// directories (project-relative). Run the context sync afterwards so the skills of the modules
/// that are on are written in their current version.
pub fn resolve_legacy_skills(store: &ProjectStore, registry: &ContextRegistry, actor: &Actor, remove: bool) -> Result<Vec<String>> {
    let root = store.root().path.clone();
    let found = if remove { legacy_skills(store, registry, actor)? } else { Vec::new() };
    let mut removed = Vec::new();
    for l in found {
        let dir = project_dir_path(&root, &l.dir)?;
        for n in l.names {
            let p = dir.join(&n);
            std::fs::remove_dir_all(&p).map_err(|e| CoreError::io(&p, e))?;
            removed.push(format!("{}/{n}", l.dir));
        }
        if is_empty_dir(&dir) {
            let _ = std::fs::remove_dir(&dir);
        }
    }
    store.write(actor, |tx| tx.update_singleton(|l: &mut AgentSetupLocal| l.legacy_skills_answered = true).map(|_| ()))?;
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::spec::CliPermissionSpec;
    use crate::context::writer;
    use crate::testing::TempProject;

    struct Fixture {
        _src: tempfile::TempDir,
        reg: ContextRegistry,
        p: TempProject,
    }

    fn skill(src: &Path, id: &str, body: &str, requires: &[&str]) -> SkillSource {
        let dir = src.join(id);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), body).unwrap();
        SkillSource::bundled(id, requires[0], dir, requires.iter().map(|s| s.to_string()).collect())
    }

    fn fixture() -> Fixture {
        let src = tempfile::tempdir().unwrap();
        let mut reg = ContextRegistry::builtin();
        reg.add("alpha", "Alpha", "alpha", "# Alpha\n");
        reg.add("beta", "Beta", "beta", "# Beta\n");
        reg.add_skill(skill(src.path(), "a-one", "alpha one\n", &["alpha"]));
        reg.add_skill(skill(src.path(), "ab-both", "both\n", &["alpha", "beta"]));
        reg.add_skill(skill(src.path(), "b-one", "beta one\n", &["beta"]));
        reg.add_agent(AgentSkillTarget {
            provider_id: "agent".into(),
            context_file: "AGENT.md".into(),
            project_dir: Some(".agent/skills".into()),
            user_dir: None,
            cli_permission: Some(CliPermissionSpec {
                json_file: ".agent/settings.json".into(),
                path: vec!["permissions".into(), "allow".into()],
                rule: "Run(quadflow)".into(),
                program_rule: Some("Run({program})".into()),
            }),
        });
        let p = TempProject::new();
        writer::update_config(&p.store, &reg, &Actor::human("t"), |ac| {
            ac.files = vec!["AGENT.md".into()];
            Ok(())
        })
        .unwrap();
        Fixture { _src: src, reg, p }
    }

    fn actor() -> Actor {
        Actor::human("t")
    }

    fn root(f: &Fixture) -> PathBuf {
        f.p.store.root().path.clone()
    }

    fn skills_on_disk(f: &Fixture) -> Vec<String> {
        let d = root(f).join(".agent/skills");
        let mut v: Vec<String> = std::fs::read_dir(&d)
            .map(|r| r.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect())
            .unwrap_or_default();
        v.sort();
        v
    }

    /// A program a plugin puts on the terminals' PATH gets the provider's `programRule` while that
    /// plugin's module is on, and loses it when the module goes off; `quadflow`'s rule is not tied
    /// to it.
    #[test]
    fn a_plugin_program_is_allowed_while_its_module_is_on() {
        let mut f = fixture();
        f.reg.add_program("beta", "rite");
        let allow = |f: &Fixture| -> Vec<String> {
            let text = std::fs::read_to_string(root(f).join(".agent/settings.json")).unwrap_or_else(|_| "{}".into());
            let v: Value = serde_json::from_str(&text).unwrap();
            v["permissions"]["allow"].as_array().map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect()).unwrap_or_default()
        };
        writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        assert_eq!(allow(&f), ["Run(quadflow)"]);
        writer::enable_module(&f.p.store, &f.reg, &actor(), "beta").unwrap();
        assert_eq!(allow(&f), ["Run(quadflow)", "Run(rite)"]);
        writer::disable_module(&f.p.store, &f.reg, &actor(), "beta").unwrap();
        assert_eq!(allow(&f), ["Run(quadflow)"]);
    }

    #[test]
    fn module_switch_writes_and_removes_skills_and_the_rule() {
        let f = fixture();
        assert!(!root(&f).join(".agent").exists(), "nothing on: nothing written");
        let rep = writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        assert_eq!(rep.skills[0].written, ["a-one"]);
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "a-one"]);
        let settings: Value = serde_json::from_str(&std::fs::read_to_string(root(&f).join(".agent/settings.json")).unwrap()).unwrap();
        assert_eq!(settings, serde_json::json!({"permissions": {"allow": ["Run(quadflow)"]}}));

        writer::enable_module(&f.p.store, &f.reg, &actor(), "beta").unwrap();
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "a-one", "ab-both", "b-one"], "a skill needing both appears once both are on");
        writer::disable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "b-one"]);
        let rep = writer::disable_module(&f.p.store, &f.reg, &actor(), "beta").unwrap();
        assert_eq!(rep.skills[0].removed, ["b-one"]);
        assert_eq!(rep.permissions, [CliPermissionChange { file: ".agent/settings.json".into(), rule: "Run(quadflow)".into(), added: false }]);
        assert!(!root(&f).join(".agent").exists(), "everything QuadFlow wrote is gone, empty dirs too");
        assert_eq!(f.p.store.read_singleton::<AgentSetupLocal>().unwrap(), AgentSetupLocal::default());
    }

    #[test]
    fn users_skills_rules_and_edits_are_kept() {
        let f = fixture();
        let dir = root(&f).join(".agent/skills");
        std::fs::create_dir_all(dir.join("mine")).unwrap();
        std::fs::write(dir.join("mine/SKILL.md"), "mine").unwrap();
        std::fs::create_dir_all(dir.join("b-one")).unwrap();
        std::fs::write(dir.join("b-one/SKILL.md"), "my own b-one").unwrap();
        std::fs::write(root(&f).join(".agent/settings.json"), r#"{"permissions":{"allow":["Run(quadflow)","Other"]},"x":1}"#).unwrap();

        writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        let rep = writer::enable_module(&f.p.store, &f.reg, &actor(), "beta").unwrap();
        assert_eq!(rep.skills[0].conflicts, ["b-one"], "a same-named dir QuadFlow did not write is left alone");
        assert!(rep.permissions.is_empty(), "the rule was there already");
        assert_eq!(std::fs::read_to_string(dir.join("b-one/SKILL.md")).unwrap(), "my own b-one");

        // An edited QuadFlow skill is kept, not updated or removed.
        std::fs::write(dir.join("a-one/SKILL.md"), "alpha one, edited\n").unwrap();
        let rep = writer::reset_modules(&f.p.store, &f.reg, &actor()).unwrap();
        assert_eq!(rep.skills[0].edited, ["a-one"]);
        assert_eq!(rep.skills[0].removed, ["ab-both"]);
        assert_eq!(std::fs::read_to_string(dir.join("a-one/SKILL.md")).unwrap(), "alpha one, edited\n");
        assert!(dir.join("mine/SKILL.md").is_file() && dir.join("b-one").is_dir());
        let settings = std::fs::read_to_string(root(&f).join(".agent/settings.json")).unwrap();
        assert!(settings.contains("Run(quadflow)"), "the user's own rule is never removed");
        // The edited skill is the user's now: turning alpha on again leaves it alone.
        let rep = writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        assert_eq!(rep.skills[0].conflicts, ["a-one"]);
    }

    #[test]
    fn content_changes_update_unchanged_copies_and_crlf_matches() {
        let f = fixture();
        writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        let dst = root(&f).join(".agent/skills/a-one/SKILL.md");
        // A CRLF checkout of the same content is not an edit.
        std::fs::write(&dst, "alpha one\r\n").unwrap();
        std::fs::write(f.reg.skill("a-one").unwrap().dir.join("SKILL.md"), "alpha one v2\n").unwrap();
        let rep = writer::sync(&f.p.store, &f.reg, &actor(), false).unwrap();
        assert_eq!(rep.skills[0].updated, ["a-one"]);
        assert_eq!(std::fs::read_to_string(&dst).unwrap(), "alpha one v2\n");
        // No change: no report.
        assert!(writer::sync(&f.p.store, &f.reg, &actor(), false).unwrap().skills.is_empty());
    }

    #[test]
    fn identical_unrecorded_copies_are_adopted_and_providers_must_take_part() {
        let f = fixture();
        let dir = root(&f).join(".agent/skills/a-one");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), "alpha one\n").unwrap();
        let rep = writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        assert_eq!(rep.skills[0].adopted, ["a-one"]);
        // The provider's context file is no longer managed: its skills and rule go.
        writer::update_config(&f.p.store, &f.reg, &actor(), |ac| {
            ac.files = vec!["OTHER.md".into()];
            Ok(())
        })
        .unwrap();
        assert!(!root(&f).join(".agent").exists());
    }

    #[test]
    fn global_modules_go_to_user_dirs_not_the_project() {
        let f = fixture();
        let reg = f.reg.clone().with_global(vec!["beta".into()]);
        writer::enable_module(&f.p.store, &reg, &actor(), "alpha").unwrap();
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "a-one", "ab-both"], "b-one is user-wide; ab-both needs the project's alpha");
        let home = tempfile::tempdir().unwrap();
        let user = home.path().join(".agent/skills");
        // The agent is not set up (no .agent dir): skipped.
        let g = vec!["beta".to_string()];
        let (r, now) = sync_user_dirs(&reg, &g, &[user.clone()], &[]).unwrap();
        assert!(r[0].skipped.is_some() && now.is_empty());
        std::fs::create_dir_all(home.path().join(".agent")).unwrap();
        let (r, now) = sync_user_dirs(&reg, &g, &[user.clone()], &[]).unwrap();
        assert_eq!(r[0].written, ["b-one"]);
        assert_eq!(now, [user.display().to_string()]);
        // Turned off for all projects: removed again, the agent's own dir stays.
        let (r, now) = sync_user_dirs(&reg, &[], &[], &now).unwrap();
        assert_eq!(r[0].removed, ["b-one"]);
        assert!(now.is_empty() && !user.exists() && home.path().join(".agent").is_dir());
    }

    #[test]
    fn per_skill_switches_remove_and_restore_one_skill() {
        let f = fixture();
        writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        writer::enable_module(&f.p.store, &f.reg, &actor(), "beta").unwrap();
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "a-one", "ab-both", "b-one"]);
        // Off for the project: removed like a module turned off; the others stay.
        let rep = writer::set_skill(&f.p.store, &f.reg, &actor(), "ab-both", false).unwrap();
        assert_eq!(rep.skills[0].removed, ["ab-both"]);
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "a-one", "b-one"]);
        let ac = crate::domains::project_config::read(&f.p.store).unwrap().agent_context;
        assert_eq!(ac.disabled_skills, ["ab-both"], "kept in the shared project config");
        // Idempotent; stays off across a module toggle.
        writer::set_skill(&f.p.store, &f.reg, &actor(), "ab-both", false).unwrap();
        writer::disable_module(&f.p.store, &f.reg, &actor(), "beta").unwrap();
        writer::enable_module(&f.p.store, &f.reg, &actor(), "beta").unwrap();
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "a-one", "b-one"]);
        // On again: written again.
        let rep = writer::set_skill(&f.p.store, &f.reg, &actor(), "ab-both", true).unwrap();
        assert_eq!(rep.skills[0].written, ["ab-both"]);
        assert!(crate::domains::project_config::read(&f.p.store).unwrap().agent_context.disabled_skills.is_empty());
        // An edited copy is kept when switched off.
        std::fs::write(root(&f).join(".agent/skills/a-one/SKILL.md"), "mine
").unwrap();
        let rep = writer::set_skill(&f.p.store, &f.reg, &actor(), "a-one", false).unwrap();
        assert_eq!(rep.skills[0].edited, ["a-one"]);
        assert_eq!(writer::set_skill(&f.p.store, &f.reg, &actor(), "nope", false).unwrap_err().code, crate::error::ErrorCode::NotFound);
    }

    #[test]
    fn skills_off_for_all_projects_go_nowhere() {
        let f = fixture();
        let app = crate::testing::TempApp::new();
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(home.path().join(".agent")).unwrap();
        let user = home.path().join(".agent/skills");
        let target = crate::context::global::GlobalContextTarget {
            provider_id: "agent".into(),
            display_name: "Agent".into(),
            path: home.path().join(".agent/AGENT.md").display().to_string(),
            available: true,
            skills_dir: Some(user.display().to_string()),
        };
        let g = crate::context::global::set_global_module(&app.db, &f.reg, &[target.clone()], "beta", true).unwrap();
        assert_eq!(g.skills[0].written, ["b-one"]);
        let g = crate::context::global::set_global_skill(&app.db, &f.reg, &[target.clone()], "b-one", false).unwrap();
        assert_eq!(g.skills[0].removed, ["b-one"], "the stale registry does not matter: the stored list counts");
        assert_eq!(crate::context::global::disabled_skills(&app.db).unwrap(), ["b-one"]);
        // Projects built with the list leave it out too.
        let reg = f.reg.clone().with_global(vec!["beta".into()]).with_disabled_skills(vec!["b-one".into()]);
        writer::enable_module(&f.p.store, &reg, &actor(), "alpha").unwrap();
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "a-one", "ab-both"]);
        let reg = reg.with_disabled_skills(vec!["ab-both".into()]);
        writer::sync(&f.p.store, &reg, &actor(), false).unwrap();
        assert_eq!(skills_on_disk(&f), [RECORD_FILE, "a-one"]);
        // On again for all projects.
        let g = crate::context::global::set_global_skill(&app.db, &f.reg, &[target], "b-one", true).unwrap();
        assert_eq!(g.skills[0].written, ["b-one"]);
        assert!(crate::context::global::disabled_skills(&app.db).unwrap().is_empty());
    }

    #[test]
    fn legacy_copies_are_offered_once() {
        let f = fixture();
        let dir = root(&f).join(".agent/skills");
        for (n, body) in [("b-one", "old b"), ("plugin-dev", "dev"), ("mine", "mine")] {
            std::fs::create_dir_all(dir.join(n)).unwrap();
            std::fs::write(dir.join(n).join("SKILL.md"), body).unwrap();
        }
        writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        let found = legacy_skills(&f.p.store, &f.reg, &actor()).unwrap();
        assert_eq!(found, [AgentLegacySkills { dir: ".agent/skills".into(), names: vec!["b-one".into(), "plugin-dev".into()] }]);
        let removed = resolve_legacy_skills(&f.p.store, &f.reg, &actor(), true).unwrap();
        assert_eq!(removed, [".agent/skills/b-one", ".agent/skills/plugin-dev"]);
        assert!(dir.join("mine").is_dir() && dir.join("a-one").is_dir());
        // Answered: not offered again.
        std::fs::create_dir_all(dir.join("plugin-dev")).unwrap();
        std::fs::write(dir.join("plugin-dev/SKILL.md"), "dev").unwrap();
        assert!(legacy_skills(&f.p.store, &f.reg, &actor()).unwrap().is_empty());
    }

    #[test]
    fn launching_a_missing_skill_inlines_it() {
        let f = fixture();
        let env = crate::agents::detect::ProcessEnv::default();
        let src = f.reg.skill("a-one").unwrap().dir.join("SKILL.md");
        std::fs::write(&src, "---\nname: a-one\ndescription: x\n---\n\n# A one\n\nDo $ARGUMENTS now.\n").unwrap();
        let p = inline_missing_skill(&f.reg, "agent", &root(&f), &env, "/a-one X-1 fast").unwrap();
        assert_eq!(p, "Follow the QuadFlow skill \"a-one\" below. Arguments: X-1 fast\n\n# A one\n\nDo X-1 fast now.");
        assert!(inline_missing_skill(&f.reg, "agent", &root(&f), &env, "/unknown x").is_none());
        assert!(inline_missing_skill(&f.reg, "agent", &root(&f), &env, "fix /a-one").is_none());
        // The agent has it: the slash command stays.
        writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        assert!(inline_missing_skill(&f.reg, "agent", &root(&f), &env, "/a-one").is_none());
        assert!(inline_missing_skill(&f.reg, "other", &root(&f), &env, "/a-one").is_some(), "an agent without skills gets it inline");
    }

    #[test]
    fn whole_skill_folders_are_copied_tracked_and_removed() {
        let f = fixture();
        let src = f.reg.skill("a-one").unwrap().dir.clone();
        std::fs::create_dir_all(src.join("references")).unwrap();
        std::fs::create_dir_all(src.join("scripts/lib")).unwrap();
        std::fs::write(src.join("references/api.md"), "ref\n").unwrap();
        std::fs::write(src.join("scripts/lib/run.sh"), "echo hi\n").unwrap();
        writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        let dst = root(&f).join(".agent/skills/a-one");
        assert_eq!(std::fs::read_to_string(dst.join("scripts/lib/run.sh")).unwrap(), "echo hi\n");
        // A new file in the plugin's copy updates the unchanged folder.
        std::fs::write(src.join("references/more.md"), "more\n").unwrap();
        assert_eq!(writer::sync(&f.p.store, &f.reg, &actor(), false).unwrap().skills[0].updated, ["a-one"]);
        assert!(dst.join("references/more.md").is_file());
        // An edit to a nested file counts as an edit: kept.
        std::fs::write(dst.join("references/api.md"), "mine\n").unwrap();
        let rep = writer::disable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        assert_eq!(rep.skills[0].edited, ["a-one"]);
        assert!(dst.join("scripts/lib/run.sh").is_file());
        // Unedited: the whole folder goes.
        std::fs::remove_dir_all(&dst).unwrap();
        writer::enable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        writer::disable_module(&f.p.store, &f.reg, &actor(), "alpha").unwrap();
        assert!(!dst.exists());
    }

    #[test]
    fn rule_editing_prunes_what_it_emptied() {
        let d = tempfile::tempdir().unwrap();
        let r = AddedRule { file: "s.json".into(), path: vec!["a".into(), "b".into()], rule: "R".into() };
        assert!(edit_rule(d.path(), &r, true).unwrap());
        assert!(!edit_rule(d.path(), &r, true).unwrap());
        assert!(edit_rule(d.path(), &r, false).unwrap());
        assert!(!d.path().join("s.json").exists(), "a file left as {{}} is deleted");
        std::fs::write(d.path().join("s.json"), r#"{"a":{"b":["R","S"]},"c":2}"#).unwrap();
        assert!(edit_rule(d.path(), &r, false).unwrap());
        let v: Value = serde_json::from_str(&std::fs::read_to_string(d.path().join("s.json")).unwrap()).unwrap();
        assert_eq!(v, serde_json::json!({"a":{"b":["S"]},"c":2}));
        assert!(fingerprint(&d.path().join("nope")).unwrap().is_none());
    }
}
