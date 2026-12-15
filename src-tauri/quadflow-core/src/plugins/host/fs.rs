//! Scoped file system (plugin-system.md §6.6, §11.3).
//!
//! Paths are relative to a scope root. Resolution rejects `..` segments,
//! absolute paths, drive/stream prefixes (`:`) and NUL, then canonicalizes
//! (`dunce`) the deepest existing ancestor and requires it to stay inside the
//! canonical scope root, so a symlink / junction inside the scope that points
//! outside is rejected. In the `project` scope the project's data directory
//! (`.quadflow/`, `.quadflow-dev/`) is off limits — domain data goes through
//! `data.*` and its permissions.
//!
//! | scope | root | permission |
//! |---|---|---|
//! | `project` | current project root | `fs:read|write:project` (or `:any`) |
//! | `pluginData` | `<appData>/plugin-data/<id>/` | none |
//! | `projectPluginData` | `<project>/.quadflow/plugins/<id>/` | none |
//! | `projectPluginLocal` | `<project>/.quadflow/local/plugins/<id>/` | none |
//! | `home` | the user's home | `fs:read|write:home` (or `:any`) |
//! | `absolute` | — (path is absolute) | `fs:read|write:any`, or a path picked with `ui.pickFile` |

use super::{json, HostCall, HostEnv, MethodSpec, PermReq, Sink, SubscriptionGuard, TopicSpec};
use crate::error::{CoreError, Result};
use crate::paths::ProjectRoot;
use crate::store::atomic_write;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Component, Path, PathBuf};

/// Largest file `readText` / `readBytes` returns.
pub const FS_MAX_READ_BYTES: u64 = 50 * 1024 * 1024;
/// Default `maxBytes` of `readRange` / `tail` (API 1.5).
pub const FS_RANGE_DEFAULT_BYTES: u64 = 1024 * 1024;
/// Largest `maxBytes` of `readRange` / `tail`; a single line may still run up to
/// [`FS_MAX_READ_BYTES`] (JSONL lines carrying inline images can be large).
pub const FS_RANGE_MAX_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FsScopeName {
    Project,
    PluginData,
    ProjectPluginData,
    ProjectPluginLocal,
    Home,
    Absolute,
}

fn bad_path(msg: impl Into<String>) -> CoreError {
    CoreError::permission_denied(msg.into())
}

/// Resolve `rel` inside `root` (which must exist). See the module docs.
pub fn resolve_in_root(root: &Path, rel: &str) -> Result<PathBuf> {
    if rel.contains('\0') {
        return Err(CoreError::invalid_input("path contains NUL"));
    }
    if Path::new(rel).has_root() || Path::new(rel).is_absolute() {
        return Err(bad_path(format!("path {rel:?} must be relative to its scope")));
    }
    let canon_root = dunce::canonicalize(root).map_err(|e| CoreError::io(root, e))?;
    let mut target = canon_root.clone();
    for seg in rel.split(['/', '\\']) {
        match seg {
            "" | "." => {}
            ".." => return Err(bad_path(format!("path {rel:?} escapes its scope ('..' is not allowed)"))),
            s if s.contains(':') => return Err(bad_path(format!("path {rel:?}: ':' is not allowed in a path segment"))),
            s => target.push(s),
        }
    }
    let resolved = canonical_existing_prefix(&target)?;
    if !resolved.starts_with(&canon_root) {
        return Err(bad_path(format!("path {rel:?} escapes its scope (through a symlink or junction)")));
    }
    Ok(resolved)
}

/// Canonicalize the deepest existing ancestor of `p` and re-append the
/// missing tail (plain names that cannot be links because they do not exist).
fn canonical_existing_prefix(p: &Path) -> Result<PathBuf> {
    let mut existing = p.to_path_buf();
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    while std::fs::symlink_metadata(&existing).is_err() {
        match existing.file_name() {
            Some(name) => tail.push(name.to_os_string()),
            None => break,
        }
        if !existing.pop() {
            break;
        }
    }
    // A dangling link (exists as a link, target missing) fails here → rejected.
    let mut canon = dunce::canonicalize(&existing)
        .map_err(|e| bad_path(format!("cannot resolve {}: {e}", existing.display())))?;
    for name in tail.into_iter().rev() {
        canon.push(name);
    }
    Ok(canon)
}

