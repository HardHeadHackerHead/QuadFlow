//! Project attention items (plugin API 1.11, plugin-system.md §6.6): something in a project waits
//! for the user — e.g. an agent waiting for an answer on a page. A plugin sets and clears its own
//! items (`notifications.projectAttention`, also from a CLI-mode sidecar); the shell shows a badge
//! on the project in the sidebar and, for a project that is not open, a toast that switches there.
//!
//! Items live in the `settings` table (namespace [`NAMESPACE`], no schema change, so older builds
//! keep opening the database) and every write records an `attention` change row, so the GUI learns
//! about items a CLI process set (data-layer.md §8.3). An item is live until it is cleared, its
//! expiry passes, or the process that set it (`pid`) is gone; [`list`] drops the others.

use super::settings::{delete_in_tx, set_in_tx};
use crate::error::{CoreError, Result};
use crate::events::{ChangeKind, Domain};
use crate::model::{JsonValue, Timestamp};
use crate::paths::root_key;
use crate::store::{AppChange, AppDb};
use crate::time::now_ms;
use serde::{Deserialize, Serialize};
use sha2::Digest;
use std::path::Path;

/// Settings namespace of the items.
pub const NAMESPACE: &str = "attention";
/// Lifetime of an item that names none.
pub const DEFAULT_TTL_MS: i64 = 15 * 60 * 1000;
/// Longest lifetime an item may ask for.
pub const MAX_TTL_MS: i64 = 24 * 60 * 60 * 1000;
const MIN_TTL_MS: i64 = 1000;

/// What the shell does after switching to the project ("Go there"): run a plugin command.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAttentionAction {
    /// `<pluginId>/<commandId>`.
    pub command: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional, type = Option<JsonValue>)]
    pub args: Option<serde_json::Value>,
}

/// One live item, as the shell and `projectAttentionList` see it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAttention {
    pub plugin_id: String,
    /// The plugin's own id of the item (unique per plugin and project).
    pub id: String,
    /// The folder the item was set for, as given (canonical when it exists).
    pub project_root: String,
    pub project_root_key: String,
    /// The registered project it belongs to: the one with that root, else the nearest registered
    /// project containing it (a worktree inside a project). `null` when there is none.
    pub project_id: Option<String>,
    /// That project's name, else the folder name.
    pub project_name: String,
    /// One line for the badge tooltip and the toast. `{project}` is replaced by the project's name.
    pub title: String,
    pub body: Option<String>,
    pub action: Option<ProjectAttentionAction>,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
    /// The process that set it; the item ends with that process.
    pub pid: Option<u32>,
}

/// What a plugin passes to set an item.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAttentionInput {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub body: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub action: Option<ProjectAttentionAction>,
    /// Lifetime in ms (1 s … 24 h, default 15 min).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub expires_in_ms: Option<i64>,
    /// Process whose exit ends the item (a CLI command that waits passes its own).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub pid: Option<u32>,
}

/// The stored row value.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    plugin_id: String,
    id: String,
    project_root: String,
    project_root_key: String,
    title: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    action: Option<ProjectAttentionAction>,
    created_at: Timestamp,
    expires_at: Timestamp,
    #[serde(default)]
    pid: Option<u32>,
}

fn key_of(plugin_id: &str, id: &str, root_key: &str) -> String {
    let h = sha2::Sha256::digest(root_key.as_bytes());
    format!("{plugin_id}|{id}|{}", &hex::encode(h)[..16])
}

fn check_text(what: &str, s: &str, max: usize) -> Result<()> {
    if s.chars().count() > max || s.chars().any(|c| c.is_control() && c != '\n') {
        return Err(CoreError::invalid_input(format!("attention {what}: at most {max} characters, no control characters")));
    }
    Ok(())
}

fn validate(id: &str, input: &ProjectAttentionInput) -> Result<()> {
    if id.trim().is_empty() || id.len() > 200 || id.chars().any(char::is_control) || id.contains('|') {
        return Err(CoreError::invalid_input(format!("invalid attention id {id:?} (1–200 chars, no control characters or '|')")));
    }
    if input.title.trim().is_empty() {
        return Err(CoreError::invalid_input("attention title is empty"));
    }
    check_text("title", &input.title, 300)?;
    if let Some(b) = &input.body {
        check_text("body", b, 2000)?;
    }
    if let Some(a) = &input.action {
        let ok = a.command.len() <= 200 && a.command.split_once('/').is_some_and(|(p, c)| !p.is_empty() && !c.is_empty());
        if !ok || a.command.chars().any(char::is_whitespace) {
            return Err(CoreError::invalid_input(format!("attention action: command {:?} must be \"<plugin>/<command>\"", a.command)));
        }
    }
    Ok(())
}

