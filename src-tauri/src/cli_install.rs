//! Install / uninstall the `quadflow` CLI on the user's PATH.
//!
//! On Windows we ship a single binary that dispatches to the GUI when run
//! with no args and the CLI otherwise. This module manages a per-user PATH
//! entry pointing at the directory that contains that binary so users can
//! invoke `quadflow` from any new terminal.
//!
//! Strategy:
//!   - Read HKCU\Environment\Path (REG_EXPAND_SZ-aware).
//!   - Add or remove the bin directory.
//!   - Write back, then broadcast WM_SETTINGCHANGE so newly-spawned
//!     processes (Explorer, new shells) pick up the change without logout.
//!
//! The per-user hive does NOT need elevation. We never touch the system
//! PATH (HKLM\...\Environment\Path) — that requires admin and would step
//! on multi-user installs.
//!
//! macOS / Linux: not implemented yet. The Tauri bundle there is a `.app`
//! or AppImage; the conventional approach is to drop a shim into
//! /usr/local/bin or ~/.local/bin. Stubbed out below.
//!
//! QuadFlow's OWN terminals and agents do not depend on any of this: at startup
//! [`prepare_terminal_cli`] writes a `quadflow` shim for the running exe into a folder of its
//! own, and every terminal QuadFlow starts gets that folder at the front of PATH
//! ([`terminal_cli_dir`]). So `quadflow` works there right away, always as this build, even
//! before the CLI is installed and right after an update (a running process never sees PATH
//! changes made after it started).
//!
//! The status check never opens a console window: PATH is read from the registry (what a new
//! terminal gets, not this process's PATH from when QuadFlow started) and `--version` only
//! runs, hidden, when another QuadFlow's `quadflow` is the one on PATH.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// `CREATE_NO_WINDOW`: a console child of the GUI app must not flash a window.
#[cfg(windows)]
fn hide_window(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000);
}
#[cfg(not(windows))]
fn hide_window(_cmd: &mut std::process::Command) {}

// ---- quadflow in QuadFlow's own terminals ----

static TERMINAL_CLI_DIR: OnceLock<PathBuf> = OnceLock::new();

/// The folder with this build's `quadflow` shim, for the PATH of QuadFlow's terminals.
pub fn terminal_cli_dir() -> Option<&'static Path> {
    TERMINAL_CLI_DIR.get().map(PathBuf::as_path)
}

/// Write `quadflow` shims for the running exe into `<base>/<id of this exe>/` and remember the
/// folder for terminals. One folder per exe, so a dev build and an installed QuadFlow sharing a
/// data folder never point each other's terminals at the wrong binary.
pub fn prepare_terminal_cli(base: &Path) {
    let Ok((exe, _)) = current_exe_dir() else { return };
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in exe.to_string_lossy().to_lowercase().bytes() {
        h = (h ^ b as u64).wrapping_mul(0x100_0000_01b3);
    }
    let dir = base.join(format!("{h:016x}"));
    match std::fs::create_dir_all(&dir).map_err(|e| e.to_string()).and_then(|_| write_shims(&dir, &exe)) {
        Ok(()) => {
            let _ = TERMINAL_CLI_DIR.set(dir);
        }
        Err(e) => log::warn!("cli: could not prepare quadflow for terminals: {e}"),
    }
}

#[cfg(windows)]
fn write_shims(dir: &Path, exe: &Path) -> Result<(), String> {
    platform::write_shim(dir, exe).map(|_| ())
}

#[cfg(not(windows))]
fn write_shims(dir: &Path, exe: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let p = dir.join("quadflow");
    let body = format!("#!/usr/bin/env sh\n# Written by QuadFlow for its terminals.\nexec \"{}\" \"$@\"\n", exe.display());
    std::fs::write(&p, body).map_err(|e| format!("write {}: {e}", p.display()))?;
    std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())
}

