//! The game on disk: `<plugin data>/game.json` = `{ "rev": n, "game": Game::save() }`.
//!
//! The tile's sidecar and every `quadflow chess` command (a separate sidecar process in CLI mode)
//! share this file. Each write bumps `rev`; a process that sees a `rev` it did not write reloads.
//! Writes go to a temp file and are renamed into place, so a reader never sees half a file.

use crate::game::Game;
use quadflow_sidecar::{json, Value};
use std::path::PathBuf;

pub fn path() -> PathBuf {
    let dir = std::env::var_os("QUADFLOW_PLUGIN_DATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    dir.join("game.json")
}

/// The saved game and its revision; None when there is none (or it can't be read).
pub fn load() -> Option<(Game, u64)> {
    let text = std::fs::read_to_string(path()).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    let rev = v.get("rev").and_then(Value::as_u64).unwrap_or(0);
    Some((Game::load(v.get("game")?)?, rev))
}

/// Only the revision (cheap check for changes).
pub fn rev() -> Option<u64> {
    let text = std::fs::read_to_string(path()).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    v.get("rev").and_then(Value::as_u64)
}

/// Save the game as revision `rev`.
pub fn save(game: &Game, rev: u64) -> std::io::Result<()> {
    write_atomic(&path(), &json!({ "rev": rev, "game": game.save() }).to_string())
}

/// Write via a temp file + rename, so a reader never sees half a file.
pub fn write_atomic(p: &std::path::Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = p.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, text)?;
    // Windows: rename fails while another process has the file open for reading; retry briefly.
    let mut last = Ok(());
    for _ in 0..20 {
        last = std::fs::rename(&tmp, p);
        if last.is_ok() {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(15));
    }
    let _ = std::fs::remove_file(&tmp);
    last
}

/// Who is sitting in the agent's seat: `<plugin data>/seat.json`. Kept apart from the game so the
/// heartbeat (`lastSeen`, refreshed while the agent waits) doesn't churn the game's revision.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Seat {
    /// Identifies the agent session (its QuadFlow terminal, or its own session id).
    pub key: String,
    pub opponent_id: Option<String>,
    pub provider: Option<String>,
    /// Unix seconds of the last sign of life.
    pub last_seen: u64,
}

/// An agent that hasn't been heard from for this long has left the board.
pub const SEAT_STALE_SECS: u64 = 90;

fn seat_path() -> PathBuf {
    path().with_file_name("seat.json")
}

pub fn seat() -> Option<Seat> {
    std::fs::read_to_string(seat_path()).ok().and_then(|t| serde_json::from_str(&t).ok())
}

pub fn set_seat(s: &Seat) -> std::io::Result<()> {
    write_atomic(&seat_path(), &serde_json::to_string(s).unwrap_or_default())
}
