//! `quadflow context …` and `quadflow docs …` (agent-providers.md §7.2, §7.4).

use super::output::Out;
use super::Ctx;
use crate::agents::ProviderSet;
use crate::context::global::{self, GlobalContextSyncReport, GlobalContextTarget};
use crate::context::sources;
use crate::context::skills::SkillsDirReport;
use crate::context::writer::{self, ContextSyncReport};
use crate::context::{ContextModuleInfo, ContextRegistry};
use crate::domains::project_config;
use crate::error::CoreError;
use crate::plugins::cli::{self as plugin_cli, PluginCliCommandInfo};
use crate::store::AppDb;
use clap::Subcommand;
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::Arc;
use serde::Serialize;

#[derive(Subcommand, Debug)]
pub enum ContextAction {
    /// List context modules and whether each is on for this project, for all projects, or both.
    List {
        /// Only the modules on for all projects (works outside a project).
        #[arg(long)]
        global: bool,
    },
    /// Turn a module on: its reference goes into the project's agent context files and its skills
    /// into the agents' skills directories.
    Enable {
        /// Module id (see `quadflow context list`).
        module: String,
        /// For all projects: write it into the agents' user-wide instruction files and skills
        /// directories instead.
        #[arg(long)]
        global: bool,
    },
    /// Turn a module off: its reference and its skills are removed again.
    Disable {
        module: String,
        /// Turn it off for all projects (the user-wide instruction files).
        #[arg(long)]
        global: bool,
    },
    /// Turn every module off for this project.
    Reset,
    /// Manage which context files (e.g. AGENTS.md) carry the managed region.
    Files {
        #[command(subcommand)]
        action: FilesAction,
    },
    /// Rewrite the managed region of every context file and bring the agents' skills in line.
    Sync {
        /// Truncate a dangling start marker instead of failing.
        #[arg(long)]
        repair: bool,
        /// The agents' user-wide instruction files and skills (all-projects modules) instead of the
        /// project's.
        #[arg(long)]
        global: bool,
    },
}