/// Current state of the CLI-on-PATH installation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliInstallStatus {
    /// Both halves of install are in place: bin dir is on PATH AND the
    /// `quadflow.cmd` (or unix shim) exists in bin_dir.
    pub installed: bool,
    /// Bin dir IS on PATH (subset of `installed`).
    pub bin_on_path: bool,
    /// The shim file (`quadflow.cmd` on Windows, `quadflow` on Unix) exists.
    pub shim_present: bool,
    /// Path to the shim file (for display in the UI).
    pub shim_path: String,
    /// True if `quadflow` actually resolves on PATH right now (regardless of
    /// whether OUR bin_dir is registered — the user may have a different
    /// quadflow on PATH from another install).
    pub on_path: bool,
    /// Resolved exe path (the GUI binary, which is also the CLI entry point).
    pub exe_path: String,
    /// Path that `where quadflow` returns, if any. May differ from exe_path
    /// when there's another `quadflow` higher in PATH.
    pub resolved_exe_on_path: Option<String>,
    /// Directory that would be (or is) added to PATH.
    pub bin_dir: String,
    /// Output of `quadflow --version` from PATH (None if not on PATH or call fails).
    pub version_on_path: Option<String>,
    /// This running app's version (from CARGO_PKG_VERSION at compile time).
    pub app_version: String,
    /// True iff the on-PATH version matches the running app's version.
    pub version_match: bool,
    /// True if the platform supports automatic installation.
    pub supported: bool,
    /// Human-readable note for the UI (e.g. "Restart shells to pick up").
    pub message: Option<String>,
}

/// Where `quadflow` resolves for a NEW terminal. On Windows that is the PATH in the registry
/// (machine, then user) — not this process's PATH, which is frozen at QuadFlow's start — searched
/// like cmd does (`.exe` before `.cmd`). Elsewhere `which`.
#[cfg(windows)]
fn resolve_quadflow_on_path() -> Option<String> {
    for dir in platform::registry_path_dirs() {
        for name in ["quadflow.com", "quadflow.exe", "quadflow.bat", "quadflow.cmd"] {
            let p = Path::new(&dir).join(name);
            if p.is_file() {
                return Some(p.to_string_lossy().to_string());
            }
        }
    }
    None
}

#[cfg(not(windows))]
fn resolve_quadflow_on_path() -> Option<String> {
    let out = std::process::Command::new("which").arg("quadflow").output().ok()?;
    if !out.status.success() { return None; }
    let s = String::from_utf8_lossy(&out.stdout);
    s.lines().next().map(|l| l.trim().to_string()).filter(|l| !l.is_empty())
}

/// `--version` of the `quadflow` at `resolved`. When it is this build's own shim the answer is
/// known without running anything; otherwise it runs hidden (no console window).
fn version_on_path(resolved: &str) -> Option<String> {
    if let Ok((exe, dir)) = current_exe_dir() {
        let r = Path::new(resolved);
        let ours = r.parent().is_some_and(|p| p.to_string_lossy().eq_ignore_ascii_case(&dir.to_string_lossy()))
            || std::fs::read_to_string(r).is_ok_and(|body| body.contains(exe.file_name().and_then(|n| n.to_str()).unwrap_or("\0")) && body.contains(&exe.parent().map(|p| p.display().to_string()).unwrap_or_default()));
        if ours {
            return Some(format!("quadflow {APP_VERSION}"));
        }
    }
    let mut cmd = if cfg!(windows) && !resolved.to_ascii_lowercase().ends_with(".exe") {
        let mut c = std::process::Command::new("cmd");
        c.arg("/C").arg(resolved).arg("--version");
        c
    } else {
        let mut c = std::process::Command::new(resolved);
        c.arg("--version");
        c
    };
    hide_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() { return None; }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() { None } else { Some(s) }
}

/// Extract the bare X.Y.Z from `--version` output. clap's default --version
/// emits `quadflow 1.0.0`, but accept anything containing a semver-ish chunk.
fn parse_version(s: &str) -> Option<String> {
    let parts: Vec<&str> = s.split_whitespace().collect();
    for p in parts.iter().rev() {
        let bare: &str = p.split('-').next().unwrap_or(p);
        let segs: Vec<&str> = bare.split('.').collect();
        if segs.len() == 3 && segs.iter().all(|s| s.parse::<u32>().is_ok()) {
            return Some((*p).to_string());
        }
    }
    None
}

