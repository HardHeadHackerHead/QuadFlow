//! `contributes.agentLaunch` (API 1.13): settings plugins add to the agents QuadFlow starts. A
//! plugin's settings for a provider apply only when its `requires` context module is on for the
//! agent's project (found by walking up from the agent's folder) or on for all projects, only
//! while the plugin is active and holds `agents:settings`, and only for providers whose spec
//! says how their CLI takes a settings file (`launch.settingsFile`).
//!
//! Nothing is written into the project: the merged settings go into one file per agent launch
//! that only that agent reads. Programs the settings run (`{program:…}`) are copied to a stable
//! folder per plugin first, so an agent started before a plugin update or removal still finds a
//! program at the path it was given.

use super::manifest::{template_vars, AgentLaunchSpec};
use super::permissions::Permission;
use super::registry::PluginRegistry;
use super::terminal_env::enabled_modules;
use crate::context::registry::plugin_module_id;
use crate::paths::find_project_root;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

/// The agent being launched.
#[derive(Clone, Copy, Debug)]
pub struct AgentLaunchContext<'a> {
    pub provider_id: &'a str,
    pub cwd: &'a Path,
    pub terminal_id: &'a str,
    pub session_id: Option<&'a str>,
    /// Its readable name (`terminal_env::agent_name`).
    pub agent_name: &'a str,
}

/// What an agent launch gets from plugins.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AgentLaunchSettings {
    /// The merged settings object (empty when no plugin contributes).
    pub settings: Map<String, Value>,
    /// Plugins whose settings are in it, in registry order.
    pub plugins: Vec<String>,
}

impl AgentLaunchSettings {
    pub fn is_empty(&self) -> bool {
        self.plugins.is_empty()
    }
}

/// Collect the settings for `agent` from `registry`'s active plugins. `global_modules` are the
/// context modules on for all projects; `programs_dir` is where programs are staged (one folder
/// per plugin); `setting` reads one of a plugin's settings.
pub fn collect(
    registry: &PluginRegistry,
    global_modules: &[String],
    programs_dir: &Path,
    setting: &dyn Fn(&str, &str) -> Option<Value>,
    agent: AgentLaunchContext<'_>,
) -> AgentLaunchSettings {
    let needed = Permission::parse("agents:settings").expect("valid permission");
    let candidates: Vec<_> = registry
        .active()
        .filter_map(|p| {
            let spec = p.manifest.as_ref()?.contributes.agent_launch.as_ref()?;
            spec.providers.contains_key(agent.provider_id).then_some(())?;
            p.granted.iter().any(|g| g.satisfies(&needed)).then_some((p, spec))
        })
        .collect();
    let mut out = AgentLaunchSettings::default();
    if candidates.is_empty() {
        return out;
    }
    let project = find_project_root(agent.cwd);
    let project_modules = project.as_ref().map(|r| enabled_modules(&r.config_path())).unwrap_or_default();
    for (plugin, spec) in candidates {
        let module = plugin_module_id(&plugin.id, &spec.requires);
        if !project_modules.contains(&module) && !global_modules.contains(&module) {
            continue;
        }
        let vars = Vars {
            plugin_id: &plugin.id,
            root: &plugin.root,
            spec,
            programs_dir,
            setting,
            project: project.as_ref().map(|r| r.path.as_path()),
            agent,
        };
        let Some(Value::Object(settings)) = spec.providers.get(agent.provider_id).map(|p| vars.expand(&p.settings)) else {
            continue;
        };
        merge(&mut out.settings, settings);
        out.plugins.push(plugin.id.clone());
    }
    out
}

struct Vars<'a> {
    plugin_id: &'a str,
    root: &'a Path,
    spec: &'a AgentLaunchSpec,
    programs_dir: &'a Path,
    setting: &'a dyn Fn(&str, &str) -> Option<Value>,
    project: Option<&'a Path>,
    agent: AgentLaunchContext<'a>,
}

