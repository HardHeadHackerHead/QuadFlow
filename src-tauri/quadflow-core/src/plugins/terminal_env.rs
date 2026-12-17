//! `contributes.terminalEnvironment` (API 1.12): the PATH folders and variables plugins add to a
//! terminal QuadFlow starts. A plugin's contribution applies only when its `requires` context
//! module is on for the terminal's project (found by walking up from the terminal's folder, as the
//! CLI does) or on for all projects, and only while the plugin is active and holds the permission
//! `terminal:env`. The shell applies the result where every PTY is created, so agents, plain
//! shells and restored terminals all get the same environment.

use super::manifest::{template_vars, TerminalEnvironmentSpec};
use super::permissions::Permission;
use super::registry::PluginRegistry;
use crate::context::registry::plugin_module_id;
use crate::domains::project_config::ProjectConfig;
use crate::paths::find_project_root;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// What a terminal gets from plugins.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TerminalEnv {
    /// Folders to prepend to `PATH`, in order (plugins in registry order).
    pub path: Vec<PathBuf>,
    /// Variables to set (already expanded). A plugin later in registry order does not override
    /// an earlier one.
    pub env: BTreeMap<String, String>,
}

impl TerminalEnv {
    pub fn is_empty(&self) -> bool {
        self.path.is_empty() && self.env.is_empty()
    }

    /// `PATH` with [`Self::path`] in front of `base` (the terminal's PATH so far). Folders already
    /// in `base` are moved to the front rather than repeated.
    pub fn prepend_path(&self, base: Option<&std::ffi::OsStr>) -> Option<std::ffi::OsString> {
        if self.path.is_empty() {
            return None;
        }
        let rest: Vec<PathBuf> = base
            .map(|b| std::env::split_paths(b).filter(|p| !self.path.contains(p)).collect())
            .unwrap_or_default();
        std::env::join_paths(self.path.iter().cloned().chain(rest)).ok()
    }
}

/// The terminal being started.
#[derive(Clone, Copy, Debug)]
pub struct TerminalContext<'a> {
    pub terminal_id: &'a str,
    pub cwd: &'a Path,
    /// What the terminal's readable name (`{terminalName}`) is made from: the agent session it
    /// is started for when there is one (so a resumed agent keeps its name in any terminal),
    /// else the terminal id. See [`agent_name`].
    pub session_id: Option<&'a str>,
}

/// The readable name of an agent or terminal: from its agent session when there is one, else
/// from the terminal. A resumed session gets the same name in a new terminal.
pub fn agent_name(terminal_id: &str, session_id: Option<&str>) -> String {
    match session_id.filter(|s| !s.is_empty()) {
        Some(s) => terminal_name(&format!("session:{s}")),
        None => terminal_name(terminal_id),
    }
}

/// Collect the environment for `terminal` from `registry`'s active plugins. `global_modules` are
/// the context modules on for all projects (`context::global::global_modules`).
pub fn collect(registry: &PluginRegistry, global_modules: &[String], terminal: TerminalContext<'_>) -> TerminalEnv {
    let needed = Permission::parse("terminal:env").expect("valid permission");
    let candidates: Vec<_> = registry
        .active()
        .filter_map(|p| {
            let spec = p.manifest.as_ref()?.contributes.terminal_environment.as_ref()?;
            p.granted.iter().any(|g| g.satisfies(&needed)).then_some((p, spec))
        })
        .collect();
    if candidates.is_empty() {
        return TerminalEnv::default();
    }
    let project = find_project_root(terminal.cwd);
    let project_modules = project.as_ref().map(|r| enabled_modules(&r.config_path())).unwrap_or_default();
    let name = agent_name(terminal.terminal_id, terminal.session_id);
    let mut out = TerminalEnv::default();
    for (plugin, spec) in candidates {
        let module = plugin_module_id(&plugin.id, &spec.requires);
        if !project_modules.contains(&module) && !global_modules.contains(&module) {
            continue;
        }
        apply(&mut out, spec, &plugin.root, project.as_ref().map(|r| r.path.as_path()), terminal.terminal_id, &name);
    }
    out
}

