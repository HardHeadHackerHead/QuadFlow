//! Context-module registry (plugin-system.md §9.3): the reference docs bundled with core and
//! every active plugin's `agentContextDocs` ([`ContextRegistry::with_plugins`], PL-8), the
//! plugins' `agentSkills` and the agent providers' skill directories ([`super::skills`]). Each
//! module stands alone: a project's context holds only the modules turned on for it, and a
//! module's switch also controls the skills that require it.

use crate::agents::providers::ProviderSet;
use crate::agents::spec::CliPermissionSpec;
use crate::error::CoreError;
use crate::paths::AppPaths;
use crate::plugins::manifest::check_file_in_root;
use crate::plugins::{LoadOptions, PluginRegistry};
use crate::store::AppDb;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::PathBuf;

/// Context-module id of a plugin doc (§9.3).
pub fn plugin_module_id(plugin_id: &str, doc_id: &str) -> String {
    if doc_id == plugin_id {
        plugin_id.to_string()
    } else {
        format!("{plugin_id}.{doc_id}")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextModuleInfo {
    pub id: String,
    pub title: String,
    /// `"core"` or the contributing plugin id.
    pub source: String,
    /// How many known skills need this module (they are written while it and the other modules
    /// they require are on).
    pub skills: u32,
}

/// A plugin's `agentSkills` entry (or a skill of its `agentSkillSources`), resolved.
#[derive(Clone, Debug, PartialEq)]
pub struct SkillSource {
    /// Directory name in the agent's skills dir.
    pub id: String,
    pub plugin_id: String,
    /// Absolute directory holding the skill's `SKILL.md`. For a skill from an outside source it is
    /// in the download cache and may not exist yet ([`super::sources`]).
    pub dir: PathBuf,
    /// Module ids that must all be on.
    pub requires: Vec<String>,
    /// Module ids of which one must be on as well (empty = no such condition).
    pub requires_any: Vec<String>,
    /// [`RemoteSkillSource::key`] of the outside source the skill comes from.
    pub source: Option<String>,
}

impl SkillSource {
    /// A skill shipped in a plugin (tests and `agentSkills`).
    pub fn bundled(id: &str, plugin_id: &str, dir: PathBuf, requires: Vec<String>) -> Self {
        Self { id: id.into(), plugin_id: plugin_id.into(), dir, requires, requires_any: Vec::new(), source: None }
    }

    /// Are the skill's modules on in `on`?
    pub fn wanted_with(&self, on: &BTreeSet<&str>) -> bool {
        self.requires.iter().all(|r| on.contains(r.as_str()))
            && (self.requires_any.is_empty() || self.requires_any.iter().any(|r| on.contains(r.as_str())))
    }

    /// Every module the skill names (`requires` and `requiresAny`).
    pub fn modules(&self) -> impl Iterator<Item = &String> {
        self.requires.iter().chain(&self.requires_any)
    }
}

/// What an agent provider declares about skills and the `quadflow` permission (its
/// `skills` / `cliPermission`, agent-providers.md §7.3).
#[derive(Clone, Debug, PartialEq)]
pub struct AgentSkillTarget {
    pub provider_id: String,
    /// The provider's project context file: the provider takes part in a project when this file
    /// is one of the project's managed context files (`agentContext.files`).
    pub context_file: String,
    /// Project-relative skills directory.
    pub project_dir: Option<String>,
    /// User-wide skills directory template (`{home}/…`).
    pub user_dir: Option<String>,
    pub cli_permission: Option<CliPermissionSpec>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ContextModule {
    pub info: ContextModuleInfo,
    pub markdown: String,
}

#[derive(Clone, Debug, Default)]
pub struct ContextRegistry {
    modules: Vec<ContextModule>,
    /// Modules enabled for all projects (app setting `context/globalModules`). They are written
    /// into the agents' user-wide instruction files, so project regions leave them out.
    global: Vec<String>,
    /// Skills turned off for all projects (app setting `context/disabledSkills`): never written,
    /// whatever modules are on.
    disabled_skills: Vec<String>,
    skills: Vec<SkillSource>,
    /// Ids of every skill a plugin declares, active or not (the one-time cleanup recognises copies
    /// of them, [`super::skills::legacy_skills`]).
    known_skill_ids: BTreeSet<String>,
    agents: Vec<AgentSkillTarget>,
    /// `(module, program)`: programs plugins put on the terminals' PATH while their module is on
    /// (`contributes.terminalEnvironment.programs`, API 1.12).
    programs: Vec<(String, String)>,
    /// Outside skill sources of the active plugins ([`Self::with_sources`]).
    remote: Vec<super::sources::RemoteSkillSource>,
    /// Downloads outside sources; `None` = never (tests, a registry without sources).
    fetcher: Option<super::sources::Fetcher>,
}

/// Docs bundled with core until each domain's plugin contributes its own
/// (`ideas`, `discovery`, `plans`, `issues`, `ship`, `chat`, `missions` and `scripts` moved to
/// `plugins/<id>/docs/agent.md`, MIG-*).
const BUNDLED: &[(&str, &str, &str)] = &[
];

impl ContextRegistry {
    /// Core-bundled docs.
    pub fn builtin() -> Self {
        let mut r = ContextRegistry::default();
        for (id, title, md) in BUNDLED {
            r.add(id, title, "core", md);
        }
        r
    }

    /// Core docs + every active plugin's `agentContextDocs` and `agentSkills` (§9.3) + the active
    /// agent providers' skill directories.
    pub fn with_plugins(plugins: &PluginRegistry) -> Self {
        let mut r = Self::builtin();
        r.add_plugin_docs(plugins);
        r.add_plugin_skills(plugins);
        for p in plugins.active() {
            if let Some(te) = p.manifest.as_ref().and_then(|m| m.contributes.terminal_environment.as_ref()) {
                for program in &te.programs {
                    r.add_program(&plugin_module_id(&p.id, &te.requires), program);
                }
            }
        }
        for e in ProviderSet::from_registry(plugins).list() {
            let s = &e.spec;
            r.add_agent(AgentSkillTarget {
                provider_id: s.id.clone(),
                context_file: s.context_file.clone(),
                project_dir: s.skills.as_ref().and_then(|k| k.project.clone()),
                user_dir: s.skills.as_ref().and_then(|k| k.user.clone()),
                cli_permission: s.cli_permission.clone(),
            });
        }
        r
    }

    /// Load the plugin registry for `paths` and build [`Self::with_plugins`].
    /// Falls back to [`Self::builtin`] (with the reason) when the registry
    /// cannot be loaded, so docs stay available with a broken plugin setup.
    pub fn load(paths: &AppPaths, db: &AppDb, opts: &LoadOptions) -> (Self, Option<CoreError>) {
        match PluginRegistry::load_with(paths, db, opts) {
            Ok(reg) => (
                Self::with_plugins(&reg).with_sources(&reg, &super::sources::cache_root(paths), Some(db), Some(super::sources::Fetcher::http())),
                None,
            ),
            Err(e) => (Self::builtin(), Some(e)),
        }
    }

    /// Add the docs of active plugins. Module id = `<pluginId>` when the doc id
    /// equals the plugin id, else `<pluginId>.<docId>`. A plugin doc replaces a
    /// core-bundled doc of the same id (the domain moved into a plugin). Unreadable files are skipped (logged).
    pub fn add_plugin_docs(&mut self, plugins: &PluginRegistry) {
        for p in plugins.active() {
            let Some(m) = &p.manifest else { continue };
            for d in &m.contributes.agent_context_docs {
                let id = plugin_module_id(&p.id, &d.id);
                let md = match check_file_in_root(&p.root, &d.file)
                    .and_then(|()| std::fs::read_to_string(p.root.join(&d.file)).map_err(|e| e.to_string()))
                {
                    Ok(md) => md,
                    Err(e) => {
                        log::warn!("[context] plugin {:?} doc {:?}: {e}", p.id, d.id);
                        continue;
                    }
                };
                let module = ContextModule {
                    info: ContextModuleInfo { id: id.clone(), title: d.title.clone(), source: p.id.clone(), skills: 0 },
                    markdown: md,
                };
                match self.modules.iter_mut().find(|x| x.info.id == id) {
                    Some(existing) if existing.info.source == "core" => *existing = module,
                    Some(_) => {}
                    None => self.modules.push(module),
                }
            }
        }
        self.count_skills();
    }

    /// Add the `agentSkills` of active plugins (and remember the skill ids of every plugin).
    /// A skill whose file is missing or outside its plugin is skipped (logged); the first plugin
    /// to declare an id wins.
    pub fn add_plugin_skills(&mut self, plugins: &PluginRegistry) {
        for p in plugins.all() {
            if let Some(m) = &p.manifest {
                self.known_skill_ids.extend(m.contributes.agent_skills.iter().map(|s| s.id.clone()));
            }
        }
        for p in plugins.active() {
            let Some(m) = &p.manifest else { continue };
            for sk in &m.contributes.agent_skills {
                if let Err(e) = check_file_in_root(&p.root, &sk.file) {
                    log::warn!("[context] plugin {:?} skill {:?}: {e}", p.id, sk.id);
                    continue;
                }
                let Some(dir) = p.root.join(&sk.file).parent().map(PathBuf::from) else { continue };
                self.add_skill(SkillSource {
                    requires_any: sk.requires_any.clone(),
                    ..SkillSource::bundled(&sk.id, &p.id, dir, sk.required_modules(&p.id))
                });
            }
        }
    }

    /// Register a skill (first registration of an id wins).
    pub fn add_skill(&mut self, skill: SkillSource) {
        if self.skills.iter().any(|s| s.id == skill.id) {
            log::warn!("[context] skill {:?} of {:?} ignored: {:?} declares it too", skill.id, skill.plugin_id, self.skill(&skill.id).map(|s| &s.plugin_id));
            return;
        }
        self.known_skill_ids.insert(skill.id.clone());
        self.skills.push(skill);
        self.count_skills();
    }

    /// Register an agent provider's skill directories (first registration of an id wins).
    pub fn add_agent(&mut self, agent: AgentSkillTarget) {
        if !self.agents.iter().any(|a| a.provider_id == agent.provider_id) {
            self.agents.push(agent);
        }
    }

    fn count_skills(&mut self) {
        for m in &mut self.modules {
            m.info.skills = self.skills.iter().filter(|s| s.modules().any(|r| *r == m.info.id)).count() as u32;
        }
    }

    pub fn skills(&self) -> &[SkillSource] {
        &self.skills
    }

    pub fn skill(&self, id: &str) -> Option<&SkillSource> {
        self.skills.iter().find(|s| s.id == id)
    }

    /// Ids of every skill any installed plugin declares (enabled or not).
    pub fn known_skill_ids(&self) -> &BTreeSet<String> {
        &self.known_skill_ids
    }

    /// Record that `program` is on the terminals' PATH while `module` is on.
    pub fn add_program(&mut self, module: &str, program: &str) {
        let entry = (module.to_string(), program.to_string());
        if !self.programs.contains(&entry) {
            self.programs.push(entry);
        }
    }

    /// `(module, program)` pairs ([`Self::add_program`]).
    pub fn programs(&self) -> &[(String, String)] {
        &self.programs
    }

    pub fn agents(&self) -> &[AgentSkillTarget] {
        &self.agents
    }

    /// Add the `agentSkillSources` of the active plugins: their skills are registered with their
    /// directory in the download cache under `cache_root` ([`super::sources::cache_root`]), at the
    /// pinned commit (the plugin's `refSetting` from `db` when it holds a SHA). `fetcher`
    /// downloads a source when a module that needs it is on ([`super::sources::ensure`]).
    pub fn with_sources(mut self, plugins: &PluginRegistry, cache_root: &std::path::Path, db: Option<&AppDb>, fetcher: Option<super::sources::Fetcher>) -> Self {
        for p in plugins.all() {
            if let Some(m) = &p.manifest {
                for src in &m.contributes.agent_skill_sources {
                    self.known_skill_ids.extend(src.skills.iter().map(|s| s.id.clone()));
                }
            }
        }
        for p in plugins.active() {
            let Some(m) = &p.manifest else { continue };
            for src in &m.contributes.agent_skill_sources {
                let remote = super::sources::RemoteSkillSource::resolve(p, src, cache_root, db);
                for sk in &src.skills {
                    let dir = remote.skill_dir(sk.source_path());
                    self.add_skill(SkillSource {
                        id: sk.id.clone(),
                        plugin_id: p.id.clone(),
                        dir,
                        requires: sk.required_modules(&p.id),
                        requires_any: sk.requires_any.clone(),
                        source: Some(remote.key()),
                    });
                }
                self.remote.push(remote);
            }
        }
        self.fetcher = fetcher;
        self
    }

    /// Register an outside source (tests; plugins go through [`Self::with_sources`]).
    pub fn add_remote(&mut self, remote: super::sources::RemoteSkillSource) {
        self.remote.push(remote);
    }

    /// Set the downloader of outside sources.
    pub fn set_fetcher(&mut self, fetcher: Option<super::sources::Fetcher>) {
        self.fetcher = fetcher;
    }

    pub fn remote_sources(&self) -> &[super::sources::RemoteSkillSource] {
        &self.remote
    }

    pub fn remote_source(&self, key: &str) -> Option<&super::sources::RemoteSkillSource> {
        self.remote.iter().find(|r| r.key() == key)
    }

    pub fn fetcher(&self) -> Option<&super::sources::Fetcher> {
        self.fetcher.as_ref()
    }

    /// Register a module (first registration of an id wins).
    pub fn add(&mut self, id: &str, title: &str, source: &str, markdown: &str) {
        if self.get(id).is_some() {
            return;
        }
        self.modules.push(ContextModule {
            info: ContextModuleInfo { id: id.into(), title: title.into(), source: source.into(), skills: 0 },
            markdown: markdown.to_string(),
        });
        self.count_skills();
    }

    /// Set the globally enabled modules (see [`crate::context::global`]).
    pub fn with_global(mut self, global: Vec<String>) -> Self {
        self.global = global;
        self
    }

    /// Modules enabled for all projects (as stored; may name unknown modules).
    pub fn global(&self) -> &[String] {
        &self.global
    }

    /// Set the skills turned off for all projects (see [`crate::context::global`]).
    pub fn with_disabled_skills(mut self, skills: Vec<String>) -> Self {
        self.disabled_skills = skills;
        self
    }

    /// Skills turned off for all projects (as stored; may name unknown skills).
    pub fn disabled_skills(&self) -> &[String] {
        &self.disabled_skills
    }

    /// Is skill `id` turned off for all projects?
    pub fn is_skill_disabled(&self, id: &str) -> bool {
        self.disabled_skills.iter().any(|s| s == id)
    }

    /// Is `id` enabled for all projects?
    pub fn is_global(&self, id: &str) -> bool {
        self.global.iter().any(|g| g == id)
    }

    pub fn get(&self, id: &str) -> Option<&ContextModule> {
        self.modules.iter().find(|m| m.info.id == id)
    }

    pub fn list(&self) -> &[ContextModule] {
        &self.modules
    }

    /// Ids of every module.
    pub fn ids(&self) -> Vec<&str> {
        self.modules.iter().map(|m| m.info.id.as_str()).collect()
    }
}