fn is_write(method: &str) -> bool {
    matches!(method, "fs.writeText" | "fs.writeBytes" | "fs.remove" | "fs.mkdir")
}

fn scope_of(c: &HostCall) -> Result<FsScopeName> {
    Ok(c.opt::<FsScopeName>("scope")?.unwrap_or(FsScopeName::Project))
}

fn path_param(c: &HostCall) -> Result<String> {
    Ok(c.opt::<String>("path")?.unwrap_or_default())
}

fn project_root_of(env: &HostEnv, c: &HostCall) -> Result<ProjectRoot> {
    let root = env.project_root(c)?;
    ProjectRoot::open_with(&root, env.core.profile())
}

fn ensure_dir(p: &Path) -> Result<()> {
    std::fs::create_dir_all(p).map_err(|e| CoreError::io(p, e))
}

/// The canonical scope root (created for the plugin-private scopes).
fn scope_root(env: &HostEnv, c: &HostCall, scope: FsScopeName) -> Result<PathBuf> {
    let id = &c.plugin.id;
    let p = match scope {
        FsScopeName::Project => project_root_of(env, c)?.path,
        FsScopeName::PluginData => {
            let p = env.core.paths.plugin_data_dir.join(id);
            ensure_dir(&p)?;
            p
        }
        FsScopeName::ProjectPluginData => {
            let p = project_root_of(env, c)?.data_dir().join("plugins").join(id);
            ensure_dir(&p)?;
            p
        }
        FsScopeName::ProjectPluginLocal => {
            let p = project_root_of(env, c)?.data_dir().join("local").join("plugins").join(id);
            ensure_dir(&p)?;
            p
        }
        FsScopeName::Home => dirs::home_dir().ok_or_else(|| CoreError::unsupported("no home directory"))?,
        FsScopeName::Absolute => return Err(CoreError::internal("absolute scope has no root")),
    };
    dunce::canonicalize(&p).map_err(|e| CoreError::io(&p, e))
}

/// Resolve the call's `(path, scope)` to a checked absolute path.
fn resolve(env: &HostEnv, c: &HostCall) -> Result<(PathBuf, FsScopeName)> {
    let scope = scope_of(c)?;
    let rel = path_param(c)?;
    if scope == FsScopeName::Absolute {
        return Ok((resolve_absolute(&rel)?, scope));
    }
    let root = scope_root(env, c, scope)?;
    let p = resolve_in_root(&root, &rel)?;
    if scope == FsScopeName::Project {
        let names = [crate::paths::Profile::Release.project_dir_name(), crate::paths::Profile::Dev.project_dir_name()];
        if names.iter().any(|n| p.starts_with(root.join(n))) {
            return Err(bad_path(format!(
                "{rel:?} is inside the project's QuadFlow data directory; use the data.* API (or the projectPluginData scope)"
            )));
        }
    }
    Ok((p, scope))
}

fn resolve_absolute(path: &str) -> Result<PathBuf> {
    if path.contains('\0') {
        return Err(CoreError::invalid_input("path contains NUL"));
    }
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(CoreError::invalid_input(format!("absolute scope needs an absolute path, got {path:?}")));
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(bad_path(format!("path {path:?}: '..' is not allowed")));
    }
    canonical_existing_prefix(p)
}