/// Add one plugin's `spec` (installed at `root`) to `out`.
pub fn apply(out: &mut TerminalEnv, spec: &TerminalEnvironmentSpec, root: &Path, project: Option<&Path>, terminal_id: &str, name: &str) {
    for dir in &spec.path {
        let full = root.join(dir);
        if full.is_dir() && !out.path.contains(&full) {
            out.path.push(full);
        }
    }
    for (key, template) in &spec.env {
        if out.env.contains_key(key) {
            continue;
        }
        if let Some(value) = expand(template, root, project, terminal_id, name) {
            out.env.insert(key.clone(), value);
        }
    }
}

/// `template` with its placeholders filled in; `None` when it needs `{projectDir}` and the
/// terminal is in no project.
fn expand(template: &str, root: &Path, project: Option<&Path>, terminal_id: &str, name: &str) -> Option<String> {
    let mut value = template.to_string();
    for var in template_vars(template) {
        let filled = match var {
            "pluginDir" => root.display().to_string(),
            "projectDir" => project?.display().to_string(),
            "terminalId" => terminal_id.to_string(),
            "terminalName" => name.to_string(),
            _ => continue,
        };
        value = value.replace(&format!("{{{var}}}"), &filled);
    }
    Some(value)
}

/// The context modules on in the project whose config file is `config` (empty when unreadable).
pub(crate) fn enabled_modules(config: &Path) -> BTreeSet<String> {
    std::fs::read_to_string(config)
        .ok()
        .and_then(|text| serde_json::from_str::<ProjectConfig>(&text).ok())
        .map(|cfg| cfg.agent_context.modules.into_iter().collect())
        .unwrap_or_default()
}

const ADJECTIVES: &[&str] = &[
    "amber", "bold", "brave", "bright", "brisk", "calm", "clever", "cosmic", "crisp", "dapper", "daring", "deft", "eager",
    "fancy", "fierce", "fleet", "gentle", "gilded", "glad", "golden", "grand", "happy", "hardy", "hidden", "humble",
    "icy", "jolly", "keen", "kind", "lively", "lucky", "lunar", "merry", "mighty", "misty", "nimble", "noble", "plucky",
    "polar", "proud", "quick", "quiet", "rapid", "rustic", "sage", "sharp", "shiny", "silent", "silver", "sleek", "sly",
    "smooth", "snowy", "solar", "spry", "steady", "stellar", "stormy", "sunny", "swift", "tidy", "vivid", "wise", "witty",
];

const NOUNS: &[&str] = &[
    "badger", "beaver", "bison", "condor", "cougar", "coyote", "crane", "dingo", "dolphin", "eagle", "falcon", "ferret",
    "finch", "fox", "gecko", "heron", "ibis", "jackal", "jaguar", "kestrel", "koala", "lemur", "lion", "llama", "lynx",
    "magpie", "marten", "mink", "moose", "newt", "ocelot", "orca", "osprey", "otter", "owl", "panda", "panther",
    "pelican", "puffin", "quail", "rabbit", "raven", "robin", "salmon", "seal", "shrike", "sparrow", "stoat", "swan",
    "tapir", "tern", "tiger", "toucan", "trout", "turtle", "viper", "vole", "walrus", "weasel", "whale", "wolf",
    "wombat", "wren", "yak",
];

