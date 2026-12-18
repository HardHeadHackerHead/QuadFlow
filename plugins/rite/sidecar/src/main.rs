//! Sidecar of the Rite plugin (docs/plugins/sidecars.md).
//!
//! The tile cannot start programs itself, so this process runs `rite` for it: the copy bundled in
//! the plugin (`bin/rite/rite[.exe]`, built by `scripts/build-rite.mjs`), else the one on PATH.
//! Everything goes through rite's own command line with `--format json`; nothing here reads
//! rite's files.
//!
//! Requests:
//! - `info` → `{ rite, bundled, version, osUser }`
//! - `run { args, agent?, cwd? }` → rite's JSON output (an error carries rite's own message)
//! - `watch { agent, restart? }` → starts (or restarts, for another agent or on `restart`)
//!   `rite watch --all --format json`;
//!   every record it prints goes to the tile as the `ui/message` notification, and its end as
//!   `ui/watchEnded`.
//! - `phase { agents: [name…] }` → `{ <name>: { phase: "busy"|"idle"|"unknown", at } }`: where
//!   each agent is in its turn, as its rite hooks last recorded it (`hook.rs`).
//!
//! stdout is the protocol channel: log with `eprintln!` or `host.log`.
//!
//! `rite-sidecar channel` is not the sidecar either: it is a Claude Code channel server (`channel.rs`).
//!
//! `rite-sidecar hook <event>` is not the sidecar: it is the agent hook QuadFlow runs from the
//! settings of agents it starts where rite is on (`hook.rs`).

use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

mod channel;
mod hook;

use quadflow_sidecar::{Host, RpcError, Server, Value};
use serde_json::json;

const EXE: &str = if cfg!(windows) { "rite.exe" } else { "rite" };

/// The `rite` to run: bundled first, then PATH. `(path, bundled)`.
fn rite_binary() -> Option<(PathBuf, bool)> {
    if let Some(dir) = std::env::var_os("QUADFLOW_PLUGIN_DIR") {
        let bundled = PathBuf::from(dir).join("bin").join("rite").join(EXE);
        if bundled.is_file() {
            return Some((bundled, true));
        }
    }
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths).map(|d| d.join(EXE)).find(|p| p.is_file()).map(|p| (p, false))
}

/// A `rite` command with no console window of its own (the sidecar has none on Windows).
fn rite_command(rite: &PathBuf) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(rite);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn not_installed() -> RpcError {
    RpcError::with_kind(
        "not_found",
        "rite is not installed: this build of the plugin has no bundled rite and none is on PATH (cargo install rite-chat)",
    )
}

/// The name of the person at this computer, as rite spells agent names (lowercase, `-`).
fn os_user() -> String {
    let raw = std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default();
    let mut name: String = raw
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .to_string();
    name.truncate(32);
    if name.is_empty() {
        "me".to_string()
    } else {
        name
    }
}

fn string_list(v: Option<&Value>) -> Result<Vec<String>, RpcError> {
    let Some(Value::Array(items)) = v else {
        return Err(RpcError::invalid_params("args must be an array of strings"));
    };
    items
        .iter()
        .map(|x| x.as_str().map(str::to_string).ok_or_else(|| RpcError::invalid_params("args must be an array of strings")))
        .collect()
}

