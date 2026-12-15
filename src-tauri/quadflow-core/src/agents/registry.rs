//! Follow an agent PROCESS across sessions (agent-providers.md §8.4).
//!
//! Some agents can continue in another session without exiting (clear the
//! conversation, resume an older one), while the terminal stays bound to the
//! session it was launched with. A provider whose CLI keeps a per-process
//! registry — one small JSON file per running process naming the session it is
//! in now (`sessions.processRegistry`) — lets core follow it: find the entry
//! that holds a terminal's bound session, remember that process, and when its
//! entry names another session, re-link the terminal. Keyed on the process,
//! so several terminals of one provider in one folder never mix up.

use super::claims::SessionLink;
use super::detect::ProcessEnv;
use super::sessions::expand_dir;
use super::spec::{IdFormat, ProcessRegistrySpec};
use super::validate_session_id;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// One registry file.
#[derive(Clone, Debug, PartialEq)]
pub struct ProcessEntry {
    pub path: PathBuf,
    pub pid: u64,
    pub session_id: String,
    pub started_at: Option<String>,
}

fn dot_path<'a>(v: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').try_fold(v, |cur, seg| cur.get(seg))
}

fn scalar(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Parse one registry file; `None` when incomplete (being written) or invalid.
pub fn parse_entry(r: &ProcessRegistrySpec, path: &Path, text: &str, id_format: IdFormat) -> Option<ProcessEntry> {
    let v: Value = serde_json::from_str(text).ok()?;
    let pid = dot_path(&v, &r.pid_path)?.as_u64()?;
    let session_id = dot_path(&v, &r.session_id_path)?.as_str()?.to_string();
    validate_session_id(&session_id, id_format).ok()?;
    let started_at = r.started_at_path.as_deref().and_then(|p| dot_path(&v, p)).and_then(scalar);
    Some(ProcessEntry { path: path.to_path_buf(), pid, session_id, started_at })
}

/// Every readable entry of the registry (missing dir → empty).
pub fn read_registry(r: &ProcessRegistrySpec, id_format: IdFormat, env: &ProcessEnv) -> Vec<ProcessEntry> {
    let Ok(dir) = expand_dir(&r.dir, Path::new(""), env) else { return Vec::new() };
    let Ok(glob) = globset::Glob::new(&r.glob) else { return Vec::new() };
    let matcher = glob.compile_matcher();
    let Ok(rd) = std::fs::read_dir(&dir) else { return Vec::new() };
    rd.filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()) && matcher.is_match(e.file_name()))
        .filter_map(|e| {
            let text = std::fs::read_to_string(e.path()).ok()?;
            parse_entry(r, &e.path(), &text, id_format)
        })
        .collect()
}

#[derive(Clone, Debug)]
struct Tracked {
    path: PathBuf,
    pid: u64,
    started_at: Option<String>,
    session_id: String,
}

/// Per provider: which process each bound terminal runs.
#[derive(Default)]
pub struct SwitchTracker {
    tracked: HashMap<String, Tracked>,
}

