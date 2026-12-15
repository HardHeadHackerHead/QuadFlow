//! `quadflow screenshot` (plugin development): the CLI asks the running QuadFlow to capture
//! its own main window (or one tile of it) to a PNG.
//!
//! The CLI and the GUI are separate processes. There is no extra channel: the request travels
//! through the app DB that both already share, like every other cross-process change
//! (data-layer.md §8.3):
//!
//! 1. The CLI checks the setting `devtools.allowCliScreenshot` (off by default; only the
//!    Settings → Plugins switch turns it on — there is deliberately no CLI for it) and writes
//!    `devtools/screenshotRequest:<id>` = [`ScreenshotRequest`].
//! 2. The GUI's app-DB watcher turns that write into a `DataChanged { settings }` event. The
//!    main window resolves the tile's on-screen rect, the shell checks the setting again,
//!    captures *only QuadFlow's own window* (never the desktop) and writes the PNG to
//!    `<cache>/screenshots/<id>.png`, then answers with `devtools/screenshotResult:<id>`.
//! 3. The CLI polls for the answer, copies the PNG to `--out` if given, and removes both rows.
//!
//! Trust: the app DB lives in the user's own data dir, so only processes of the same user (and
//! profile / data dir) can ask. Requests older than [`REQUEST_MAX_AGE_MS`] are ignored, and
//! nothing is captured while the setting is off.

use crate::error::{CoreError, Result};
use crate::paths::AppPaths;
use crate::store::AppDb;
use crate::time::now_ms;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{Duration, Instant};

use super::settings;

/// Settings namespace of developer tools.
pub const NAMESPACE: &str = "devtools";
/// Bool: command-line tools may capture the QuadFlow window (`quadflow screenshot`).
pub const SETTING_ALLOW: &str = "allowCliScreenshot";
const REQUEST_PREFIX: &str = "screenshotRequest:";
const RESULT_PREFIX: &str = "screenshotResult:";
/// The GUI ignores requests older than this (a CLI that gave up, or one from before a restart).
pub const REQUEST_MAX_AGE_MS: i64 = 30_000;
/// How long the CLI waits for the running app by default.
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(15);
/// Screenshots kept in `<cache>/screenshots/` (older ones are pruned when a new one is written).
const KEEP: usize = 20;

/// One capture request, as the CLI wrote it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotRequest {
    pub id: String,
    /// A terminal id or tool instance id (`data-terminal-id` / `data-tool-id`); `None` = the
    /// whole window.
    pub tile: Option<String>,
    /// When it was asked (ms since the epoch).
    #[specta(type = f64)]
    pub at: i64,
}

/// The running app's answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotResult {
    pub id: String,
    /// The PNG the app wrote (`<cache>/screenshots/<id>.png`), when it worked.
    pub path: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Why it did not work.
    pub error: Option<String>,
}

fn json<T: Serialize>(v: &T) -> Result<serde_json::Value> {
    serde_json::to_value(v).map_err(|e| CoreError::internal(e.to_string()))
}

/// Is `devtools.allowCliScreenshot` on?
pub fn allowed(db: &AppDb) -> Result<bool> {
    Ok(settings::get_value(db, NAMESPACE, SETTING_ALLOW)?.and_then(|v| v.as_bool()).unwrap_or(false))
}

/// The Settings switch.
pub fn set_allowed(db: &AppDb, on: bool) -> Result<()> {
    settings::set(db, NAMESPACE, SETTING_ALLOW, serde_json::json!(on))
}

fn not_allowed() -> CoreError {
    CoreError::permission_denied(
        "command-line screenshots are off: turn on Settings → Plugins → \"Allow command-line screenshots\" in QuadFlow",
    )
}

/// Where the app writes the PNG of request `id`.
pub fn output_path(paths: &AppPaths, id: &str) -> PathBuf {
    paths.cache_dir.join("screenshots").join(format!("{id}.png"))
}

/// Remove all but the newest [`KEEP`] PNGs in `<cache>/screenshots/`.
pub fn prune(paths: &AppPaths) {
    let dir = paths.cache_dir.join("screenshots");
    let Ok(rd) = std::fs::read_dir(&dir) else { return };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = rd
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "png"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    for (_, p) in files.into_iter().skip(KEEP) {
        let _ = std::fs::remove_file(p);
    }
}

/// The request id in a settings change id (`devtools/screenshotRequest:<id>`), if it is one.
pub fn request_id_of_change(change_id: &str) -> Option<&str> {
    change_id.strip_prefix(NAMESPACE)?.strip_prefix('/')?.strip_prefix(REQUEST_PREFIX)
}

/// CLI: ask the running app for a capture. Fails when the setting is off.
pub fn request(db: &AppDb, tile: Option<String>) -> Result<ScreenshotRequest> {
    if !allowed(db)? {
        return Err(not_allowed());
    }
    if let Some(t) = &tile {
        if t.is_empty() || t.len() > 200 || t.chars().any(|c| c.is_control() || c == '"' || c == '\\') {
            return Err(CoreError::invalid_input(format!("invalid tile id {t:?}")));
        }
    }
    let req = ScreenshotRequest { id: ulid::Ulid::new().to_string().to_lowercase(), tile, at: now_ms() };
    settings::set(db, NAMESPACE, &format!("{REQUEST_PREFIX}{}", req.id), json(&req)?)?;
    Ok(req)
}

