//! `agentContext.*` (plugin-system.md §9.3, API 1.9): a plugin reads and flips **its own**
//! context modules (for a project or for all projects) and re-syncs its skills, e.g. after it
//! moved the pin of an outside skill source (`refSetting`). API 1.10: `setSkill` switches one of
//! its skills off (or on again) within modules that are on. No permission: only the plugin's own
//! modules and skills, which its manifest declares.

use super::AppExtension;
use crate::commands::agents::{context_registry, global_targets, open_store};
use quadflow_core::context::plugin_state::{owns_module, owns_skill, plugin_state};
use quadflow_core::context::{global, writer, ContextRegistry};
use quadflow_core::domains::project_config;
use quadflow_core::plugins::host::{HostCall, HostEnv, MethodSpec, PermReq};
use quadflow_core::CoreError;
use serde_json::Value;

fn state(env: &HostEnv, c: &HostCall, reg: &ContextRegistry) -> Result<Value, CoreError> {
    let root = env.project_root(c)?;
    let store = open_store(&env.core, &root.to_string_lossy())?;
    let ac = project_config::read(&store)?.agent_context;
    serde_json::to_value(plugin_state(reg, &ac, &c.plugin.id)).map_err(|e| CoreError::internal(e.to_string()))
}

/// A failed download of one of the plugin's own sources, as an error.
fn own_source_error(c: &HostCall, issues: &[quadflow_core::context::sources::SkillSourceIssue]) -> Result<(), CoreError> {
    match issues.iter().find(|i| i.plugin_id == c.plugin.id) {
        None => Ok(()),
        Some(i) => Err(CoreError::external(format!("{}: could not download the skills ({}). Check the connection and try again.", i.title, i.message))
            .with_details(serde_json::json!({ "skillSource": i.source }))),
    }
}

pub(super) fn methods(ext: &AppExtension) -> Vec<MethodSpec> {
    let mut v = Vec::new();

    let app = ext.app.clone();
    v.push(MethodSpec::new("agentContext.state", PermReq::None, move |env: &HostEnv, c: &HostCall| {
        let reg = context_registry(&app, &env.core);
        state(env, c, &reg)
    }));

    let app = ext.app.clone();
    v.push(MethodSpec::new("agentContext.setModule", PermReq::None, move |env: &HostEnv, c: &HostCall| {
        let module: String = c.arg("module")?;
        let enabled: bool = c.arg("enabled")?;
        let all_projects: bool = c.opt("allProjects")?.unwrap_or(false);
        let reg = context_registry(&app, &env.core);
        if !owns_module(&reg, &c.plugin.id, &module) {
            return Err(CoreError::permission_denied(format!("plugin {:?} may only switch its own context modules, not {module:?}", c.plugin.id)));
        }
        let root = env.project_root(c)?;
        let store = open_store(&env.core, &root.to_string_lossy())?;
        let actor = c.actor();
        if all_projects {
            global::set_global_module(&*env.core.app_db()?, &reg, &global_targets(&app, &env.core), &module, enabled)?;
            writer::sync(&store, &context_registry(&app, &env.core), &actor, false)?;
        } else if enabled {
            writer::enable_module(&store, &reg, &actor, &module)?;
        } else {
            writer::disable_module(&store, &reg, &actor, &module)?;
        }
        state(env, c, &context_registry(&app, &env.core))
    }));

    let app = ext.app.clone();
    v.push(MethodSpec::new("agentContext.setSkill", PermReq::None, move |env: &HostEnv, c: &HostCall| {
        let skill: String = c.arg("skill")?;
        let enabled: bool = c.arg("enabled")?;
        let all_projects: bool = c.opt("allProjects")?.unwrap_or(false);
        let reg = context_registry(&app, &env.core);
        if !owns_skill(&reg, &c.plugin.id, &skill) {
            return Err(CoreError::permission_denied(format!("plugin {:?} may only switch its own skills, not {skill:?}", c.plugin.id)));
        }
        let root = env.project_root(c)?;
        let store = open_store(&env.core, &root.to_string_lossy())?;
        if all_projects {
            let g = global::set_global_skill(&*env.core.app_db()?, &reg, &global_targets(&app, &env.core), &skill, enabled)?;
            own_source_error(c, &g.source_errors)?;
            let r = writer::sync(&store, &context_registry(&app, &env.core), &c.actor(), false)?;
            own_source_error(c, &r.source_errors)?;
        } else {
            let r = writer::set_skill(&store, &reg, &c.actor(), &skill, enabled)?;
            own_source_error(c, &r.source_errors)?;
        }
        state(env, c, &context_registry(&app, &env.core))
    }));

    let app = ext.app.clone();
    v.push(MethodSpec::new("agentContext.syncSkills", PermReq::None, move |env: &HostEnv, c: &HostCall| {
        let reg = context_registry(&app, &env.core);
        let g = global::sync_global(&*env.core.app_db()?, &reg, &global_targets(&app, &env.core), false)?;
        own_source_error(c, &g.source_errors)?;
        let root = env.project_root(c)?;
        let store = open_store(&env.core, &root.to_string_lossy())?;
        let r = writer::sync(&store, &reg, &c.actor(), false)?;
        own_source_error(c, &r.source_errors)?;
        state(env, c, &reg)
    }));

    v
}