/// Set (or replace) the plugin's item `id` for the project at `root`.
pub fn set(db: &AppDb, plugin_id: &str, root: &Path, id: &str, input: &ProjectAttentionInput) -> Result<ProjectAttention> {
    validate(id, input)?;
    let now = now_ms();
    let ttl = input.expires_in_ms.unwrap_or(DEFAULT_TTL_MS).clamp(MIN_TTL_MS, MAX_TTL_MS);
    let canon = dunce::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let rk = root_key(&canon);
    let stored = Stored {
        plugin_id: plugin_id.to_string(),
        id: id.to_string(),
        project_root: canon.display().to_string(),
        project_root_key: rk.clone(),
        title: input.title.trim().to_string(),
        body: input.body.as_ref().map(|b| b.trim().to_string()).filter(|b| !b.is_empty()),
        action: input.action.clone(),
        created_at: now,
        expires_at: now + ttl,
        pid: input.pid,
    };
    let key = key_of(plugin_id, id, &rk);
    let value = serde_json::to_value(&stored).map_err(|e| CoreError::internal(format!("serialize attention: {e}")))?;
    db.transact(|tx, ch| {
        set_in_tx(tx, NAMESPACE, &key, &value)?;
        ch.push(AppChange::new(Domain::Attention, ChangeKind::Updated, Some(key.clone())));
        Ok(())
    })?;
    let projects = super::projects::list(db)?;
    Ok(resolve(stored, &projects))
}

/// Clear the plugin's item `id` for the project at `root`. True when there was one.
pub fn clear(db: &AppDb, plugin_id: &str, root: &Path, id: &str) -> Result<bool> {
    let canon = dunce::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let key = key_of(plugin_id, id, &root_key(&canon));
    db.transact(|tx, ch| {
        let gone = delete_in_tx(tx, NAMESPACE, &key)?;
        if gone {
            ch.push(AppChange::new(Domain::Attention, ChangeKind::Deleted, Some(key.clone())));
        }
        Ok(gone)
    })
}

/// Is an item still live at `now`?
fn live(s: &Stored, now: Timestamp, alive: &dyn Fn(u32) -> bool) -> bool {
    s.expires_at > now && s.pid.is_none_or(alive)
}

/// Every live item, oldest first (optionally only one plugin's). Expired items and items whose
/// process is gone are deleted on the way.
pub fn list(db: &AppDb, plugin_id: Option<&str>) -> Result<Vec<ProjectAttention>> {
    list_with(db, plugin_id, now_ms(), &pid_alive)
}

fn list_with(db: &AppDb, plugin_id: Option<&str>, now: Timestamp, alive: &dyn Fn(u32) -> bool) -> Result<Vec<ProjectAttention>> {
    let rows: Vec<(String, String)> = db.read(|c| {
        let mut stmt = c.prepare_cached("SELECT key, value FROM settings WHERE namespace = ?1 ORDER BY updated_at")?;
        let rows = stmt.query_map([NAMESPACE], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect()
    })?;
    let mut keep = Vec::new();
    let mut stale = Vec::new();
    for (k, v) in rows {
        match serde_json::from_str::<Stored>(&v) {
            Ok(s) if live(&s, now, alive) => keep.push(s),
            _ => stale.push(k),
        }
    }
    if !stale.is_empty() {
        db.transact(|tx, ch| {
            for k in &stale {
                if delete_in_tx(tx, NAMESPACE, k)? {
                    ch.push(AppChange::new(Domain::Attention, ChangeKind::Deleted, Some(k.clone())));
                }
            }
            Ok(())
        })?;
    }
    let projects = if keep.is_empty() { Vec::new() } else { super::projects::list(db)? };
    let mut out: Vec<ProjectAttention> = keep
        .into_iter()
        .filter(|s| plugin_id.is_none_or(|p| p == s.plugin_id))
        .map(|s| resolve(s, &projects))
        .collect();
    out.sort_by_key(|a| a.created_at);
    Ok(out)
}

/// Attach the registered project: same root key, else the longest registered root containing it.
fn resolve(s: Stored, projects: &[super::projects::Project]) -> ProjectAttention {
    let exact = projects.iter().find(|p| p.root_key == s.project_root_key);
    let owner = exact.or_else(|| {
        projects
            .iter()
            .filter(|p| s.project_root_key.starts_with(&format!("{}/", p.root_key.trim_end_matches('/'))))
            .max_by_key(|p| p.root_key.len())
    });
    let folder = Path::new(&s.project_root)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| s.project_root.clone());
    ProjectAttention {
        project_id: owner.map(|p| p.id.to_string()),
        project_name: owner.map(|p| p.name.clone()).unwrap_or(folder),
        plugin_id: s.plugin_id,
        id: s.id,
        project_root: s.project_root,
        project_root_key: s.project_root_key,
        title: s.title,
        body: s.body,
        action: s.action,
        created_at: s.created_at,
        expires_at: s.expires_at,
        pid: s.pid,
    }
}