/// App version baked in at compile time.
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Decorate a platform `status()` with version + on-PATH info.
fn enrich_with_version(mut s: CliInstallStatus) -> CliInstallStatus {
    let resolved = resolve_quadflow_on_path();
    let on_path = resolved.is_some();
    let raw_version = resolved.as_deref().and_then(version_on_path);
    let bare_version = raw_version.as_deref().and_then(parse_version);
    let version_match = bare_version.as_deref() == Some(APP_VERSION);
    s.on_path = on_path;
    s.resolved_exe_on_path = resolved;
    s.version_on_path = raw_version;
    s.app_version = APP_VERSION.to_string();
    s.version_match = version_match;
    s
}

fn current_exe_dir() -> Result<(PathBuf, PathBuf), String> {
    let exe = std::env::current_exe().map_err(|e| format!("current_exe failed: {}", e))?;
    let dir = exe
        .parent()
        .ok_or_else(|| "exe has no parent directory".to_string())?
        .to_path_buf();
    Ok((exe, dir))
}

#[cfg(windows)]
mod platform {
    use super::*;
    use winreg::enums::*;
    use winreg::types::FromRegValue;
    use winreg::{RegKey, RegValue};

    /// Read HKCU\Environment\Path preserving its original type (REG_SZ vs
    /// REG_EXPAND_SZ). Returns ("", REG_EXPAND_SZ) if the value is missing.
    fn read_user_path() -> Result<(String, RegType), String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let env = hkcu
            .open_subkey_with_flags("Environment", KEY_READ)
            .map_err(|e| format!("open HKCU\\Environment: {}", e))?;
        match env.get_raw_value("Path") {
            Ok(rv) => {
                let s = String::from_reg_value(&rv).map_err(|e| format!("decode Path: {}", e))?;
                let vt = rv.vtype.clone();
                Ok((s, vt))
            }
            Err(_) => Ok((String::new(), RegType::REG_EXPAND_SZ)),
        }
    }

    fn write_user_path(value: &str, vtype: RegType) -> Result<(), String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (env, _) = hkcu
            .create_subkey("Environment")
            .map_err(|e| format!("open/create HKCU\\Environment: {}", e))?;
        // Re-encode as UTF-16LE the way Windows expects.
        let utf16: Vec<u8> = value
            .encode_utf16()
            .chain(std::iter::once(0))
            .flat_map(|w| w.to_le_bytes())
            .collect();
        // Preserve REG_SZ vs REG_EXPAND_SZ; coerce anything weird to EXPAND_SZ
        // since PATH typically wants %VAR% expansion.
        let preserved = match vtype {
            RegType::REG_SZ => RegType::REG_SZ,
            _ => RegType::REG_EXPAND_SZ,
        };
        let rv = RegValue {
            bytes: utf16,
            vtype: preserved,
        };
        env.set_raw_value("Path", &rv)
            .map_err(|e| format!("write HKCU\\Environment\\Path: {}", e))
    }

    /// Tell every top-level window that the environment changed so newly
    /// spawned processes (new cmd/PowerShell tabs, Explorer file dialogs)
    /// see the updated PATH without requiring logout. Existing processes
    /// keep their old environment block — that's a Windows constant, not
    /// something we can fix.
    fn broadcast_env_change() {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
        };
        let env: Vec<u16> = "Environment\0".encode_utf16().collect();
        unsafe {
            let _ = SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_SETTINGCHANGE,
                WPARAM(0),
                LPARAM(env.as_ptr() as isize),
                SMTO_ABORTIFHUNG,
                5000,
                None,
            );
        }
        // Drop env after the call so the buffer outlives SendMessage.
        let _ = env;
        // PCWSTR is unused here but keeps the import linked on minimal feature sets.
        let _: Option<PCWSTR> = None;
    }

    /// The PATH a new process gets: machine PATH then user PATH from the registry, with
    /// `%VAR%` expanded.
    pub(super) fn registry_path_dirs() -> Vec<String> {
        let machine = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey_with_flags("SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", KEY_READ)
            .ok()
            .and_then(|k| k.get_value::<String, _>("Path").ok())
            .unwrap_or_default();
        let user = read_user_path().map(|(s, _)| s).unwrap_or_default();
        split_path(&format!("{machine};{user}")).into_iter().map(|d| expand_vars(&d)).collect()
    }

    /// `%NAME%` → its value (left as is when unset).
    fn expand_vars(s: &str) -> String {
        let mut out = String::new();
        let mut rest = s;
        while let Some(a) = rest.find('%') {
            out.push_str(&rest[..a]);
            let after = &rest[a + 1..];
            match after.find('%') {
                Some(b) => {
                    let name = &after[..b];
                    match std::env::var(name) {
                        Ok(v) if !name.is_empty() => out.push_str(&v),
                        _ => { out.push('%'); out.push_str(name); out.push('%'); }
                    }
                    rest = &after[b + 1..];
                }
                None => { out.push('%'); rest = after; }
            }
        }
        out.push_str(rest);
        out
    }

    fn split_path(s: &str) -> Vec<String> {
        s.split(';')
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect()
    }

    fn paths_equal(a: &str, b: &str) -> bool {
        // Windows paths are case-insensitive and tolerant of trailing slashes.
        let norm = |p: &str| {
            p.trim_end_matches(['\\', '/'])
                .to_ascii_lowercase()
                .replace('/', "\\")
        };
        norm(a) == norm(b)
    }

    pub fn status() -> Result<CliInstallStatus, String> {
        let (exe, dir) = current_exe_dir()?;
        let dir_str = dir.to_string_lossy().to_string();
        let (current, _) = read_user_path()?;
        let bin_on_path = split_path(&current).iter().any(|p| paths_equal(p, &dir_str));
        let cmd_shim = dir.join("quadflow.cmd");
        let sh_shim = dir.join("quadflow");
        let shim_present = cmd_shim.exists() && sh_shim.exists();
        // For display, prefer the .cmd path (the primary on Windows); if
        // somehow only the sh shim exists, show that instead.
        let shim_path = if cmd_shim.exists() { cmd_shim } else { sh_shim }
            .to_string_lossy().to_string();
        Ok(CliInstallStatus {
            installed: bin_on_path && shim_present,
            bin_on_path,
            shim_present,
            shim_path,
            on_path: false,                  // filled by enrich_with_version
            exe_path: exe.to_string_lossy().to_string(),
            resolved_exe_on_path: None,      // filled by enrich_with_version
            bin_dir: dir_str,
            version_on_path: None,           // filled by enrich_with_version
            app_version: String::new(),      // filled by enrich_with_version
            version_match: false,            // filled by enrich_with_version
            supported: true,
            message: None,
        })
    }

    /// Write `quadflow.cmd` (cmd/PowerShell) AND `quadflow` (sh script
    /// for Git Bash / MSYS / WSL / Cygwin) shims that both call the actual
    /// app exe. cmd/PowerShell find `.cmd` via PATHEXT; sh-style shells
    /// look for an extensionless executable in PATH and won't auto-run
    /// `.cmd` files — they need the no-extension shim.
    /// Returns the .cmd path (primary, for display).
    pub(super) fn write_shim(bin_dir: &std::path::Path, exe_path: &std::path::Path) -> Result<std::path::PathBuf, String> {
        let cmd_shim = bin_dir.join("quadflow.cmd");
        let sh_shim = bin_dir.join("quadflow");
        let exe_str = exe_path.display().to_string();
        // Forward slashes work in both cmd and bash on Windows when the
        // path is quoted. Git Bash / MSYS will pass the Windows path
        // through to CreateProcess as-is.
        let exe_fwd = exe_str.replace('\\', "/");

        // .cmd body — relative to its own location if exe is a sibling.
        let cmd_body = if exe_path.parent() == Some(bin_dir) {
            let exe_name = exe_path.file_name().and_then(|n| n.to_str()).unwrap_or("quadflow-tauri.exe");
            format!("@echo off\r\n\"%~dp0{exe_name}\" %*\r\n")
        } else {
            format!("@echo off\r\n\"{exe_str}\" %*\r\n")
        };
        std::fs::write(&cmd_shim, cmd_body)
            .map_err(|e| format!("write {}: {}", cmd_shim.display(), e))?;

        // sh body. exec replaces the shell process so signals + exit codes
        // pass through cleanly. Quoting the path handles spaces (the user's
        // dir contains "Quads Lab").
        let sh_body = format!(
            "#!/usr/bin/env sh\n\
             # Auto-generated by QuadFlow CLI install. Do not edit.\n\
             exec \"{exe_fwd}\" \"$@\"\n"
        );
        std::fs::write(&sh_shim, sh_body)
            .map_err(|e| format!("write {}: {}", sh_shim.display(), e))?;

        // Mark the sh script executable. On NTFS this is a no-op (Git Bash
        // doesn't honor +x bits) — but the shim still runs because Git
        // Bash will execute any extensionless file via /bin/sh if the
        // shebang says so. Leave the call out to avoid Windows-only API.

        Ok(cmd_shim)
    }

    fn remove_shim(bin_dir: &std::path::Path) {
        for name in &["quadflow.cmd", "quadflow"] {
            let p = bin_dir.join(name);
            if p.exists() { let _ = std::fs::remove_file(p); }
        }
    }

    /// The install folder is on PATH but a shim is missing — an app update replaces the
    /// install folder and drops the shims written next to the exe. Write them again.
    /// Returns whether it repaired anything.
    pub fn repair_shims() -> Result<bool, String> {
        let s = status()?;
        if !s.bin_on_path || s.shim_present {
            return Ok(false);
        }
        let (exe, dir) = current_exe_dir()?;
        write_shim(&dir, &exe)?;
        Ok(true)
    }

    pub fn install() -> Result<CliInstallStatus, String> {
        let (exe, dir) = current_exe_dir()?;
        let dir_str = dir.to_string_lossy().to_string();
        // 1. Drop the shim FIRST. If write fails we error out before
        //    polluting PATH.
        let shim = write_shim(&dir, &exe)?;
        // 2. Add bin_dir to user PATH if not already there.
        let (current, vtype) = read_user_path()?;
        let mut entries = split_path(&current);
        let already = entries.iter().any(|p| paths_equal(p, &dir_str));
        if !already {
            entries.push(dir_str.clone());
            let joined = entries.join(";");
            write_user_path(&joined, vtype)?;
            broadcast_env_change();
        }
        let mut s = status()?;
        s.message = Some(format!(
            "Wrote {shim_name} (+ sh shim for Git Bash/WSL) and added bin dir to PATH. \
             Open a new terminal — works in cmd, PowerShell, AND Git Bash.",
            shim_name = shim.file_name().and_then(|n| n.to_str()).unwrap_or("quadflow.cmd")
        ));
        Ok(s)
    }

    /// Variant of install that REMOVES our bin_dir from PATH if it's
    /// already there (anywhere) and re-adds it at the FRONT, then
    /// rewrites the shims. Use case: user has a published QuadFlow on
    /// PATH and is now testing a dev build — they want the dev build's
    /// `quadflow` to win until they uninstall it. Or vice versa.
    pub fn install_force_priority() -> Result<CliInstallStatus, String> {
        let (exe, dir) = current_exe_dir()?;
        let dir_str = dir.to_string_lossy().to_string();
        let shim = write_shim(&dir, &exe)?;
        let (current, vtype) = read_user_path()?;
        let mut entries: Vec<String> = split_path(&current)
            .into_iter()
            .filter(|p| !paths_equal(p, &dir_str))
            .collect();
        entries.insert(0, dir_str.clone());
        let joined = entries.join(";");
        write_user_path(&joined, vtype)?;
        broadcast_env_change();
        let mut s = status()?;
        s.message = Some(format!(
            "Promoted {} to the FRONT of your user PATH so this build's `quadflow` wins. \
             Open a fresh terminal to confirm.",
            shim.file_name().and_then(|n| n.to_str()).unwrap_or("quadflow.cmd")
        ));
        Ok(s)
    }

    pub fn uninstall() -> Result<CliInstallStatus, String> {
        let (_exe, dir) = current_exe_dir()?;
        let dir_str = dir.to_string_lossy().to_string();
        // 1. Remove the shim — if other apps still need this dir on PATH
        //    (unlikely, it's our build dir, but be safe), this leaves the
        //    PATH entry alone.
        remove_shim(&dir);
        // 2. Remove bin_dir from PATH.
        let (current, vtype) = read_user_path()?;
        let entries = split_path(&current);
        let filtered: Vec<String> = entries
            .into_iter()
            .filter(|p| !paths_equal(p, &dir_str))
            .collect();
        let joined = filtered.join(";");
        write_user_path(&joined, vtype)?;
        broadcast_env_change();
        let mut s = status()?;
        s.message = Some("Removed quadflow.cmd shim and PATH entry.".to_string());
        Ok(s)
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn status() -> Result<CliInstallStatus, String> {
        let (exe, dir) = current_exe_dir()?;
        Ok(CliInstallStatus {
            installed: false,
            bin_on_path: false,
            shim_present: false,
            shim_path: dir.join("quadflow").to_string_lossy().to_string(),
            on_path: false,
            exe_path: exe.to_string_lossy().to_string(),
            resolved_exe_on_path: None,
            bin_dir: dir.to_string_lossy().to_string(),
            version_on_path: None,
            app_version: String::new(),
            version_match: false,
            supported: false,
            message: Some(
                "Automatic PATH install is Windows-only for now. Add the bin directory to your shell rc manually."
                    .to_string(),
            ),
        })
    }

    pub fn repair_shims() -> Result<bool, String> {
        Ok(false)
    }

    pub fn install() -> Result<CliInstallStatus, String> {
        Err("Automatic PATH install is not supported on this platform yet.".to_string())
    }

    pub fn install_force_priority() -> Result<CliInstallStatus, String> {
        Err("Automatic PATH install is not supported on this platform yet.".to_string())
    }

    pub fn uninstall() -> Result<CliInstallStatus, String> {
        Err("Automatic PATH install is not supported on this platform yet.".to_string())
    }
}