/// Permission alternatives for the call (§11.1), computed before the handler.
fn fs_perm(env: &HostEnv, c: &HostCall) -> Result<Vec<String>> {
    let access = if is_write(c.method) { "write" } else { "read" };
    let scope = scope_of(c)?;
    let any = format!("fs:{access}:any");
    let alts = |s: &str| {
        let mut v = vec![format!("fs:{access}:{s}"), any.clone()];
        if access == "read" {
            v.push(format!("fs:write:{s}"));
            v.push("fs:write:any".into());
        }
        v
    };
    Ok(match scope {
        FsScopeName::PluginData | FsScopeName::ProjectPluginData | FsScopeName::ProjectPluginLocal => vec![],
        FsScopeName::Project => alts("project"),
        FsScopeName::Home => alts("home"),
        FsScopeName::Absolute => {
            let p = resolve_absolute(&path_param(c)?)?;
            if env.session.is_allowed(&c.plugin.id, &p) {
                vec![]
            } else {
                let mut v = vec![any.clone()];
                if access == "read" {
                    v.push("fs:write:any".into());
                }
                v
            }
        }
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FsEntryOut {
    name: String,
    kind: &'static str,
    size: u64,
    modified_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FsStatOut {
    kind: &'static str,
    size: u64,
    modified_at: i64,
}

fn mtime(m: &std::fs::Metadata) -> i64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn kind(m: &std::fs::Metadata) -> &'static str {
    if m.is_dir() {
        "dir"
    } else {
        "file"
    }
}

fn read_checked(p: &Path) -> Result<Vec<u8>> {
    let meta = std::fs::metadata(p).map_err(|e| io_err(p, e))?;
    if meta.is_dir() {
        return Err(CoreError::invalid_input(format!("{} is a directory", p.display())));
    }
    if meta.len() > FS_MAX_READ_BYTES {
        return Err(CoreError::invalid_input(format!("{} is larger than {FS_MAX_READ_BYTES} bytes", p.display())));
    }
    std::fs::read(p).map_err(|e| io_err(p, e))
}

/// One chunk of a file (`fs.readRange` / `fs.tail`, API 1.5).
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsRange {
    /// UTF-8 text of `[offset, nextOffset)` (invalid sequences replaced).
    pub text: String,
    /// Byte offset where `text` starts.
    pub offset: u64,
    /// Byte offset to pass as `offset` next time (end of `text`).
    pub next_offset: u64,
    /// File size when read.
    pub size: u64,
    /// `nextOffset` reached the end of the file (in `lines` mode: the end of the
    /// last complete line; a partial last line is left for the next read).
    pub eof: bool,
    /// The requested `offset` was past the end: the file shrank or was replaced.
    /// Nothing is returned; start over from `0` (or `tail`).
    pub truncated: bool,
}

/// Read `[offset, offset + max)` of `p`. With `lines`, the chunk is cut after
/// its last `\n` so only whole lines are returned; a single line longer than
/// `max` is returned whole (up to [`FS_MAX_READ_BYTES`]) once it is complete.
pub fn read_range(p: &Path, offset: u64, max: u64, lines: bool) -> Result<FsRange> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(p).map_err(|e| io_err(p, e))?;
    let meta = f.metadata().map_err(|e| io_err(p, e))?;
    if meta.is_dir() {
        return Err(CoreError::invalid_input(format!("{} is a directory", p.display())));
    }
    let size = meta.len();
    if offset > size {
        return Ok(FsRange { text: String::new(), offset, next_offset: offset, size, eof: true, truncated: true });
    }
    let max = max.clamp(1, FS_RANGE_MAX_BYTES);
    f.seek(SeekFrom::Start(offset)).map_err(|e| io_err(p, e))?;
    let want = max.min(size - offset);
    let mut buf = Vec::with_capacity(want as usize);
    (&mut f).take(want).read_to_end(&mut buf).map_err(|e| io_err(p, e))?;
    // Did this read see the end of the file? Then whatever is left out below is
    // a partial last line, and `eof` is true.
    let mut reached_end = offset + buf.len() as u64 >= size;
    if lines {
        match buf.iter().rposition(|&b| b == b'\n') {
            Some(i) => buf.truncate(i + 1),
            None if reached_end => buf.clear(),
            None => {
                // No newline in a full chunk: one long line. Read on to its end.
                let mut more = vec![0u8; 64 * 1024];
                let mut found = false;
                while (buf.len() as u64) < FS_MAX_READ_BYTES {
                    let n = f.read(&mut more).map_err(|e| io_err(p, e))?;
                    if n == 0 {
                        reached_end = true;
                        break;
                    }
                    if let Some(i) = more[..n].iter().position(|&b| b == b'\n') {
                        buf.extend_from_slice(&more[..=i]);
                        found = true;
                        break;
                    }
                    buf.extend_from_slice(&more[..n]);
                }
                if !found {
                    if !reached_end {
                        return Err(CoreError::invalid_input(format!(
                            "{}: the line at offset {offset} is longer than {FS_MAX_READ_BYTES} bytes",
                            p.display()
                        )));
                    }
                    // Incomplete last line (still being written): nothing yet.
                    buf.clear();
                }
            }
        }
    } else {
        // Do not split a UTF-8 sequence at the end of the chunk (unless the
        // file itself ends there).
        let keep = utf8_complete_prefix(&buf);
        if keep > 0 && !(reached_end && offset + buf.len() as u64 == size) {
            if keep < buf.len() {
                reached_end = false;
            }
            buf.truncate(keep);
        }
    }
    let next_offset = offset + buf.len() as u64;
    let eof = reached_end;
    Ok(FsRange { text: String::from_utf8_lossy(&buf).into_owned(), offset, next_offset, size, eof, truncated: false })
}

/// The last `max` bytes of `p`; with `lines`, starting at a line start.
pub fn read_tail(p: &Path, max: u64, lines: bool) -> Result<FsRange> {
    use std::io::{Read, Seek, SeekFrom};
    let size = std::fs::metadata(p).map_err(|e| io_err(p, e))?.len();
    let max = max.clamp(1, FS_RANGE_MAX_BYTES);
    let mut start = size.saturating_sub(max);
    if lines && start > 0 {
        // Start right after the first `\n` at or after `start - 1`.
        let mut f = std::fs::File::open(p).map_err(|e| io_err(p, e))?;
        f.seek(SeekFrom::Start(start - 1)).map_err(|e| io_err(p, e))?;
        let mut buf = Vec::new();
        (&mut f).take(size - start + 1).read_to_end(&mut buf).map_err(|e| io_err(p, e))?;
        match buf.iter().position(|&b| b == b'\n') {
            Some(i) if start - 1 + (i as u64) + 1 < size => start = start - 1 + i as u64 + 1,
            // The window holds no line start: return the last line from its start.
            _ => start = line_start_before(p, size.saturating_sub(1))?,
        }
    }
    read_range(p, start, (size - start).max(1), lines)
}

/// Offset just after the last `\n` before `pos` (0 if none).
fn line_start_before(p: &Path, pos: u64) -> Result<u64> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(p).map_err(|e| io_err(p, e))?;
    let mut end = pos;
    let step = 64 * 1024u64;
    while end > 0 {
        let start = end.saturating_sub(step);
        f.seek(SeekFrom::Start(start)).map_err(|e| io_err(p, e))?;
        let mut buf = vec![0u8; (end - start) as usize];
        f.read_exact(&mut buf).map_err(|e| io_err(p, e))?;
        if let Some(i) = buf.iter().rposition(|&b| b == b'\n') {
            return Ok(start + i as u64 + 1);
        }
        end = start;
    }
    Ok(0)
}

/// Length of the longest prefix of `b` that does not end inside a UTF-8 sequence.
fn utf8_complete_prefix(b: &[u8]) -> usize {
    let n = b.len();
    // Look back at most 3 bytes for a lead byte whose sequence runs past the end.
    for back in 1..=3.min(n) {
        let c = b[n - back];
        if c & 0b1100_0000 == 0b1000_0000 {
            continue; // continuation byte
        }
        let need = if c & 0b1000_0000 == 0 {
            1
        } else if c & 0b1110_0000 == 0b1100_0000 {
            2
        } else if c & 0b1111_0000 == 0b1110_0000 {
            3
        } else if c & 0b1111_1000 == 0b1111_0000 {
            4
        } else {
            1
        };
        return if need > back { n - back } else { n };
    }
    n
}

fn io_err(p: &Path, e: std::io::Error) -> CoreError {
    if e.kind() == std::io::ErrorKind::NotFound {
        CoreError::not_found(format!("{} does not exist", p.display()))
    } else {
        CoreError::io(p, e)
    }
}

fn write_checked(p: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = p.parent() {
        ensure_dir(parent)?;
    }
    atomic_write(p, bytes)
}

pub(super) fn methods() -> Vec<MethodSpec> {
    let mut v = Vec::new();
    let perm = || PermReq::Fn(fs_perm);

    v.push(MethodSpec::new("fs.readText", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        let bytes = read_checked(&p)?;
        let text = String::from_utf8(bytes).map_err(|_| CoreError::invalid_input(format!("{} is not UTF-8", p.display())))?;
        Ok(Value::String(text))
    }));
    v.push(MethodSpec::new("fs.readBytes", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        Ok(Value::String(base64::engine::general_purpose::STANDARD.encode(read_checked(&p)?)))
    }));
    // API 1.5: incremental reads of append-only files (logs, JSONL transcripts).
    v.push(MethodSpec::new("fs.readRange", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        let offset: u64 = c.opt("offset")?.unwrap_or(0);
        let max: u64 = c.opt("maxBytes")?.unwrap_or(FS_RANGE_DEFAULT_BYTES);
        let lines: bool = c.opt("lines")?.unwrap_or(false);
        json(read_range(&p, offset, max, lines)?)
    }));
    v.push(MethodSpec::new("fs.tail", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        let max: u64 = c.opt("maxBytes")?.unwrap_or(FS_RANGE_DEFAULT_BYTES);
        let lines: bool = c.opt("lines")?.unwrap_or(false);
        json(read_tail(&p, max, lines)?)
    }));
    v.push(MethodSpec::new("fs.writeText", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        write_checked(&p, c.arg::<String>("content")?.as_bytes())?;
        Ok(Value::Null)
    }));
    v.push(MethodSpec::new("fs.writeBytes", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(c.arg::<String>("contentBase64")?)
            .map_err(|e| CoreError::invalid_input(format!("fs.writeBytes: contentBase64: {e}")))?;
        write_checked(&p, &bytes)?;
        Ok(Value::Null)
    }));
    v.push(MethodSpec::new("fs.list", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        let rd = std::fs::read_dir(&p).map_err(|e| io_err(&p, e))?;
        let mut out = Vec::new();
        for entry in rd.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            out.push(FsEntryOut {
                name: entry.file_name().to_string_lossy().to_string(),
                kind: kind(&meta),
                size: if meta.is_dir() { 0 } else { meta.len() },
                modified_at: mtime(&meta),
            });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        json(out)
    }));
    v.push(MethodSpec::new("fs.stat", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        match std::fs::metadata(&p) {
            Ok(m) => json(FsStatOut { kind: kind(&m), size: if m.is_dir() { 0 } else { m.len() }, modified_at: mtime(&m) }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
            Err(e) => Err(CoreError::io(&p, e)),
        }
    }));
    v.push(MethodSpec::new("fs.remove", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, scope) = resolve(env, c)?;
        if scope != FsScopeName::Absolute && path_param(c)?.split(['/', '\\']).all(|s| s.is_empty() || s == ".") {
            return Err(CoreError::invalid_input("fs.remove: refusing to remove the scope root"));
        }
        let recursive: bool = c.arg_or_default("recursive")?;
        let meta = std::fs::symlink_metadata(&p).map_err(|e| io_err(&p, e))?;
        let res = if meta.is_dir() {
            if recursive {
                std::fs::remove_dir_all(&p)
            } else {
                std::fs::remove_dir(&p)
            }
        } else {
            std::fs::remove_file(&p)
        };
        res.map_err(|e| CoreError::io(&p, e))?;
        Ok(Value::Null)
    }));
    // The checked absolute path (for host-side helpers such as
    // `shell.revealInFileManager`; read permission of the scope).
    v.push(MethodSpec::new("fs.resolve", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        Ok(Value::String(p.display().to_string()))
    }));
    v.push(MethodSpec::new("fs.mkdir", perm(), |env: &HostEnv, c: &HostCall| {
        let (p, _) = resolve(env, c)?;
        ensure_dir(&p)?;
        Ok(Value::Null)
    }));
    v
}