/// GUI: the pending request `id`, if it exists, is fresh and screenshots are allowed.
pub fn pending(db: &AppDb, id: &str) -> Result<Option<ScreenshotRequest>> {
    if !allowed(db)? {
        return Ok(None);
    }
    let Some(v) = settings::get_value(db, NAMESPACE, &format!("{REQUEST_PREFIX}{id}"))? else { return Ok(None) };
    let Ok(req) = serde_json::from_value::<ScreenshotRequest>(v) else { return Ok(None) };
    Ok((req.id == id && now_ms() - req.at <= REQUEST_MAX_AGE_MS).then_some(req))
}

/// GUI: answer request `id` (and drop the request row).
pub fn respond(db: &AppDb, result: &ScreenshotResult) -> Result<()> {
    let mut entries = std::collections::BTreeMap::new();
    entries.insert(format!("{REQUEST_PREFIX}{}", result.id), serde_json::Value::Null);
    entries.insert(format!("{RESULT_PREFIX}{}", result.id), json(result)?);
    settings::set_many(db, NAMESPACE, entries)
}

fn cleanup(db: &AppDb, id: &str) {
    let mut entries = std::collections::BTreeMap::new();
    entries.insert(format!("{REQUEST_PREFIX}{id}"), serde_json::Value::Null);
    entries.insert(format!("{RESULT_PREFIX}{id}"), serde_json::Value::Null);
    let _ = settings::set_many(db, NAMESPACE, entries);
}

/// CLI: wait for the answer to `id` (polling the DB), then remove the request and result rows.
pub fn wait(db: &AppDb, id: &str, timeout: Duration) -> Result<ScreenshotResult> {
    let key = format!("{RESULT_PREFIX}{id}");
    let start = Instant::now();
    loop {
        if let Some(v) = settings::get_value(db, NAMESPACE, &key)? {
            cleanup(db, id);
            let r: ScreenshotResult =
                serde_json::from_value(v).map_err(|e| CoreError::internal(format!("bad screenshot answer: {e}")))?;
            return match &r.error {
                Some(e) => Err(CoreError::external(format!("QuadFlow could not take the screenshot: {e}"))),
                None => Ok(r),
            };
        }
        if start.elapsed() >= timeout {
            cleanup(db, id);
            return Err(CoreError::external(format!(
                "no answer from QuadFlow within {} s: is the app running (same profile and data dir)?",
                timeout.as_secs()
            )));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::app::test_util::app;
    use crate::error::ErrorCode;

    #[test]
    fn off_by_default_and_refused() {
        let a = app();
        assert!(!allowed(&a.db).unwrap());
        assert_eq!(request(&a.db, None).unwrap_err().code, ErrorCode::PermissionDenied);
    }

    #[test]
    fn request_answer_round_trip() {
        let a = app();
        set_allowed(&a.db, true).unwrap();
        let req = request(&a.db, Some("term-1".into())).unwrap();
        a.take_events();
        let p = pending(&a.db, &req.id).unwrap().unwrap();
        assert_eq!(p.tile.as_deref(), Some("term-1"));
        assert!(pending(&a.db, "nope").unwrap().is_none());
        let change = format!("devtools/screenshotRequest:{}", req.id);
        assert_eq!(request_id_of_change(&change), Some(req.id.as_str()));
        assert_eq!(request_id_of_change("devtools/screenshotResult:x"), None);

        let res = ScreenshotResult { id: req.id.clone(), path: Some("x.png".into()), width: Some(3), height: Some(2), error: None };
        respond(&a.db, &res).unwrap();
        assert!(pending(&a.db, &req.id).unwrap().is_none(), "answered requests are gone");
        assert_eq!(wait(&a.db, &req.id, Duration::from_secs(1)).unwrap(), res);
        assert!(settings::get(&a.db, NAMESPACE).unwrap().keys().all(|k| k == SETTING_ALLOW), "rows cleaned up");
    }

    #[test]
    fn switching_off_hides_pending_requests_and_times_out() {
        let a = app();
        set_allowed(&a.db, true).unwrap();
        let req = request(&a.db, None).unwrap();
        set_allowed(&a.db, false).unwrap();
        assert!(pending(&a.db, &req.id).unwrap().is_none());
        let err = wait(&a.db, &req.id, Duration::from_millis(150)).unwrap_err();
        assert_eq!(err.code, ErrorCode::External);
        assert!(settings::get(&a.db, NAMESPACE).unwrap().keys().all(|k| k == SETTING_ALLOW));
    }

    #[test]
    fn error_answers_fail() {
        let a = app();
        set_allowed(&a.db, true).unwrap();
        let req = request(&a.db, Some("tool-9".into())).unwrap();
        respond(&a.db, &ScreenshotResult { id: req.id.clone(), path: None, width: None, height: None, error: Some("no tile tool-9".into()) })
            .unwrap();
        assert!(wait(&a.db, &req.id, Duration::from_secs(1)).unwrap_err().message.contains("no tile tool-9"));
    }
}
