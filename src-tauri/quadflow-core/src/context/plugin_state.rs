//! What a plugin sees of its own context modules, skills and skill sources (`agentContext.*`,
//! plugin-system.md §9.3, API 1.9): a plugin with several switches (e.g. one per group of
//! skills) shows and flips them in its own UI.

use super::registry::ContextRegistry;
use super::sources::{self, SkillSourceStatus};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// One of the plugin's context modules.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginContextModule {
    pub id: String,
    pub title: String,
    /// On for the project.
    pub enabled: bool,
    /// On for all projects.
    pub global: bool,
    /// Skills that name this module.
    pub skills: u32,
}

/// One of the plugin's skills.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginContextSkill {
    pub id: String,
    pub requires: Vec<String>,
    pub requires_any: Vec<String>,
    /// `<pluginId>/<sourceId>` of the outside source it comes from.
    pub source: Option<String>,
    /// Its modules are on for the project (or for all projects): the agents get it.
    pub active: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginContextState {
    pub modules: Vec<PluginContextModule>,
    pub skills: Vec<PluginContextSkill>,
    pub sources: Vec<SkillSourceStatus>,
}

/// The state of `plugin_id`'s modules, skills and sources for a project with `modules` on.
pub fn plugin_state(registry: &ContextRegistry, project_modules: &[String], plugin_id: &str) -> PluginContextState {
    let mut on: BTreeSet<&str> = registry.global().iter().map(String::as_str).collect();
    on.extend(project_modules.iter().map(String::as_str));
    PluginContextState {
        modules: registry
            .list()
            .iter()
            .filter(|m| m.info.source == plugin_id)
            .map(|m| PluginContextModule {
                id: m.info.id.clone(),
                title: m.info.title.clone(),
                enabled: project_modules.contains(&m.info.id),
                global: registry.is_global(&m.info.id),
                skills: m.info.skills,
            })
            .collect(),
        skills: registry
            .skills()
            .iter()
            .filter(|s| s.plugin_id == plugin_id)
            .map(|s| PluginContextSkill {
                id: s.id.clone(),
                requires: s.requires.clone(),
                requires_any: s.requires_any.clone(),
                source: s.source.clone(),
                active: s.wanted_with(&on),
            })
            .collect(),
        sources: sources::status(registry, plugin_id),
    }
}

/// Is `module` one of `plugin_id`'s own context modules?
pub fn owns_module(registry: &ContextRegistry, plugin_id: &str, module: &str) -> bool {
    registry.get(module).is_some_and(|m| m.info.source == plugin_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::context::registry::SkillSource;

    #[test]
    fn only_the_plugins_own_and_active_by_modules() {
        let mut reg = ContextRegistry::builtin();
        reg.add("acme.a", "A", "acme", "# A\n");
        reg.add("acme.b", "B", "acme", "# B\n");
        reg.add("issues", "Issues", "issues", "# Issues\n");
        reg.add_skill(SkillSource::bundled("x", "acme", "/x".into(), vec!["acme.a".into(), "issues".into()]));
        reg.add_skill(SkillSource { requires_any: vec!["acme.a".into(), "acme.b".into()], ..SkillSource::bundled("r", "acme", "/r".into(), vec![]) });
        reg.add_skill(SkillSource::bundled("i", "issues", "/i".into(), vec!["issues".into()]));
        let reg = reg.with_global(vec!["issues".into()]);
        let s = plugin_state(&reg, &["acme.b".into()], "acme");
        assert_eq!(s.modules.iter().map(|m| (m.id.as_str(), m.enabled)).collect::<Vec<_>>(), [("acme.a", false), ("acme.b", true)]);
        assert_eq!(s.skills.iter().map(|k| (k.id.as_str(), k.active)).collect::<Vec<_>>(), [("x", false), ("r", true)]);
        let s = plugin_state(&reg, &["acme.a".into()], "acme");
        assert!(s.skills.iter().all(|k| k.active), "issues is on for all projects");
        assert!(owns_module(&reg, "acme", "acme.a") && !owns_module(&reg, "acme", "issues"));
    }
}