pub(super) fn topics() -> Vec<TopicSpec> {
    vec![TopicSpec::new("fs.watch", PermReq::Fn(fs_perm), |env: &HostEnv, c: &HostCall, sink: Sink| {
        use notify::{RecursiveMode, Watcher};
        let (p, _) = resolve(env, c)?;
        if !p.exists() {
            return Err(CoreError::not_found(format!("{} does not exist", p.display())));
        }
        let base = p.clone();
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            let Ok(ev) = res else { return };
            let paths: Vec<String> = ev
                .paths
                .iter()
                .map(|x| x.strip_prefix(&base).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default())
                .collect();
            if !paths.is_empty() {
                sink(serde_json::json!({ "paths": paths }));
            }
        })
        .map_err(|e| CoreError::internal(format!("fs.watch: {e}")))?;
        watcher
            .watch(&p, RecursiveMode::Recursive)
            .map_err(|e| CoreError::internal(format!("fs.watch {}: {e}", p.display())))?;
        Ok(SubscriptionGuard::new(watcher))
    })]
}

#[cfg(test)]
mod range_tests {
    use super::*;

    fn file(content: &[u8]) -> (tempfile::TempDir, PathBuf) {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("log.jsonl");
        std::fs::write(&p, content).unwrap();
        (d, p)
    }

