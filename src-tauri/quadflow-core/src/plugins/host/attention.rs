//! `notifications.projectAttention` / `notifications.projectAttentionList` (API 1.11,
//! plugin-system.md §6.6): a plugin's own per-project attention items
//! (`domains::app::attention`). Core methods, so a CLI-mode sidecar (a command that waits for the
//! user) can set one; the GUI follows them through the `attention` change domain.

use super::{json, HostCall, HostEnv, MethodSpec, PermReq};
use crate::domains::app::attention::{self, ProjectAttentionInput};
use crate::error::Result;
use serde_json::Value;

pub(super) fn methods() -> Vec<MethodSpec> {
    vec![
        // `{ id, item: {title, body?, action?, expiresInMs?, pid?} | null, projectRoot? }`
        MethodSpec::new("notifications.projectAttention", PermReq::None, |env: &HostEnv, c: &HostCall| -> Result<Value> {
            let id: String = c.arg("id")?;
            let item: Option<ProjectAttentionInput> = c.opt("item")?;
            let root = env.project_root(c)?;
            let db = env.core.app_db()?;
            match item {
                Some(input) => json(attention::set(&db, &c.plugin.id, &root, &id, &input)?),
                None => {
                    attention::clear(&db, &c.plugin.id, &root, &id)?;
                    Ok(Value::Null)
                }
            }
        }),
        // The plugin's own live items, in every project.
        MethodSpec::new("notifications.projectAttentionList", PermReq::None, |env: &HostEnv, c: &HostCall| -> Result<Value> {
            let db = env.core.app_db()?;
            json(attention::list(&db, Some(&c.plugin.id))?)
        }),
    ]
}
