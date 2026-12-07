//! Sidecar of the Code Quality plugin (docs/plugins/sidecars.md).
//!
//! `scan {root}` counts the project with tokei (https://github.com/XAMPPRocky/tokei) — 250+
//! languages, nested/inline comments, code embedded in Markdown/HTML, every `.gitignore`
//! honoured, parallel — and adds complexity, test lines, categories and the dependency
//! manifests the UI reads for the "Built with" view.
//!
//! stdout is the protocol channel: log with `eprintln!` or `host.log`.

use std::path::PathBuf;

use quadflow_sidecar::{RpcError, Server, Value};

mod categories;
mod complexity;
mod scan;

fn main() -> std::io::Result<()> {
    eprintln!("code-quality-sidecar {} starting (pid {})", env!("CARGO_PKG_VERSION"), std::process::id());
    Server::new()
        .on_request("scan", |host, p| {
            let root = p
                .get("root")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| RpcError::invalid_params("root is required"))?;
            let root = PathBuf::from(root);
            if !root.is_dir() {
                return Err(RpcError::invalid_params(format!("{} is not a folder", root.display())));
            }
            let result = scan::scan(&root);
            host.log(
                "info",
                format!("scanned {} in {} ms ({} languages)", root.display(), result.duration_ms, result.languages.len()),
            );
            serde_json::to_value(result).map_err(|e| RpcError::new(e.to_string()))
        })
        .run()
}