/// A stable, readable name for a terminal: the same id always gives the same `adjective-noun`
/// (e.g. `swift-falcon`), so an agent keeps its name when it is relaunched in its terminal or
/// QuadFlow restarts. 64 × 64 names; a mixed FNV-1a hash of the id picks one.
pub fn terminal_name(terminal_id: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in terminal_id.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    // FNV's low bits barely move between ids that differ in their last characters; mix them
    // (splitmix64's finalizer) before picking.
    hash ^= hash >> 30;
    hash = hash.wrapping_mul(0xbf58_476d_1ce4_e5b9);
    hash ^= hash >> 27;
    hash = hash.wrapping_mul(0x94d0_49bb_1331_11eb);
    hash ^= hash >> 31;
    let adjective = ADJECTIVES[(hash % ADJECTIVES.len() as u64) as usize];
    let noun = NOUNS[((hash >> 32) % NOUNS.len() as u64) as usize];
    format!("{adjective}-{noun}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(requires: &str, path: &[&str], env: &[(&str, &str)]) -> TerminalEnvironmentSpec {
        TerminalEnvironmentSpec {
            requires: requires.into(),
            path: path.iter().map(|s| s.to_string()).collect(),
            env: env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
            programs: Vec::new(),
        }
    }

    #[test]
    fn names_are_stable_readable_and_spread() {
        assert_eq!(terminal_name("term:abc"), terminal_name("term:abc"));
        let name = terminal_name("term:5f0c2a9e-1b7d-4c55-9a1e-0d3f6b2c8e11");
        let (adj, noun) = name.split_once('-').unwrap();
        assert!(ADJECTIVES.contains(&adj) && NOUNS.contains(&noun), "{name}");
        let names: BTreeSet<String> = (0..200).map(|i| terminal_name(&format!("term:{i}"))).collect();
        assert!(names.len() > 190, "{} distinct of 200", names.len());
        assert_eq!(ADJECTIVES.len(), 64);
        assert_eq!(NOUNS.len(), 64);
    }

    #[test]
    fn a_resumed_session_keeps_its_name_in_any_terminal() {
        assert_eq!(agent_name("term:a", Some("s1")), agent_name("term:b", Some("s1")));
        assert_ne!(agent_name("term:a", Some("s1")), agent_name("term:a", Some("s2")));
        assert_eq!(agent_name("term:a", None), terminal_name("term:a"));
        assert_eq!(agent_name("term:a", Some("")), terminal_name("term:a"));
    }

    #[test]
    fn apply_fills_templates_and_skips_missing_folders() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("bin")).unwrap();
        let mut out = TerminalEnv::default();
        let s = spec("chat", &["bin", "missing"], &[("RITE_AGENT", "{terminalName}"), ("X_DIR", "{pluginDir}/x")]);
        apply(&mut out, &s, dir.path(), None, "term:1", &terminal_name("term:1"));
        assert_eq!(out.path, vec![dir.path().join("bin")]);
        assert_eq!(out.env["RITE_AGENT"], terminal_name("term:1"));
        assert_eq!(out.env["X_DIR"], format!("{}/x", dir.path().display()));
    }

    #[test]
    fn a_project_template_outside_a_project_is_left_out() {
        let dir = tempfile::tempdir().unwrap();
        let mut out = TerminalEnv::default();
        apply(&mut out, &spec("chat", &[], &[("P", "{projectDir}")]), dir.path(), None, "t", "n");
        assert!(out.env.is_empty());
        apply(&mut out, &spec("chat", &[], &[("P", "{projectDir}")]), dir.path(), Some(Path::new("/p")), "t", "n");
        assert_eq!(out.env["P"], Path::new("/p").display().to_string());
    }

    #[test]
    fn the_first_plugin_to_set_a_variable_keeps_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut out = TerminalEnv::default();
        apply(&mut out, &spec("a", &[], &[("V", "first")]), dir.path(), None, "t", "n");
        apply(&mut out, &spec("b", &[], &[("V", "second")]), dir.path(), None, "t", "n");
        assert_eq!(out.env["V"], "first");
    }

    #[test]
    fn path_goes_in_front_without_duplicates() {
        let a = PathBuf::from(if cfg!(windows) { r"C:\plug\bin" } else { "/plug/bin" });
        let b = PathBuf::from(if cfg!(windows) { r"C:\usr\bin" } else { "/usr/bin" });
        let env = TerminalEnv { path: vec![a.clone()], env: BTreeMap::new() };
        let base = std::env::join_paths([b.clone(), a.clone()]).unwrap();
        let joined = env.prepend_path(Some(&base)).unwrap();
        assert_eq!(std::env::split_paths(&joined).collect::<Vec<_>>(), vec![a, b]);
        assert_eq!(TerminalEnv::default().prepend_path(Some(&base)), None);
    }
}