impl SwitchTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// `bound`: `(terminal, session)` of every terminal of the provider with a
    /// session. Returns the terminals whose process moved to another session.
    pub fn tick(&mut self, provider_id: &str, bound: &[(String, String)], entries: &[ProcessEntry]) -> Vec<SessionLink> {
        self.tracked.retain(|t, _| bound.iter().any(|(b, _)| b == t));
        let mut links = Vec::new();
        for (terminal, session) in bound {
            if let Some(tr) = self.tracked.get(terminal) {
                if tr.session_id != *session {
                    // Re-bound elsewhere (relaunch, manual link): find its process again.
                    self.tracked.remove(terminal);
                } else {
                    match entries.iter().find(|e| e.path == tr.path) {
                        Some(e) if e.pid == tr.pid && (tr.started_at.is_none() || e.started_at == tr.started_at) => {
                            if e.session_id != tr.session_id {
                                links.push(SessionLink { terminal_id: terminal.clone(), provider_id: provider_id.into(), session_id: e.session_id.clone() });
                            }
                            continue;
                        }
                        // Process ended or its pid was reused.
                        _ => {
                            self.tracked.remove(terminal);
                        }
                    }
                }
            }
            // Not tracked: the process whose entry holds our session (only if exactly one does).
            let mut holders = entries.iter().filter(|e| e.session_id == *session);
            if let (Some(e), None) = (holders.next(), holders.next()) {
                self.tracked.insert(
                    terminal.clone(),
                    Tracked { path: e.path.clone(), pid: e.pid, started_at: e.started_at.clone(), session_id: session.clone() },
                );
            }
        }
        links
    }

    /// The caller applied (claimed) a link: track the new session from now on.
    pub fn applied(&mut self, link: &SessionLink) {
        if let Some(t) = self.tracked.get_mut(&link.terminal_id) {
            t.session_id = link.session_id.clone();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const B: &str = "1f8fad5b-d9cb-469f-a165-70867728950e";
    const C: &str = "2f8fad5b-d9cb-469f-a165-70867728950e";

    fn spec() -> ProcessRegistrySpec {
        ProcessRegistrySpec {
            dir: "{home}/.alpha/procs".into(),
            glob: "*.json".into(),
            session_id_path: "sessionId".into(),
            pid_path: "pid".into(),
            started_at_path: Some("startedAt".into()),
        }
    }
    fn entry(file: &str, pid: u64, session: &str, started: u64) -> ProcessEntry {
        ProcessEntry { path: PathBuf::from(file), pid, session_id: session.into(), started_at: Some(started.to_string()) }
    }
    fn bound(v: &[(&str, &str)]) -> Vec<(String, String)> {
        v.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn parses_and_reads_the_registry() {
        let home = tempfile::tempdir().unwrap();
        let env = ProcessEnv { home: Some(home.path().into()), ..Default::default() };
        let dir = home.path().join(".alpha/procs");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("1.json"), format!(r#"{{"pid":1,"sessionId":"{A}","startedAt":5,"status":"idle"}}"#)).unwrap();
        std::fs::write(dir.join("2.json"), "").unwrap(); // being written
        std::fs::write(dir.join("3.json"), r#"{"pid":3,"sessionId":"not-a-uuid"}"#).unwrap();
        std::fs::write(dir.join("x.txt"), "{}").unwrap();
        let l = read_registry(&spec(), IdFormat::Uuid, &env);
        assert_eq!(l.len(), 1);
        assert_eq!((l[0].pid, l[0].session_id.as_str(), l[0].started_at.as_deref()), (1, A, Some("5")));
        let env2 = ProcessEnv { home: Some(dir.join("none")), ..Default::default() };
        assert!(read_registry(&spec(), IdFormat::Uuid, &env2).is_empty());
    }

    #[test]
    fn follows_its_own_process_only() {
        let mut tr = SwitchTracker::new();
        let b = bound(&[("t1", A), ("t2", C)]);
        // Both processes found.
        assert!(tr.tick("alpha", &b, &[entry("p1", 1, A, 5), entry("p2", 2, C, 6)]).is_empty());
        // t2's process clears: only t2 is re-linked.
        let links = tr.tick("alpha", &b, &[entry("p1", 1, A, 5), entry("p2", 2, B, 6)]);
        assert_eq!(links, vec![SessionLink { terminal_id: "t2".into(), provider_id: "alpha".into(), session_id: B.into() }]);
        tr.applied(&links[0]);
        let b = bound(&[("t1", A), ("t2", B)]);
        assert!(tr.tick("alpha", &b, &[entry("p1", 1, A, 5), entry("p2", 2, B, 6)]).is_empty());
        // t1's process exits and its pid is reused by a process in another session: no link.
        assert!(tr.tick("alpha", &b, &[entry("p1", 1, C, 99), entry("p2", 2, B, 6)]).is_empty());
        // Terminal closed: forgotten.
        let b = bound(&[("t2", B)]);
        assert!(tr.tick("alpha", &b, &[entry("p2", 2, B, 6)]).is_empty());
        assert!(!tr.tracked.contains_key("t1"));
    }

    #[test]
    fn ambiguous_holders_are_not_tracked() {
        let mut tr = SwitchTracker::new();
        let b = bound(&[("t1", A)]);
        assert!(tr.tick("alpha", &b, &[entry("p1", 1, A, 5), entry("p2", 2, A, 6)]).is_empty());
        assert!(tr.tracked.is_empty());
    }
}
