//! `quadflow context …` / `quadflow docs …` contract (agent-providers.md §7.2).

mod common;

use common::TempProject;
use quadflow_core::cli::{run, CliEnv, Io};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;

fn cli(cwd: &Path, args: &[&str]) -> (i32, String, String) {
    let mut out = Vec::new();
    let mut err = Vec::new();
    let mut vars = BTreeMap::new();
    vars.insert("QUADFLOW_PROFILE".to_string(), "dev".to_string());
    // `docs` / `context` read the plugin registry: keep it off the real data dir.
    let data = cwd.join(".qf-test-data");
    vars.insert("QUADFLOW_DATA_DIR".to_string(), data.display().to_string());
    vars.insert("QUADFLOW_RESOURCE_DIR".to_string(), data.join("res").display().to_string());
    let env = CliEnv { cwd: cwd.to_path_buf(), vars };
    let code = {
        let mut io = Io { stdout: Box::new(&mut out), stderr: Box::new(&mut err) };
        let argv = std::iter::once("quadflow").chain(args.iter().copied()).map(Into::into).collect();
        run(argv, &mut io, &env)
    };
    (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
}

/// Every domain doc moved into its plugin (MIG-*): give the test a bundled
/// plugin `docsy` with one agent context doc in the resource dir `cli()` uses.
fn docs_plugin(cwd: &Path) {
    let dir = cwd.join(".qf-test-data").join("res").join("plugins").join("docsy");
    std::fs::create_dir_all(dir.join("docs")).unwrap();
    let manifest = serde_json::json!({
        "id": "docsy", "name": "Docsy", "version": "1.0.0", "apiVersion": "^1.0.0",
        "platforms": ["windows", "macos", "linux"],
        "contributes": {"agentContextDocs": [{"id": "docsy", "title": "Docsy", "file": "docs/agent.md"}]}
    });
    std::fs::write(dir.join("quadflow-plugin.json"), manifest.to_string()).unwrap();
    std::fs::write(dir.join("docs/agent.md"), "# Docsy\n\nRun `quadflow docsy`.\n").unwrap();
}

fn json(s: &str) -> Value {
    serde_json::from_str(s).unwrap_or_else(|e| panic!("not one JSON document ({e}): {s}"))
}

#[test]
fn context_files_modules_and_sync() {
    let p = TempProject::new();
    let root = p.store.root().path.clone();
    docs_plugin(&root);
    std::fs::write(root.join("AGENTS.md"), "# Agents\n\nMine.\n").unwrap();

    let (code, out, _) = cli(&root, &["context", "list", "--json"]);
    assert_eq!(code, 0);
    let v = json(&out);
    assert_eq!(v["data"]["modules"][0]["id"], "docsy", "no base module: only the docs that exist");
    assert_eq!(v["data"]["modules"][0]["enabled"], false);
    assert!(v["data"]["files"].as_array().unwrap().is_empty());

    let (code, out, _) = cli(&root, &["context", "files", "add", "AGENTS.md", "--json"]);
    assert_eq!(code, 0, "{out}");
    assert_eq!(json(&out)["data"]["files"][0]["file"], "AGENTS.md");
    let (code, _, _) = cli(&root, &["context", "files", "add", "../evil.md", "--json"]);
    assert_eq!(code, 2);

    let (code, _, _) = cli(&root, &["context", "enable", "docsy", "--json"]);
    assert_eq!(code, 0);
    let agents = std::fs::read_to_string(root.join("AGENTS.md")).unwrap();
    assert!(agents.starts_with("# Agents\n\nMine.\n"));
    assert!(agents.contains("# Docsy"));

    let (code, out, _) = cli(&root, &["context", "enable", "nope", "--json"]);
    assert_eq!(code, 3);
    assert_eq!(json(&out)["error"]["code"], "not_found");

    let (code, _, _) = cli(&root, &["context", "reset"]);
    assert_eq!(code, 0);
    assert!(!std::fs::read_to_string(root.join("AGENTS.md")).unwrap().contains("# Docsy"));

    // Dangling marker: sync fails (corrupt), --repair fixes it.
    let broken = format!("top\n{}\nhalf", quadflow_core::context::writer::MARKER_START);
    std::fs::write(root.join("AGENTS.md"), broken).unwrap();
    let (code, out, _) = cli(&root, &["context", "sync", "--json"]);
    assert_ne!(code, 0);
    assert_eq!(json(&out)["error"]["code"], "corrupt");
    let (code, _, _) = cli(&root, &["context", "sync", "--repair"]);
    assert_eq!(code, 0);

    let (code, _, _) = cli(&root, &["context", "files", "remove", "AGENTS.md"]);
    assert_eq!(code, 0);
}

/// A bundled agent-provider plugin `gamma` whose user-wide file is `{home}/.gamma/GAMMA.md`.
fn provider_plugin(cwd: &Path) {
    let dir = cwd.join(".qf-test-data").join("res").join("plugins").join("gamma");
    std::fs::create_dir_all(&dir).unwrap();
    let manifest = serde_json::json!({
        "id": "gamma", "name": "Gamma", "version": "1.0.0", "apiVersion": "^1.0.0",
        "platforms": ["windows", "macos", "linux"],
        "contributes": {"agentProvider": {
            "id": "gamma", "displayName": "Gamma Agent",
            "detect": { "command": "gamma-agent-not-installed", "versionArgs": ["--version"] },
            "launch": { "args": [] },
            "models": {},
            "sessions": { "strategy": "none" },
            "contextFile": "GAMMA.md",
            "contextFiles": { "user": "{home}/.gamma/GAMMA.md" }
        }}
    });
    std::fs::write(dir.join("quadflow-plugin.json"), manifest.to_string()).unwrap();
}

#[test]
fn global_modules_go_to_user_files_once() {
    let p = TempProject::new();
    let root = p.store.root().path.clone();
    docs_plugin(&root);
    provider_plugin(&root);
    // Fake home (QUADFLOW_HOME_DIR): never the real ~/.
    let home = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(home.path().join(".gamma")).unwrap();
    let user_file = home.path().join(".gamma").join("GAMMA.md");
    std::fs::write(&user_file, "# Mine\n").unwrap();
    let h = home.path().display().to_string();
    let run = |args: &[&str]| cli_home(&root, &h, args);

    let (code, out, err) = run(&["context", "files", "add", "AGENTS.md"]);
    assert_eq!(code, 0, "{out}{err}");
    let (code, out, err) = run(&["context", "enable", "docsy", "--global", "--json"]);
    assert_eq!(code, 0, "{out}{err}");
    let v = json(&out);
    assert_eq!(v["data"]["modules"][0], "docsy");
    assert_eq!(v["data"]["files"][0]["providerId"], "gamma");
    let user = std::fs::read_to_string(&user_file).unwrap();
    assert!(user.starts_with("# Mine\n") && user.contains("# Docsy") && user.contains("quadflow:global-context:start"));

    // Also on in the project: rendered once (user file); the project file gets nothing.
    let (code, _, _) = run(&["context", "enable", "docsy"]);
    assert_eq!(code, 0);
    assert!(!root.join("AGENTS.md").exists(), "no project file just for a module that is on everywhere");

    let (code, out, _) = run(&["context", "list", "--json"]);
    assert_eq!(code, 0);
    let v = json(&out);
    let docsy = v["data"]["modules"].as_array().unwrap().iter().find(|m| m["id"] == "docsy").unwrap().clone();
    assert_eq!((docsy["scope"].as_str(), docsy["global"].as_bool(), docsy["project"].as_bool()), (Some("both"), Some(true), Some(true)));
    assert!(v["data"]["globalFiles"][0]["path"].as_str().unwrap().ends_with("GAMMA.md"));

    // --global works outside a project.
    let outside = tempfile::tempdir().unwrap();
    let (code, out, _) = cli_home(outside.path(), &h, &["context", "list", "--global", "--json"]);
    assert_eq!(code, 0, "{out}");
    let (code, _, _) = cli_home(outside.path(), &h, &["context", "list"]);
    assert_eq!(code, 5, "without --global, list needs a project");

    let (code, out, _) = run(&["context", "sync", "--global", "--json"]);
    assert_eq!(code, 0);
    assert_eq!(json(&out)["data"]["files"][0]["changed"], false);

    let (code, _, _) = run(&["context", "disable", "docsy", "--global"]);
    assert_eq!(code, 0);
    assert_eq!(std::fs::read_to_string(&user_file).unwrap(), "# Mine\n");
    assert!(std::fs::read_to_string(root.join("AGENTS.md")).unwrap().contains("# Docsy"), "project re-synced");

    let (code, out, _) = run(&["context", "enable", "quadflow", "--global", "--json"]);
    assert_eq!(code, 3, "no base module any more: {out}");
    let (code, _, _) = run(&["context", "reset", "--global"]);
    assert_eq!(code, 2, "--global is not a flag of reset");
}

fn cli_home(cwd: &Path, home: &str, args: &[&str]) -> (i32, String, String) {
    let mut out = Vec::new();
    let mut err = Vec::new();
    let mut vars = BTreeMap::new();
    vars.insert("QUADFLOW_PROFILE".to_string(), "dev".to_string());
    let data = cwd.join(".qf-test-data");
    vars.insert("QUADFLOW_DATA_DIR".to_string(), data.display().to_string());
    vars.insert("QUADFLOW_RESOURCE_DIR".to_string(), data.join("res").display().to_string());
    vars.insert("QUADFLOW_HOME_DIR".to_string(), home.to_string());
    let env = CliEnv { cwd: cwd.to_path_buf(), vars };
    let code = {
        let mut io = Io { stdout: Box::new(&mut out), stderr: Box::new(&mut err) };
        let argv = std::iter::once("quadflow").chain(args.iter().copied()).map(Into::into).collect();
        run(argv, &mut io, &env)
    };
    (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
}

#[test]
fn docs_list_and_module() {
    let p = TempProject::new();
    let root = p.store.root().path.clone();
    docs_plugin(&root);
    let (code, out, _) = cli(&root, &["docs", "--list", "--json"]);
    assert_eq!(code, 0);
    let ids: Vec<String> = json(&out)["data"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap().to_string()).collect();
    assert_eq!(ids, ["docsy"], "no base module");
    let (code, out, _) = cli(&root, &["docs", "docsy"]);
    assert_eq!(code, 0);
    assert!(out.contains("quadflow docsy"));
}

/// Bundled plugins: `skilly` (a doc + a skill) and the provider `delta`, which reads skills from
/// `.delta/skills` (`{home}/.delta/skills` user-wide) and takes a `quadflow` rule in
/// `.delta/settings.json`.
fn skill_plugins(cwd: &Path) {
    let res = cwd.join(".qf-test-data").join("res").join("plugins");
    let dir = res.join("skilly");
    std::fs::create_dir_all(dir.join("skills/skilly-go")).unwrap();
    let manifest = serde_json::json!({
        "id": "skilly", "name": "Skilly", "version": "1.0.0", "apiVersion": "^1.0.0",
        "platforms": ["windows", "macos", "linux"],
        "contributes": {
            "agentContextDocs": [{"id": "skilly", "title": "Skilly", "file": "docs/agent.md"}],
            "agentSkills": [{"id": "skilly-go", "file": "skills/skilly-go/SKILL.md"}]
        }
    });
    std::fs::write(dir.join("quadflow-plugin.json"), manifest.to_string()).unwrap();
    std::fs::create_dir_all(dir.join("docs")).unwrap();
    std::fs::write(dir.join("docs/agent.md"), "# Skilly\n").unwrap();
    std::fs::write(dir.join("skills/skilly-go/SKILL.md"), "---\nname: skilly-go\n---\nGo.\n").unwrap();
    let dir = res.join("delta");
    std::fs::create_dir_all(&dir).unwrap();
    let manifest = serde_json::json!({
        "id": "delta", "name": "Delta", "version": "1.0.0", "apiVersion": "^1.0.0",
        "platforms": ["windows", "macos", "linux"],
        "contributes": {"agentProvider": {
            "id": "delta", "displayName": "Delta Agent",
            "detect": { "command": "delta-agent-not-installed", "versionArgs": ["--version"] },
            "launch": { "args": [] },
            "models": {},
            "sessions": { "strategy": "none" },
            "contextFile": "DELTA.md",
            "contextFiles": { "user": "{home}/.delta/DELTA.md" },
            "skills": { "project": ".delta/skills", "user": "{home}/.delta/skills" },
            "cliPermission": { "jsonFile": ".delta/settings.json", "path": ["allow"], "rule": "quadflow *" }
        }}
    });
    std::fs::write(dir.join("quadflow-plugin.json"), manifest.to_string()).unwrap();
}

#[test]
fn skills_follow_the_module_switch() {
    let p = TempProject::new();
    let root = p.store.root().path.clone();
    skill_plugins(&root);
    let home = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(home.path().join(".delta")).unwrap();
    let h = home.path().display().to_string();
    let run = |args: &[&str]| cli_home(&root, &h, args);
    let skill = root.join(".delta/skills/skilly-go/SKILL.md");

    // The provider takes part once its context file is managed.
    let (code, out, err) = run(&["context", "enable", "skilly"]);
    assert_eq!(code, 0, "{out}{err}");
    assert!(!skill.exists(), "DELTA.md is not a managed context file yet");
    let (code, out, _) = run(&["context", "files", "add", "DELTA.md", "--json"]);
    assert_eq!(code, 0);
    let v = json(&out);
    assert_eq!(v["data"]["skills"][0]["written"][0], "skilly-go", "{v}");
    assert_eq!(v["data"]["permissions"][0]["added"], true);
    assert!(skill.is_file());
    assert_eq!(std::fs::read_to_string(root.join(".delta/settings.json")).unwrap().trim(), "{\n  \"allow\": [\n    \"quadflow *\"\n  ]\n}");
    let (_, out, _) = run(&["context", "list", "--json"]);
    assert_eq!(json(&out)["data"]["modules"][0]["skills"], 1);

    let (code, out, _) = run(&["context", "disable", "skilly"]);
    assert_eq!(code, 0, "{out}");
    assert!(out.contains("removed") && !root.join(".delta").exists(), "{out}");

    // On for all projects: the skill goes to the user-wide skills dir instead.
    let (code, out, err) = run(&["context", "enable", "skilly", "--global", "--json"]);
    assert_eq!(code, 0, "{out}{err}");
    assert!(home.path().join(".delta/skills/skilly-go/SKILL.md").is_file());
    assert!(!skill.exists());
    assert!(root.join(".delta/settings.json").is_file(), "a module is on (for all projects): the rule is added");
    let (code, _, _) = run(&["context", "disable", "skilly", "--global"]);
    assert_eq!(code, 0);
    assert!(!home.path().join(".delta/skills").exists() && home.path().join(".delta").is_dir());
    assert!(!root.join(".delta").exists());
}