/// Is process `pid` running?
pub fn pid_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
        const STILL_ACTIVE: u32 = 259;
        // SAFETY: plain Win32 calls on a handle we own and close.
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return false;
            }
            let mut code: u32 = 0;
            let ok = GetExitCodeProcess(h, &mut code);
            CloseHandle(h);
            ok != 0 && code == STILL_ACTIVE
        }
    }
    #[cfg(unix)]
    {
        // SAFETY: signal 0 only checks that the process exists.
        let r = unsafe { libc::kill(pid as libc::pid_t, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = pid;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::EventBus;
    use crate::testing::TempApp;
    use std::sync::{Arc, Mutex};

    fn input(title: &str) -> ProjectAttentionInput {
        ProjectAttentionInput { title: title.into(), ..Default::default() }
    }

    #[test]
    fn set_list_clear_and_project_resolution() {
        let app = TempApp::new();
        let proj = tempfile::tempdir().unwrap();
        let wt = proj.path().join("wt").join("w1");
        std::fs::create_dir_all(&wt).unwrap();
        let p = super::super::projects::register(&app.db, proj.path()).unwrap();

        let a = set(&app.db, "acme", proj.path(), "x", &input("Waiting in {project}")).unwrap();
        assert_eq!(a.project_id.as_deref(), Some(p.id.as_str()));
        assert_eq!(a.project_name, p.name);
        assert_eq!(a.expires_at - a.created_at, DEFAULT_TTL_MS);
        // A worktree inside the project belongs to it.
        let w = set(&app.db, "acme", &wt, "y", &ProjectAttentionInput { body: Some(" b ".into()), ..input("t") }).unwrap();
        assert_eq!(w.project_id.as_deref(), Some(p.id.as_str()));
        assert_eq!(w.body.as_deref(), Some("b"));
        // Unregistered folder: no project, its folder name.
        let other = tempfile::tempdir().unwrap();
        let o = set(&app.db, "other", other.path(), "z", &input("t")).unwrap();
        assert_eq!(o.project_id, None);

        assert_eq!(list(&app.db, None).unwrap().len(), 3);
        assert_eq!(list(&app.db, Some("acme")).unwrap().iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["x", "y"]);
        // Replacing keeps one item.
        set(&app.db, "acme", proj.path(), "x", &input("again")).unwrap();
        assert_eq!(list(&app.db, Some("acme")).unwrap().len(), 2);
        assert!(clear(&app.db, "acme", proj.path(), "x").unwrap());
        assert!(!clear(&app.db, "acme", proj.path(), "x").unwrap());
        assert_eq!(list(&app.db, Some("acme")).unwrap().len(), 1);
    }

    #[test]
    fn expired_and_dead_items_are_dropped() {
        let app = TempApp::new();
        let d = tempfile::tempdir().unwrap();
        set(&app.db, "acme", d.path(), "dead", &ProjectAttentionInput { pid: Some(4242), ..input("t") }).unwrap();
        set(&app.db, "acme", d.path(), "live", &ProjectAttentionInput { pid: Some(7), ..input("t") }).unwrap();
        set(&app.db, "acme", d.path(), "short", &ProjectAttentionInput { expires_in_ms: Some(5), ..input("t") }).unwrap();
        let now = now_ms() + 2000; // past the 1 s minimum of "short"
        let got = list_with(&app.db, None, now, &|pid| pid == 7).unwrap();
        assert_eq!(got.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["live"]);
        // The stale rows are gone for good.
        let rows = crate::domains::app::settings::get(&app.db, NAMESPACE).unwrap();
        assert_eq!(rows.len(), 1);
        // Our own process is alive; a pid that never existed is not.
        assert!(pid_alive(std::process::id()));
        assert!(!pid_alive(u32::MAX - 7));
    }

    #[test]
    fn writes_record_attention_changes_and_validate() {
        let tmp = tempfile::tempdir().unwrap();
        let bus = EventBus::new();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s2 = seen.clone();
        bus.subscribe(move |e| s2.lock().unwrap().push((e.domain, e.kind)));
        let db = AppDb::open(&crate::paths::AppPaths::under(tmp.path()), bus).unwrap();
        set(&db, "acme", tmp.path(), "x", &input("t")).unwrap();
        clear(&db, "acme", tmp.path(), "x").unwrap();
        assert_eq!(*seen.lock().unwrap(), vec![(Domain::Attention, ChangeKind::Updated), (Domain::Attention, ChangeKind::Deleted)]);

        for (id, inp) in [
            ("", input("t")),
            ("a|b", input("t")),
            ("ok", input("  ")),
            ("ok", input(&"x".repeat(301))),
            ("ok", ProjectAttentionInput { action: Some(ProjectAttentionAction { command: "nocmd".into(), args: None }), ..input("t") }),
        ] {
            assert!(set(&db, "acme", tmp.path(), id, &inp).is_err(), "{id:?} {inp:?}");
        }
        let long = set(&db, "acme", tmp.path(), "long", &ProjectAttentionInput { expires_in_ms: Some(i64::MAX / 2), ..input("t") }).unwrap();
        assert_eq!(long.expires_at - long.created_at, MAX_TTL_MS);
    }
}