/// At startup, off the main thread: put back the `quadflow` shims an update removed while the
/// install folder is still on PATH (the CLI was installed; the update must not uninstall it).
pub fn spawn_shim_repair() {
    std::thread::spawn(|| match platform::repair_shims() {
        Ok(true) => log::info!("cli: wrote the quadflow shims again (removed by an update)"),
        Ok(false) => {}
        Err(e) => log::warn!("cli: could not repair the quadflow shims: {e}"),
    });
}

/// These touch PATH / the registry and run `quadflow --version`: keep them off
/// the main thread (sync commands block all IPC while they run).
async fn off_main<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| format!("task failed: {e}"))?
}

#[tauri::command]
pub async fn cli_install_status() -> Result<CliInstallStatus, String> {
    off_main(|| platform::status().map(enrich_with_version)).await
}

#[tauri::command]
pub async fn cli_install_to_path() -> Result<CliInstallStatus, String> {
    off_main(|| platform::install().map(enrich_with_version)).await
}

/// Same as install but PROMOTES our bin_dir to the front of PATH so this
/// build's `quadflow` shadows whichever was previously resolving. Use to
/// switch between dev / prod / multiple side-by-side QuadFlow installs.
#[tauri::command]
pub async fn cli_switch_to_this_build() -> Result<CliInstallStatus, String> {
    off_main(|| platform::install_force_priority().map(enrich_with_version)).await
}

#[tauri::command]
pub async fn cli_uninstall_from_path() -> Result<CliInstallStatus, String> {
    off_main(|| platform::uninstall().map(enrich_with_version)).await
}