    #[test]
    fn lines_mode_returns_only_complete_lines_and_resumes() {
        let (_d, p) = file(b"one\ntwo\nthr");
        let r = read_range(&p, 0, 1024, true).unwrap();
        assert_eq!((r.text.as_str(), r.next_offset, r.size, r.eof, r.truncated), ("one\ntwo\n", 8, 11, true, false));
        // Nothing new until the partial line completes.
        let r2 = read_range(&p, r.next_offset, 1024, true).unwrap();
        assert_eq!((r2.text.as_str(), r2.next_offset, r2.eof), ("", 8, true));
        std::fs::write(&p, b"one\ntwo\nthree\nfo").unwrap();
        let r3 = read_range(&p, 8, 1024, true).unwrap();
        assert_eq!((r3.text.as_str(), r3.next_offset), ("three\n", 14));
    }

    #[test]
    fn small_chunks_page_through_the_file() {
        let (_d, p) = file(b"aa\nbb\ncc\n");
        let mut off = 0;
        let mut seen = String::new();
        loop {
            let r = read_range(&p, off, 4, true).unwrap();
            seen.push_str(&r.text);
            off = r.next_offset;
            if r.eof {
                break;
            }
        }
        assert_eq!(seen, "aa\nbb\ncc\n");
    }

    #[test]
    fn a_line_longer_than_max_is_returned_whole() {
        let long = "x".repeat(10_000);
        let (_d, p) = file(format!("{long}\nend\n").as_bytes());
        let r = read_range(&p, 0, 100, true).unwrap();
        assert_eq!(r.text.len(), 10_001);
        assert!(!r.eof);
        let r2 = read_range(&p, r.next_offset, 100, true).unwrap();
        assert_eq!((r2.text.as_str(), r2.eof), ("end\n", true));
    }

