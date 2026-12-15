//! Developer tools: the "Allow command-line screenshots" switch and the app side of
//! `quadflow screenshot` (protocol: `quadflow_core::domains::app::screenshot`). Main window only.

use crate::core_state::{blocking, CoreState};
use crate::devtools::{capture_main, DevtoolsRect};
use quadflow_core::domains::app::screenshot::{self, ScreenshotRequest, ScreenshotResult};
use quadflow_core::CoreError;
use std::sync::Arc;
use tauri::{Manager, State, Webview};

fn main_only(webview: &Webview) -> Result<(), CoreError> {
    if webview.label() == "main" {
        Ok(())
    } else {
        Err(CoreError::permission_denied(format!("devtools commands are not available to webview {:?}", webview.label())))
    }
}

/// `devtools.allowCliScreenshot`.
#[tauri::command]
#[specta::specta]
pub async fn devtools_screenshot_allowed(webview: Webview, core: State<'_, CoreState>) -> Result<bool, CoreError> {
    main_only(&webview)?;
    let c = Arc::clone(&core.core);
    blocking(move || screenshot::allowed(&*c.app_db()?)).await
}

/// Settings → Plugins → "Allow command-line screenshots".
#[tauri::command]
#[specta::specta]
pub async fn devtools_set_screenshot_allowed(webview: Webview, core: State<'_, CoreState>, on: bool) -> Result<(), CoreError> {
    main_only(&webview)?;
    let c = Arc::clone(&core.core);
    blocking(move || screenshot::set_allowed(&*c.app_db()?, on)).await
}

/// A pending, fresh request (`None` when it is gone, stale, or screenshots are off).
#[tauri::command]
#[specta::specta]
pub async fn devtools_screenshot_request(
    webview: Webview,
    core: State<'_, CoreState>,
    id: String,
) -> Result<Option<ScreenshotRequest>, CoreError> {
    main_only(&webview)?;
    let c = Arc::clone(&core.core);
    blocking(move || screenshot::pending(&*c.app_db()?, &id)).await
}

/// Answer request `id`: capture the main window (cropped to `rect`, CSS pixels of the client
/// area) into `<cache>/screenshots/<id>.png`, or report `error` (e.g. no such tile).
#[tauri::command]
#[specta::specta]
pub async fn devtools_screenshot_answer(
    webview: Webview,
    core: State<'_, CoreState>,
    id: String,
    rect: Option<DevtoolsRect>,
    error: Option<String>,
) -> Result<(), CoreError> {
    main_only(&webview)?;
    let c = Arc::clone(&core.core);
    let app = webview.app_handle().clone();
    blocking(move || {
        let db = c.app_db()?;
        // Only real, fresh requests while the switch is on.
        if screenshot::pending(&db, &id)?.is_none() {
            return Ok(());
        }
        let blank = |error: String| ScreenshotResult { id: id.clone(), path: None, width: None, height: None, error: Some(error) };
        let result = match error {
            Some(e) => blank(e),
            None => match capture_main(&app, rect) {
                Ok((png, width, height)) => {
                    let path = screenshot::output_path(&c.paths, &id);
                    if let Some(dir) = path.parent() {
                        std::fs::create_dir_all(dir).map_err(|e| CoreError::io(dir, e))?;
                    }
                    std::fs::write(&path, png).map_err(|e| CoreError::io(&path, e))?;
                    screenshot::prune(&c.paths);
                    ScreenshotResult {
                        id: id.clone(),
                        path: Some(path.display().to_string()),
                        width: Some(width),
                        height: Some(height),
                        error: None,
                    }
                }
                Err(e) => blank(e.message),
            },
        };
        screenshot::respond(&db, &result)
    })
    .await
}