/// Run `rite [--agent <agent>] --format json <args…>` and return its JSON.
fn run(params: &Value) -> Result<Value, RpcError> {
    let (rite, _) = rite_binary().ok_or_else(not_installed)?;
    let args = string_list(params.get("args"))?;
    let mut cmd = rite_command(&rite);
    if let Some(agent) = params.get("agent").and_then(Value::as_str).filter(|a| !a.is_empty()) {
        cmd.args(["--agent", agent]);
    }
    cmd.args(["--format", "json"]).args(&args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(cwd) = params.get("cwd").and_then(Value::as_str).filter(|c| std::path::Path::new(c).is_dir()) {
        cmd.current_dir(cwd);
    }
    let out = cmd.output().map_err(|e| RpcError::new(format!("could not run {}: {e}", rite.display())))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let parsed: Option<Value> = serde_json::from_str(stdout.trim()).ok();
    if out.status.success() {
        return Ok(parsed.unwrap_or_else(|| json!({ "text": stdout.trim() })));
    }
    // rite's error envelope under --format json: {"error": {"kind", "message", ...}}.
    let message = parsed
        .as_ref()
        .and_then(|v| v.pointer("/error/message"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| String::from_utf8_lossy(&out.stderr).trim().trim_start_matches("Error: ").to_string());
    let kind = parsed.as_ref().and_then(|v| v.pointer("/error/kind")).and_then(Value::as_str).unwrap_or("rite").to_string();
    Err(RpcError::with_kind(&kind, if message.is_empty() { format!("rite {} failed", args.join(" ")) } else { message }))
}

/// The running `rite watch` and the agent it watches as.
#[derive(Default)]
struct Watch {
    child: Option<Child>,
    agent: String,
}

impl Watch {
    fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn watch(host: &Host, state: &Arc<Mutex<Watch>>, params: &Value) -> Result<Value, RpcError> {
    let agent = params.get("agent").and_then(Value::as_str).filter(|a| !a.is_empty()).unwrap_or("quadflow").to_string();
    let mut w = state.lock().unwrap_or_else(|e| e.into_inner());
    let same_agent = w.agent == agent;
    let restart = params.get("restart").and_then(Value::as_bool).unwrap_or(false);
    if let Some(child) = w.child.as_mut() {
        if same_agent && !restart && matches!(child.try_wait(), Ok(None)) {
            return Ok(json!({ "watching": true, "agent": agent, "started": false }));
        }
    }
    w.stop();
    let (rite, _) = rite_binary().ok_or_else(not_installed)?;
    let mut child = rite_command(&rite)
        .args(["--agent", &agent, "watch", "--all", "--format", "json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| RpcError::new(format!("could not start rite watch: {e}")))?;
    let stdout = child.stdout.take().expect("piped stdout");
    let mut stderr = child.stderr.take().expect("piped stderr");
    let pid = child.id();
    w.child = Some(child);
    w.agent = agent.clone();
    drop(w);

    let to_ui = host.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            match serde_json::from_str::<Value>(line.trim()) {
                Ok(record) => to_ui.ui("message", record),
                Err(_) if line.trim().is_empty() => {}
                Err(_) => eprintln!("rite watch: {line}"),
            }
        }
        let mut err = String::new();
        let _ = stderr.read_to_string(&mut err);
        to_ui.ui("watchEnded", json!({ "pid": pid, "stderr": err.trim() }));
    });
    host.log("info", format!("watching rite as {agent} (pid {pid})"));
    Ok(json!({ "watching": true, "agent": agent, "started": true }))
}

/// The phase of each named agent (see `hook::State`).
fn phases(params: &Value) -> Result<Value, RpcError> {
    let agents = string_list(params.get("agents"))?;
    let mut out = serde_json::Map::new();
    for agent in agents.iter().filter(|a| hook::valid_name(a)).take(64) {
        let s = hook::State::load(agent);
        out.insert(agent.clone(), json!({ "phase": s.phase.as_str(), "at": s.phase_at }));
    }
    Ok(Value::Object(out))
}

fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("channel") {
        return channel::main();
    }
    if args.first().map(String::as_str) == Some("hook") {
        hook::main(args.get(1).map(String::as_str).unwrap_or_default());
        return Ok(());
    }
    eprintln!("rite-sidecar {} starting (pid {})", env!("CARGO_PKG_VERSION"), std::process::id());
    let watch_state = Arc::new(Mutex::new(Watch::default()));
    let for_watch = Arc::clone(&watch_state);
    let for_shutdown = Arc::clone(&watch_state);
    let result = Server::new()
        .on_request("info", |_host, _p| {
            let found = rite_binary();
            let version = found.as_ref().and_then(|(path, _)| {
                let out = rite_command(path).arg("--version").stdin(Stdio::null()).output().ok()?;
                out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().trim_start_matches("rite ").to_string())
            });
            Ok(json!({
                "rite": found.as_ref().map(|(p, _)| p.display().to_string()),
                "bundled": found.as_ref().is_some_and(|(_, b)| *b),
                "version": version,
                "osUser": os_user(),
            }))
        })
        .on_request("run", |_host, p| run(&p))
        .on_request("watch", move |host, p| watch(host, &for_watch, &p))
        .on_request("phase", |_host, p| phases(&p))
        .on_shutdown(move |_host, _p| {
            for_shutdown.lock().unwrap_or_else(|e| e.into_inner()).stop();
            Ok(Value::Null)
        })
        .run();
    watch_state.lock().unwrap_or_else(|e| e.into_inner()).stop();
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_must_be_strings() {
        assert!(string_list(Some(&json!(["send", "general", "hi"]))).is_ok());
        assert!(string_list(Some(&json!(["send", 1]))).is_err());
        assert!(string_list(None).is_err());
    }

    #[test]
    fn phases_skip_bad_names() {
        let v = phases(&json!({ "agents": ["nobody-here-123", "../x"] })).unwrap();
        assert_eq!(v["nobody-here-123"]["phase"], "unknown");
        assert!(v.get("../x").is_none());
    }

    #[test]
    fn the_os_user_is_a_rite_name() {
        let name = os_user();
        assert!(!name.is_empty() && name.len() <= 32);
        assert!(name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'), "{name}");
    }
}
