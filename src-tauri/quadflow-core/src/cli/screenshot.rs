//! `quadflow screenshot [--out <file.png>] [--tile <id>] [--timeout <s>]`: capture the running
//! QuadFlow's main window (or one tile) to a PNG, for agents developing plugins. Off unless
//! Settings → Plugins → "Allow command-line screenshots" is on. Protocol:
//! `domains::app::screenshot`.

use super::output::Out;
use super::Ctx;
use crate::domains::app::screenshot;
use crate::error::{CoreError, Result};
use crate::events::EventBus;
use crate::paths::{AppPaths, ENV_DATA_DIR};
use crate::store::AppDb;
use clap::Args;
use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;

#[derive(Args, Debug)]
pub struct ScreenshotArgs {
    /// Write the PNG here (default: a file in QuadFlow's cache folder; the path is printed).
    #[arg(long, value_name = "FILE")]
    out: Option<PathBuf>,
    /// Capture one tile: a terminal id or tool instance id (`data-terminal-id` / `data-tool-id`).
    #[arg(long, value_name = "ID")]
    tile: Option<String>,
    /// Seconds to wait for the running app.
    #[arg(long, default_value_t = screenshot::DEFAULT_TIMEOUT.as_secs())]
    timeout: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScreenshotOut {
    path: String,
    width: Option<u32>,
    height: Option<u32>,
    tile: Option<String>,
}

pub fn handle(ctx: &Ctx, out: &mut Out, args: ScreenshotArgs) -> i32 {
    let r = run(ctx, args);
    out.result(r, |w, v| writeln!(w, "{}", v.path))
}

fn run(ctx: &Ctx, args: ScreenshotArgs) -> Result<ScreenshotOut> {
    let paths = AppPaths::resolve_with(ctx.profile, ctx.env.var(ENV_DATA_DIR).map(PathBuf::from), dirs::data_dir())?;
    let db = AppDb::open(&paths, EventBus::new())?;
    let req = screenshot::request(&db, args.tile.clone())?;
    let res = screenshot::wait(&db, &req.id, Duration::from_secs(args.timeout.max(1)))?;
    let produced = PathBuf::from(res.path.clone().ok_or_else(|| CoreError::internal("the app answered without a file"))?);
    let path = match args.out {
        Some(o) => {
            let dest = ctx.env.cwd.join(o);
            if let Some(parent) = dest.parent().filter(|p| !p.as_os_str().is_empty()) {
                std::fs::create_dir_all(parent).map_err(|e| CoreError::io(parent, e))?;
            }
            std::fs::copy(&produced, &dest).map_err(|e| CoreError::io(&dest, e))?;
            let _ = std::fs::remove_file(&produced);
            dunce::canonicalize(&dest).unwrap_or(dest)
        }
        None => produced,
    };
    Ok(ScreenshotOut { path: path.display().to_string(), width: res.width, height: res.height, tile: args.tile })
}