impl Vars<'_> {
    fn expand(&self, v: &Value) -> Value {
        match v {
            Value::String(s) => Value::String(self.expand_str(s)),
            Value::Array(a) => Value::Array(a.iter().map(|x| self.expand(x)).collect()),
            Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), self.expand(x))).collect()),
            other => other.clone(),
        }
    }

    fn expand_str(&self, template: &str) -> String {
        let mut value = template.to_string();
        for var in template_vars(template) {
            let filled = match var {
                "projectDir" => self.project.map(slashes).unwrap_or_default(),
                "terminalId" => self.agent.terminal_id.to_string(),
                "sessionId" => self.agent.session_id.unwrap_or_default().to_string(),
                "agentName" => self.agent.agent_name.to_string(),
                _ => {
                    if let Some(rel) = var.strip_prefix("program:") {
                        if !self.spec.programs.iter().any(|p| p == rel) {
                            continue;
                        }
                        slashes(&stage_program(self.root, rel, &self.programs_dir.join(self.plugin_id)))
                    } else if let Some(key) = var.strip_prefix("setting:") {
                        match (self.setting)(self.plugin_id, key) {
                            Some(Value::String(s)) => s,
                            Some(Value::Null) | None => String::new(),
                            Some(other) => other.to_string(),
                        }
                    } else {
                        continue;
                    }
                }
            };
            value = value.replace(&format!("{{{var}}}"), &filled);
        }
        value
    }
}

/// A path with `/` separators: settings files are read by programs that may hand commands to a
/// POSIX shell even on Windows, where `\` would be an escape.
fn slashes(p: &Path) -> String {
    p.display().to_string().replace('\\', "/")
}

/// Copy the plugin program `rel` (with `.exe` on Windows when that exists) from `root` into
/// `dir` unless an identical copy is already there, and return the copy. When copying fails (the
/// old copy is running), an existing copy is used; with none, the plugin's own file.
pub fn stage_program(root: &Path, rel: &str, dir: &Path) -> PathBuf {
    let plain = root.join(rel);
    let exe = root.join(format!("{rel}.exe"));
    // On Windows the program is `<rel>.exe` when that exists in the plugin, or when only an
    // `.exe` copy is left in `dir` (the plugin was updated away or removed).
    let windows_exe = cfg!(windows) && !plain.is_file() && (exe.is_file() || exe.file_name().is_some_and(|n| dir.join(n).is_file()));
    let src = if windows_exe { exe } else { plain };
    let Some(name) = src.file_name() else { return src };
    let dst = dir.join(name);
    let same = match (std::fs::read(&src), std::fs::read(&dst)) {
        (Ok(a), Ok(b)) => a == b,
        (Err(_), Ok(_)) => true,
        _ => false,
    };
    if same {
        return dst;
    }
    let copied = std::fs::create_dir_all(dir).and_then(|_| {
        let tmp = dir.join(format!(".{}.tmp", name.to_string_lossy()));
        std::fs::copy(&src, &tmp)?;
        std::fs::rename(&tmp, &dst).inspect_err(|_| {
            let _ = std::fs::remove_file(&tmp);
        })
    });
    match copied {
        Ok(()) => dst,
        Err(_) if dst.is_file() => dst,
        Err(_) => src,
    }
}

/// Deep merge: objects merge key by key, arrays append, other values keep the first one set.
pub fn merge(into: &mut Map<String, Value>, from: Map<String, Value>) {
    for (k, v) in from {
        match (into.get_mut(&k), v) {
            (Some(Value::Object(a)), Value::Object(b)) => merge(a, b),
            (Some(Value::Array(a)), Value::Array(b)) => a.extend(b),
            (Some(_), _) => {}
            (None, v) => {
                into.insert(k, v);
            }
        }
    }
}