#[derive(Subcommand, Debug)]
pub enum FilesAction {
    List,
    /// Add a project-root file, e.g. `AGENTS.md`.
    Add { name: String },
    Remove { name: String },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ModuleRow {
    #[serde(flatten)]
    info: ContextModuleInfo,
    /// On for this project or for all projects.
    enabled: bool,
    /// On in this project's config (`false` outside a project).
    project: bool,
    /// On for all projects.
    global: bool,
    /// `base`, `project`, `global`, `both` or `null` (off).
    scope: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ListOut {
    modules: Vec<ModuleRow>,
    /// The project's managed context files (empty outside a project / with `--global`).
    files: Vec<String>,
    /// The agents' user-wide instruction files the all-projects modules go to.
    global_files: Vec<GlobalContextTarget>,
}

/// What `context` / `docs` need: the module registry (core + active plugins' docs, plus the
/// all-projects modules), plugin CLI commands, the agent providers and the app DB.
struct Loaded {
    reg: ContextRegistry,
    commands: Vec<PluginCliCommandInfo>,
    providers: ProviderSet,
    db: Option<Arc<AppDb>>,
}

/// Core + active plugins' context modules (plugin-system.md §9.3) and the
/// plugin CLI commands. A broken plugin setup degrades to the core modules
/// with a warning on stderr.
fn load(ctx: &Ctx, out: &mut Out) -> Loaded {
    match plugin_cli::load_registry(ctx) {
        Ok((paths, db, plugins)) => {
            let globals = global::global_modules(&db).unwrap_or_else(|e| {
                let _ = writeln!(out.io.stderr, "warning: all-projects context modules are unavailable: {}", e.message);
                Vec::new()
            });
            Loaded {
                reg: ContextRegistry::with_plugins(&plugins)
                    .with_sources(&plugins, &sources::cache_root(&paths), Some(&db), Some(sources::Fetcher::http()))
                    .with_global(globals)
                    .with_disabled_skills(global::disabled_skills(&db).unwrap_or_default()),
                commands: plugin_cli::commands(&plugins),
                providers: ProviderSet::from_registry(&plugins),
                db: Some(db),
            }
        }
        Err(e) => {
            let _ = writeln!(out.io.stderr, "warning: plugin context docs are unavailable: {}", e.message);
            Loaded { reg: ContextRegistry::builtin(), commands: Vec::new(), providers: ProviderSet::default(), db: None }
        }
    }
}

/// The user-wide files of the providers, with `QUADFLOW_HOME_DIR` as the home override.
fn global_targets(ctx: &Ctx, providers: &ProviderSet) -> Vec<GlobalContextTarget> {
    let env = global::process_env(ctx.env.var(global::ENV_HOME_DIR).map(PathBuf::from));
    global::targets(providers, &env)
}

fn human_sync(w: &mut dyn std::io::Write, r: &ContextSyncReport) -> std::io::Result<()> {
    if r.files.is_empty() {
        writeln!(w, "No context files configured; add one with `quadflow context files add <NAME>.md`.")?;
    }
    for f in &r.files {
        let what = if f.created { "created" } else if f.changed { "updated" } else { "unchanged" };
        writeln!(w, "  {what:>9}  {}", f.file)?;
    }
    human_skills(w, &r.skills)?;
    for p in &r.permissions {
        writeln!(w, "  {:>9}  {} in {}", if p.added { "added" } else { "removed" }, p.rule, p.file)?;
    }
    for m in &r.unknown_modules {
        writeln!(w, "  warning: module {m:?} is enabled but not available (plugin disabled?)")?;
    }
    human_source_errors(w, &r.source_errors)
}

fn human_skills(w: &mut dyn std::io::Write, reports: &[SkillsDirReport]) -> std::io::Result<()> {
    for r in reports {
        if let Some(why) = &r.skipped {
            writeln!(w, "  {:>9}  {} ({why})", "skipped", r.dir)?;
            continue;
        }
        for (what, list) in [
            ("written", &r.written),
            ("updated", &r.updated),
            ("removed", &r.removed),
            ("adopted", &r.adopted),
            ("kept", &r.edited),
            ("conflict", &r.conflicts),
            ("waiting", &r.unavailable),
        ] {
            if !list.is_empty() {
                writeln!(w, "  {what:>9}  {}: {}", r.dir, list.join(", "))?;
            }
        }
        if !r.edited.is_empty() {
            writeln!(w, "             (kept: edited since QuadFlow wrote them)")?;
        }
        if !r.conflicts.is_empty() {
            writeln!(w, "             (conflict: a skill of that name QuadFlow did not write is in the way)")?;
        }
        if !r.unavailable.is_empty() {
            writeln!(w, "             (waiting: their outside source is not downloaded; left as they are)")?;
        }
    }
    Ok(())
}

fn human_source_errors(w: &mut dyn std::io::Write, issues: &[sources::SkillSourceIssue]) -> std::io::Result<()> {
    for i in issues {
        writeln!(w, "  warning: {} ({}) could not be downloaded: {}", i.title, i.plugin_id, i.message)?;
    }
    Ok(())
}

fn human_global_sync(w: &mut dyn std::io::Write, r: &GlobalContextSyncReport) -> std::io::Result<()> {
    if r.files.is_empty() {
        if r.modules.is_empty() {
            writeln!(w, "No module is on for all projects.")?;
        } else {
            writeln!(w, "No agent declares a user-wide instructions file (contextFiles.user).")?;
        }
    }
    for f in &r.files {
        let what = if let Some(why) = &f.skipped {
            format!("skipped ({why})")
        } else if f.removed {
            "removed from".into()
        } else if f.created {
            "created".into()
        } else if f.changed {
            "updated".into()
        } else {
            "unchanged".into()
        };
        writeln!(w, "  {what:>9}  {}", f.path)?;
    }
    human_skills(w, &r.skills)?;
    for m in &r.unknown_modules {
        writeln!(w, "  warning: module {m:?} is on for all projects but not available (plugin disabled?)")?;
    }
    human_source_errors(w, &r.source_errors)
}

/// After the all-projects set changed: re-render the current project's region and skills (they
/// leave the global modules out), if the command runs inside a project.
fn resync_project(ctx: &Ctx, reg: &ContextRegistry) {
    if let Ok(store) = ctx.project_store() {
        if let Err(e) = writer::sync(&store, reg, &ctx.actor, false) {
            log::warn!("[context] project re-sync: {}", e.message);
        }
    }
}

fn handle_global(ctx: &Ctx, out: &mut Out, l: Loaded, action: ContextAction) -> i32 {
    let Some(db) = l.db.clone() else {
        return out.err(&CoreError::unsupported("the app database (plugin registry) could not be loaded"));
    };
    let targets = global_targets(ctx, &l.providers);
    let on = matches!(action, ContextAction::Enable { .. });
    match action {
        ContextAction::List { .. } => {
            let data = ListOut {
                modules: l
                    .reg
                    .list()
                    .iter()
                    .map(|m| {
                        let g = l.reg.is_global(&m.info.id);
                        ModuleRow { enabled: g, project: false, global: g, scope: g.then_some("global"), info: m.info.clone() }
                    })
                    .collect(),
                files: Vec::new(),
                global_files: targets,
            };
            out.ok(&data, &[], |w| {
                for m in &data.modules {
                    writeln!(w, "  {} {:<10} {}{}", if m.global { "[x]" } else { "[ ]" }, m.info.id, m.info.title, skills_note(&m.info))?;
                }
                human_global_files(w, &data.global_files)
            })
        }
        ContextAction::Enable { module, .. } | ContextAction::Disable { module, .. } => {
            let r = global::set_global_module(&db, &l.reg, &targets, &module, on);
            if r.is_ok() {
                let globals = global::global_modules(&db).unwrap_or_default();
                resync_project(ctx, &l.reg.clone().with_global(globals));
            }
            out.result(r, |w, r| {
                writeln!(w, "{} {module} for all projects.", if on { "Enabled" } else { "Disabled" })?;
                human_global_sync(w, r)
            })
        }
        ContextAction::Sync { repair, .. } => out.result(global::sync_global(&db, &l.reg, &targets, repair), human_global_sync),
        _ => out.err(&CoreError::invalid_input("--global applies to list, enable, disable and sync")),
    }
}

fn human_global_files(w: &mut dyn std::io::Write, files: &[GlobalContextTarget]) -> std::io::Result<()> {
    if files.is_empty() {
        return writeln!(w, "\nNo agent declares a user-wide instructions file.");
    }
    writeln!(w, "\nAll-projects modules go to:")?;
    for f in files {
        let note = if f.available { "" } else { "  (directory missing: skipped)" };
        writeln!(w, "  {:<12} {}{note}", f.display_name, f.path)?;
    }
    Ok(())
}

fn skills_note(m: &ContextModuleInfo) -> String {
    match m.skills {
        0 => String::new(),
        1 => " (+1 skill)".into(),
        n => format!(" (+{n} skills)"),
    }
}

fn is_global(action: &ContextAction) -> bool {
    matches!(
        action,
        ContextAction::List { global: true } | ContextAction::Enable { global: true, .. } | ContextAction::Disable { global: true, .. } | ContextAction::Sync { global: true, .. }
    )
}

pub fn handle(ctx: &Ctx, out: &mut Out, action: ContextAction) -> i32 {
    if is_global(&action) {
        let l = load(ctx, out);
        return handle_global(ctx, out, l, action);
    }
    let store = match ctx.project_store() {
        Ok(s) => s,
        Err(e) => return out.err(&e),
    };
    let l = load(ctx, out);
    let reg = l.reg;
    let actor = &ctx.actor;
    match action {
        ContextAction::List { .. } => {
            let ac = match project_config::read(&store) {
                Ok(c) => c.agent_context,
                Err(e) => return out.err(&e),
            };
            let data = ListOut {
                modules: reg
                    .list()
                    .iter()
                    .map(|m| {
                        let project = ac.modules.contains(&m.info.id);
                        let global = reg.is_global(&m.info.id);
                        let scope = match (project, global) {
                            (true, true) => Some("both"),
                            (true, false) => Some("project"),
                            (false, true) => Some("global"),
                            _ => None,
                        };
                        ModuleRow { enabled: project || global, project, global, scope, info: m.info.clone() }
                    })
                    .collect(),
                files: ac.files.clone(),
                global_files: global_targets(ctx, &l.providers),
            };
            out.ok(&data, &[], |w| {
                for m in &data.modules {
                    let mark = if m.enabled { "[x]" } else { "[ ]" };
                    let scope = match m.scope {
                        Some("global") => "  (all projects)",
                        Some("both") => "  (project + all projects)",
                        _ => "",
                    };
                    writeln!(w, "  {mark} {:<10} {}{}{scope}", m.info.id, m.info.title, skills_note(&m.info))?;
                }
                if data.files.is_empty() {
                    writeln!(w, "\nNo context files configured (`quadflow context files add AGENTS.md`).")
                } else {
                    writeln!(w, "\nContext files: {}", data.files.join(", "))
                }
            })
        }
        ContextAction::Enable { module, .. } => {
            out.result(writer::enable_module(&store, &reg, actor, &module), |w, r| {
                writeln!(w, "Enabled {module}.")?;
                human_sync(w, r)
            })
        }
        ContextAction::Disable { module, .. } => {
            out.result(writer::disable_module(&store, &reg, actor, &module), |w, r| {
                writeln!(w, "Disabled {module}.")?;
                human_sync(w, r)
            })
        }
        ContextAction::Reset => out.result(
            writer::reset_modules(&store, &reg, actor),
            |w, r| {
                writeln!(w, "All context modules disabled.")?;
                human_sync(w, r)
            },
        ),
        ContextAction::Files { action } => match action {
            FilesAction::List => out.result(project_config::read(&store).map(|c| c.agent_context.files), |w, f| {
                for x in f {
                    writeln!(w, "{x}")?;
                }
                Ok(())
            }),
            FilesAction::Add { name } => out.result(
                writer::update_config(&store, &reg, actor, |ac| {
                    writer::validate_file_name(&name)?;
                    if !ac.files.iter().any(|f| f.eq_ignore_ascii_case(&name)) {
                        ac.files.push(name.clone());
                    }
                    Ok(())
                })
                .map(|(_, r)| r),
                human_sync,
            ),
            FilesAction::Remove { name } => out.result(
                writer::update_config(&store, &reg, actor, |ac| {
                    let before = ac.files.len();
                    ac.files.retain(|f| !f.eq_ignore_ascii_case(&name));
                    if before == ac.files.len() {
                        return Err(CoreError::not_found(format!("context file {name:?} is not configured")));
                    }
                    Ok(())
                })
                .map(|(_, r)| r),
                |w, _| writeln!(w, "Removed {name} from the managed context files (the file itself is kept)."),
            ),
        },
        ContextAction::Sync { repair, .. } => out.result(writer::sync(&store, &reg, actor, repair), human_sync),
    }
}

/// `quadflow docs [<module>] [--list]`.
pub fn docs(ctx: &Ctx, out: &mut Out, module: Option<String>, list: bool) -> i32 {
    let Loaded { reg, commands, .. } = load(ctx, out);
    if list {
        let mods: Vec<ContextModuleInfo> = reg.list().iter().map(|m| m.info.clone()).collect();
        return out.ok(&mods, &[], |w| {
            writeln!(w, "Available context modules:")?;
            for m in &mods {
                let from = if m.source == "core" { String::new() } else { format!("  [plugin: {}]", m.source) };
                writeln!(w, "  {:<10} {}{from}", m.id, m.title)?;
            }
            if !commands.is_empty() {
                writeln!(w, "\nPlugin commands:")?;
                for c in &commands {
                    writeln!(w, "  {:<10} {}  [plugin: {}]", c.name, c.summary, c.plugin_id)?;
                }
            }
            Ok(())
        });
    }
    match module {
        Some(m) => match reg.get(&m) {
            Some(doc) => {
                let md = doc.markdown.clone();
                out.ok(&md, &[], |w| write!(w, "{md}"))
            }
            None => out.err(&writer::unknown_module(&reg, &m)),
        },
        None => out.err(&CoreError::invalid_input("usage: quadflow docs <module> | quadflow docs --list")),
    }
}