    #[test]
    fn truncated_when_offset_is_past_the_end() {
        let (_d, p) = file(b"abc\n");
        let r = read_range(&p, 100, 10, true).unwrap();
        assert!(r.truncated && r.text.is_empty() && r.size == 4);
    }

    #[test]
    fn byte_mode_does_not_split_utf8() {
        let (_d, p) = file("aé".as_bytes()); // 61 C3 A9
        let r = read_range(&p, 0, 2, false).unwrap();
        assert_eq!((r.text.as_str(), r.next_offset, r.eof), ("a", 1, false));
        let r2 = read_range(&p, 1, 10, false).unwrap();
        assert_eq!((r2.text.as_str(), r2.eof), ("é", true));
    }

    #[test]
    fn tail_starts_at_a_line_start() {
        let (_d, p) = file(b"first line\nsecond\nthird\n");
        let r = read_tail(&p, 10, true).unwrap();
        assert_eq!((r.text.as_str(), r.next_offset, r.eof), ("third\n", 24, true));
        let all = read_tail(&p, 1000, true).unwrap();
        assert_eq!((all.text.as_str(), all.offset), ("first line\nsecond\nthird\n", 0));
        // Window inside one long last line: that line from its start.
        let (_d2, p2) = file(format!("a\n{}\n", "y".repeat(50)).as_bytes());
        let r2 = read_tail(&p2, 10, true).unwrap();
        assert_eq!((r2.offset, r2.text.len()), (2, 51));
        // Partial last line is left out.
        let (_d3, p3) = file(b"a\nb\npart");
        assert_eq!(read_tail(&p3, 100, true).unwrap().text, "a\nb\n");
    }
}