/// Write `settings` for one agent launch to `dir/<file stem>.json`, removing files in `dir` not
/// touched for `keep_days` (agents long gone). Returns the file.
pub fn write_settings_file(dir: &Path, stem: &str, settings: &Map<String, Value>, keep_days: u64) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    if let Ok(entries) = std::fs::read_dir(dir) {
        let cutoff = std::time::Duration::from_secs(keep_days * 86_400);
        for e in entries.flatten() {
            let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > cutoff);
            if old {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    let safe: String = stem.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '-' }).collect();
    let file = dir.join(format!("{safe}.json"));
    let text = serde_json::to_string_pretty(&Value::Object(settings.clone()))?;
    crate::store::atomic_write(&file, text.as_bytes()).map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn merge_appends_arrays_and_keeps_the_first_scalar() {
        let mut a = json!({"hooks": {"Stop": [1]}, "env": {"A": "1"}}).as_object().unwrap().clone();
        let b = json!({"hooks": {"Stop": [2], "SessionEnd": [3]}, "env": {"A": "2", "B": "2"}}).as_object().unwrap().clone();
        merge(&mut a, b);
        assert_eq!(Value::Object(a), json!({"hooks": {"Stop": [1, 2], "SessionEnd": [3]}, "env": {"A": "1", "B": "2"}}));
    }

    #[test]
    fn programs_are_staged_once_and_kept_when_the_plugin_goes() {
        let plugin = tempfile::tempdir().unwrap();
        let stable = tempfile::tempdir().unwrap();
        std::fs::create_dir(plugin.path().join("bin")).unwrap();
        let name = if cfg!(windows) { "tool.exe" } else { "tool" };
        std::fs::write(plugin.path().join("bin").join(name), b"v1").unwrap();
        let dst = stage_program(plugin.path(), "bin/tool", stable.path());
        assert_eq!(dst, stable.path().join(name));
        assert_eq!(std::fs::read(&dst).unwrap(), b"v1");
        std::fs::write(plugin.path().join("bin").join(name), b"v2").unwrap();
        assert_eq!(std::fs::read(stage_program(plugin.path(), "bin/tool", stable.path())).unwrap(), b"v2");
        std::fs::remove_dir_all(plugin.path().join("bin")).unwrap();
        assert_eq!(stage_program(plugin.path(), "bin/tool", stable.path()), dst);
        assert!(dst.is_file());
    }

    #[test]
    fn templates_are_filled() {
        let plugin = tempfile::tempdir().unwrap();
        let stable = tempfile::tempdir().unwrap();
        std::fs::write(plugin.path().join("hook"), b"x").unwrap();
        let spec: AgentLaunchSpec = serde_json::from_value(json!({
            "requires": "chat", "programs": ["hook"],
            "providers": {"p": {"settings": {}}}
        }))
        .unwrap();
        let setting = |plugin: &str, key: &str| (plugin == "rite" && key == "hold").then_some(json!(true));
        let v = Vars {
            plugin_id: "rite",
            root: plugin.path(),
            spec: &spec,
            programs_dir: stable.path(),
            setting: &setting,
            project: Some(Path::new("/w/app")),
            agent: AgentLaunchContext { provider_id: "p", cwd: Path::new("/w/app"), terminal_id: "term:1", session_id: Some("s"), agent_name: "swift-falcon" },
        };
        let out = v.expand(&json!({"env": {"N": "{agentName}", "H": "{setting:hold}", "M": "{setting:missing}", "S": "{sessionId}"}, "cmd": "\"{program:hook}\" run", "keep": "{other}"}));
        assert_eq!(out["env"], json!({"N": "swift-falcon", "H": "true", "M": "", "S": "s"}));
        assert_eq!(out["cmd"], format!("\"{}\" run", slashes(&stable.path().join("rite").join("hook"))));
        assert_eq!(out["keep"], "{other}");
    }

    #[test]
    fn settings_files_are_written_and_old_ones_pruned() {
        let dir = tempfile::tempdir().unwrap();
        let s = json!({"a": 1}).as_object().unwrap().clone();
        let f = write_settings_file(dir.path(), "term:1", &s, 30).unwrap();
        assert_eq!(f.file_name().unwrap(), "term-1.json");
        assert_eq!(serde_json::from_str::<Value>(&std::fs::read_to_string(&f).unwrap()).unwrap(), json!({"a": 1}));
    }
}
