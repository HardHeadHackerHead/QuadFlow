//! What a plugin sees of its own context modules, skills and skill sources (`agentContext.*`,
//! plugin-system.md §9.3, API 1.9): a plugin with several switches (e.g. one per group of
//! skills) shows and flips them in its own UI.

use super::registry::ContextRegistry;
use super::skills;
use super::sources::{self, SkillSourceStatus};
use crate::domains::project_config::AgentContextConfig;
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
    /// Its modules are on for the project (or for all projects) and it is not switched off: the
    /// agents get it.
    pub active: bool,
    /// Switched off for the project (`agentContext.disabledSkills`, API 1.10).
    #[serde(default)]
    pub disabled: bool,
    /// Switched off for all projects (API 1.10).
    #[serde(default)]
    pub disabled_global: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginContextState {
    pub modules: Vec<PluginContextModule>,
    pub skills: Vec<PluginContextSkill>,
    pub sources: Vec<SkillSourceStatus>,
}

/// The state of `plugin_id`'s modules, skills and sources for a project with `ac` (its modules on
/// and skills switched off).
pub fn plugin_state(registry: &ContextRegistry, ac: &AgentContextConfig, plugin_id: &str) -> PluginContextState {
    let project_modules = &ac.modules;
    let active: BTreeSet<&str> = skills::user_skills(registry, registry.global())
        .into_iter()
        .chain(skills::project_skills(registry, project_modules, &ac.disabled_skills))
        .map(|s| s.id.as_str())
        .collect();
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
                active: active.contains(s.id.as_str()),
                disabled: ac.disabled_skills.contains(&s.id),
                disabled_global: registry.is_skill_disabled(&s.id),
            })
            .collect(),
        sources: sources::status(registry, plugin_id),
    }
}

/// Is `skill` one of `plugin_id`'s own skills (`agentSkills` or a skill of its sources)?
pub fn owns_skill(registry: &ContextRegistry, plugin_id: &str, skill: &str) -> bool {
    registry.skill(skill).is_some_and(|s| s.plugin_id == plugin_id)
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
        let s = plugin_state(&reg, &ac(&["acme.b"], &[]), "acme");
        assert_eq!(s.modules.iter().map(|m| (m.id.as_str(), m.enabled)).collect::<Vec<_>>(), [("acme.a", false), ("acme.b", true)]);
        assert_eq!(s.skills.iter().map(|k| (k.id.as_str(), k.active)).collect::<Vec<_>>(), [("x", false), ("r", true)]);
        let s = plugin_state(&reg, &ac(&["acme.a"], &[]), "acme");
        assert!(s.skills.iter().all(|k| k.active), "issues is on for all projects");
        assert!(owns_module(&reg, "acme", "acme.a") && !owns_module(&reg, "acme", "issues"));
        assert!(owns_skill(&reg, "acme", "x") && !owns_skill(&reg, "acme", "i") && !owns_skill(&reg, "acme", "nope"));
    }

    fn ac(modules: &[&str], disabled: &[&str]) -> AgentContextConfig {
        AgentContextConfig {
            modules: modules.iter().map(|s| s.to_string()).collect(),
            disabled_skills: disabled.iter().map(|s| s.to_string()).collect(),
            ..Default::default()
        }
    }

    #[test]
    fn switched_off_skills_are_not_active() {
        let mut reg = ContextRegistry::builtin();
        reg.add("acme.a", "A", "acme", "# A
");
        reg.add("acme.g", "G", "acme", "# G
");
        reg.add_skill(SkillSource::bundled("x", "acme", "/x".into(), vec!["acme.a".into()]));
        reg.add_skill(SkillSource::bundled("y", "acme", "/y".into(), vec!["acme.a".into()]));
        reg.add_skill(SkillSource::bundled("g1", "acme", "/g1".into(), vec!["acme.g".into()]));
        reg.add_skill(SkillSource::bundled("g2", "acme", "/g2".into(), vec!["acme.g".into()]));
        let reg = reg.with_global(vec!["acme.g".into()]).with_disabled_skills(vec!["g2".into()]);
        let s = plugin_state(&reg, &ac(&["acme.a"], &["y"]), "acme");
        let row = |id: &str| s.skills.iter().find(|k| k.id == id).unwrap().clone();
        assert!(row("x").active && !row("x").disabled);
        assert!(!row("y").active && row("y").disabled && !row("y").disabled_global);
        assert!(row("g1").active, "on for all projects");
        assert!(!row("g2").active && row("g2").disabled_global);
    }
}
