//! Agent skills from a pinned outside source (agent-providers.md §7.3, plugin-system.md §9.3).
//!
//! A plugin's `agentSkillSources` entry names a GitHub repository, a pinned commit and the skill
//! folders it takes from it; the plugin ships none of their files. QuadFlow downloads the
//! repository's zip archive at that commit from `codeload.github.com` — only when a context
//! module that needs one of those skills is on ([`ensure`]), never at plugin install — verifies
//! it, and extracts the declared skill folders (minus the source's `exclude` globs) into the cache
//! `<appData>/cache/skill-sources/<pluginId>/<sourceId>/<commit>/`. From then on the cached folders
//! are ordinary skill directories: [`super::skills`] writes, tracks, updates and removes them
//! exactly like bundled skills.
//!
//! Safety:
//! - the plugin must hold `network:codeload.github.com` (declared and granted);
//! - the archive must be a zip of at most [`MAX_ARCHIVE_BYTES`] whose entries all sit in one
//!   top-level folder named `<repo>-<commit>` (and whose comment, when set, is the commit: GitHub
//!   writes it there), so it is the archive of exactly the pinned commit;
//! - every entry is checked before anything is written: no absolute paths, `..`, drive prefixes
//!   or backslashes, no symbolic links or special files, at most [`MAX_ENTRIES`] entries,
//!   [`MAX_FILE_BYTES`] per file and [`MAX_EXTRACTED_BYTES`] in total (declared sizes are not
//!   trusted: copies are capped);
//! - extraction goes to a temporary folder that is renamed into place only when complete, with a
//!   marker file ([`MARKER_FILE`]); nothing from the archive is ever executed.
//!
//! The pin is the manifest's `ref`, or the plugin setting `refSetting` names when it holds a
//! commit SHA, so a plugin moves the pin (after asking the user) without a plugin update. A new
//! pin is downloaded by the next sync, which then updates the unchanged copies in the projects.

use super::registry::{ContextRegistry, SkillSource};
use crate::error::{CoreError, Result};
use crate::plugins::manifest::{is_commit_sha, AgentSkillSource, SKILL_SOURCE_HOST};
use crate::plugins::sources::archive::safe_entry_path;
use crate::plugins::sources::fetch::integrity_error;
use crate::plugins::{LoadedPlugin, Permission};
use crate::store::AppDb;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// Folder of the cache under the app data dir.
pub const CACHE_DIR: &str = "skill-sources";
/// Largest archive accepted (download cap).
pub const MAX_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;
/// Largest total size of the extracted skill folders.
pub const MAX_EXTRACTED_BYTES: u64 = 256 * 1024 * 1024;
/// Largest single file.
pub const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
/// Most entries in the archive.
pub const MAX_ENTRIES: usize = 20_000;
/// Written last into a complete cache folder.
pub const MARKER_FILE: &str = ".quadflow-source.json";
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);

/// The cache root: `<appData>/cache/skill-sources`.
pub fn cache_root(paths: &crate::paths::AppPaths) -> PathBuf {
    paths.cache_dir.join(CACHE_DIR)
}

/// Downloads an archive (the network part, swappable in tests).
pub trait ArchiveFetch: Send + Sync {
    /// GET `url`; at most `max_bytes` (more is an error).
    fn fetch(&self, url: &str, max_bytes: u64) -> Result<Vec<u8>>;
}

/// The downloader a [`ContextRegistry`] uses for outside sources.
#[derive(Clone)]
pub struct Fetcher(pub Arc<dyn ArchiveFetch>);

impl std::fmt::Debug for Fetcher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Fetcher")
    }
}

impl Fetcher {
    /// HTTPS downloads ([`HttpFetch`]).
    pub fn http() -> Self {
        Self(Arc::new(HttpFetch))
    }

    pub fn new(f: impl ArchiveFetch + 'static) -> Self {
        Self(Arc::new(f))
    }
}

/// HTTPS GET with a timeout and a size cap; redirects are followed only within
/// [`SKILL_SOURCE_HOST`].
pub struct HttpFetch;

impl ArchiveFetch for HttpFetch {
    fn fetch(&self, url: &str, max_bytes: u64) -> Result<Vec<u8>> {
        let client = reqwest::blocking::Client::builder()
            .timeout(DOWNLOAD_TIMEOUT)
            .connect_timeout(Duration::from_secs(15))
            .user_agent(concat!("QuadFlow/", env!("CARGO_PKG_VERSION")))
            .redirect(reqwest::redirect::Policy::custom(|a| {
                if a.previous().len() < 5 && a.url().scheme() == "https" && a.url().host_str() == Some(SKILL_SOURCE_HOST) {
                    a.follow()
                } else {
                    a.stop()
                }
            }))
            .build()
            .map_err(|e| CoreError::internal(format!("http client: {e}")))?;
        let resp = client.get(url).send().map_err(|e| CoreError::external(format!("could not download {url}: {e}")))?;
        let status = resp.status();
        if !status.is_success() {
            return Err(CoreError::external(format!("could not download {url}: HTTP {status}")));
        }
        if resp.content_length().is_some_and(|n| n > max_bytes) {
            return Err(integrity_error(format!("{url} is larger than {max_bytes} bytes")));
        }
        let mut buf = Vec::new();
        resp.take(max_bytes + 1)
            .read_to_end(&mut buf)
            .map_err(|e| CoreError::external(format!("could not download {url}: {e}")))?;
        if buf.len() as u64 > max_bytes {
            return Err(integrity_error(format!("{url} is larger than {max_bytes} bytes")));
        }
        Ok(buf)
    }
}

/// An `agentSkillSources` entry of an active plugin, resolved.
#[derive(Clone, Debug, PartialEq)]
pub struct RemoteSkillSource {
    pub plugin_id: String,
    pub id: String,
    pub title: String,
    /// `owner/repo`.
    pub repo: String,
    /// The pin in effect (the setting's commit, else `default_ref`).
    pub git_ref: String,
    /// The manifest's `ref`.
    pub default_ref: String,
    pub ref_setting: Option<String>,
    /// Folder in the repository the skill paths are relative to.
    pub path: Option<String>,
    pub exclude: Vec<String>,
    pub license: Option<String>,
    /// Skill folders to extract (relative to `path`).
    pub skill_paths: Vec<String>,
    /// `<cache root>/<pluginId>/<sourceId>`; the commit's folder is below.
    pub cache_base: PathBuf,
    /// The plugin holds `network:codeload.github.com`.
    pub permitted: bool,
}

impl RemoteSkillSource {
    /// `src` of the plugin `p`, with the pin from its `refSetting` (read from `db`).
    pub fn resolve(p: &LoadedPlugin, src: &AgentSkillSource, cache_root: &Path, db: Option<&AppDb>) -> Self {
        let setting = src.ref_setting.as_ref().and_then(|key| {
            let db = db?;
            let ns = crate::plugins::host::settings_namespace(&p.id);
            crate::domains::app::settings::get_value(db, &ns, key).ok().flatten()
        });
        let needed = Permission::parse(&format!("network:{SKILL_SOURCE_HOST}")).expect("valid permission");
        Self {
            plugin_id: p.id.clone(),
            id: src.id.clone(),
            title: src.title().to_string(),
            repo: src.github.clone(),
            git_ref: effective_ref(&src.git_ref, setting.as_ref().and_then(|v| v.as_str())),
            default_ref: src.git_ref.clone(),
            ref_setting: src.ref_setting.clone(),
            path: src.path.clone(),
            exclude: src.exclude.clone(),
            license: src.license.clone(),
            skill_paths: src.skills.iter().map(|s| s.source_path().trim_matches('/').to_string()).collect(),
            cache_base: cache_root.join(&p.id).join(&src.id),
            permitted: p.granted.iter().any(|g| g.satisfies(&needed)),
        }
    }

    /// `<pluginId>/<sourceId>`.
    pub fn key(&self) -> String {
        format!("{}/{}", self.plugin_id, self.id)
    }

    /// The cache folder of the pinned commit.
    pub fn dir(&self) -> PathBuf {
        self.cache_base.join(&self.git_ref)
    }

    /// Where the skill folder `rel` (relative to `path`) is cached.
    pub fn skill_dir(&self, rel: &str) -> PathBuf {
        let mut d = self.dir();
        for seg in rel.split('/').filter(|s| !s.is_empty() && *s != ".") {
            d.push(seg);
        }
        d
    }

    /// The pinned commit is downloaded completely.
    pub fn is_cached(&self) -> bool {
        self.dir().join(MARKER_FILE).is_file()
    }

    /// The zip archive of the pinned commit.
    pub fn archive_url(&self) -> String {
        format!("https://{SKILL_SOURCE_HOST}/{}/zip/{}", self.repo, self.git_ref)
    }
}

/// The pin in effect: `setting` when it is a commit SHA, else the manifest's `default`.
pub fn effective_ref(default: &str, setting: Option<&str>) -> String {
    match setting.map(str::trim) {
        Some(s) if is_commit_sha(s) => s.to_string(),
        _ => default.to_string(),
    }
}

/// A source that could not be downloaded.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkillSourceIssue {
    /// `<pluginId>/<sourceId>`.
    pub source: String,
    pub plugin_id: String,
    pub title: String,
    pub message: String,
}

/// Contents of [`MARKER_FILE`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Marker {
    repo: String,
    #[serde(rename = "ref")]
    git_ref: String,
    url: String,
    files: usize,
    bytes: u64,
    fetched_at: i64,
}

/// Download and cache `src` at its pin (nothing when already cached).
pub fn download(src: &RemoteSkillSource, fetcher: &Fetcher) -> Result<()> {
    if src.is_cached() {
        return Ok(());
    }
    if !src.permitted {
        return Err(CoreError::permission_denied(format!(
            "plugin {:?} needs permission `network:{SKILL_SOURCE_HOST}` to download {}",
            src.plugin_id, src.title
        )));
    }
    if !is_commit_sha(&src.git_ref) {
        return Err(CoreError::invalid_input(format!("{}: {:?} is not a commit SHA", src.title, src.git_ref)));
    }
    let url = src.archive_url();
    let bytes = fetcher.0.fetch(&url, MAX_ARCHIVE_BYTES)?;
    std::fs::create_dir_all(&src.cache_base).map_err(|e| CoreError::io(&src.cache_base, e))?;
    let tmp = src.cache_base.join(format!(".tmp-{}", uuid::Uuid::new_v4().simple()));
    let res = (|| -> Result<()> {
        let (files, total) = extract(&bytes, src, &tmp)?;
        let marker = Marker {
            repo: src.repo.clone(),
            git_ref: src.git_ref.clone(),
            url: url.clone(),
            files,
            bytes: total,
            fetched_at: crate::time::now_ms(),
        };
        let mut json = serde_json::to_vec_pretty(&marker).map_err(|e| CoreError::internal(e.to_string()))?;
        json.push(b'\n');
        std::fs::write(tmp.join(MARKER_FILE), json).map_err(|e| CoreError::io(&tmp, e))?;
        let dest = src.dir();
        if dest.exists() {
            // An incomplete folder (no marker) from an interrupted run.
            if !dest.join(MARKER_FILE).is_file() {
                std::fs::remove_dir_all(&dest).map_err(|e| CoreError::io(&dest, e))?;
            } else {
                return Ok(());
            }
        }
        if let Err(e) = std::fs::rename(&tmp, &dest) {
            if !dest.join(MARKER_FILE).is_file() {
                return Err(CoreError::io(&dest, e));
            }
        }
        Ok(())
    })();
    if tmp.exists() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    res?;
    prune(src);
    Ok(())
}

/// Remove the cached commits of `src` other than its pin (a moved pin leaves the old one behind).
fn prune(src: &RemoteSkillSource) {
    let Ok(rd) = std::fs::read_dir(&src.cache_base) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if is_commit_sha(&name) && name != src.git_ref {
            if let Err(err) = std::fs::remove_dir_all(e.path()) {
                log::warn!("[context] could not remove the old skill source {}: {err}", e.path().display());
            }
        }
    }
}

fn split(p: &str) -> Vec<&str> {
    p.split('/').filter(|s| !s.is_empty() && *s != ".").collect()
}

/// Validate the archive and extract the skill folders of `src` into `dest`. Returns the number
/// of files and bytes written.
fn extract(bytes: &[u8], src: &RemoteSkillSource, dest: &Path) -> Result<(usize, u64)> {
    let mut ar = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|e| integrity_error(format!("{}: not a valid zip archive: {e}", src.title)))?;
    if ar.len() > MAX_ENTRIES {
        return Err(integrity_error(format!("archive has {} entries (limit {MAX_ENTRIES})", ar.len())));
    }
    let comment = String::from_utf8_lossy(ar.comment()).trim().to_string();
    if !comment.is_empty() && comment != src.git_ref {
        return Err(integrity_error(format!("archive is of commit {comment:?}, not the pinned {}", src.git_ref)));
    }
    let base = src.path.as_deref().map(split).unwrap_or_default();
    let skills: Vec<Vec<&str>> = src.skill_paths.iter().map(|p| split(p)).collect();
    let mut exclude = globset::GlobSetBuilder::new();
    for g in &src.exclude {
        exclude.add(globset::Glob::new(g).map_err(|e| CoreError::invalid_input(format!("exclude glob {g:?}: {e}")))?);
    }
    let exclude = exclude.build().map_err(|e| CoreError::invalid_input(format!("exclude globs: {e}")))?;
    let suffix = format!("-{}", src.git_ref);

    // Validate every entry before writing anything.
    let mut top: Option<String> = None;
    let mut plan: Vec<(usize, PathBuf)> = Vec::new();
    let mut total: u64 = 0;
    let mut names = BTreeSet::new();
    for i in 0..ar.len() {
        let e = ar.by_index_raw(i).map_err(|e| integrity_error(format!("corrupt zip entry: {e}")))?;
        let name = e.name().to_string();
        let rel = safe_entry_path(&name)?;
        if let Some(mode) = e.unix_mode() {
            let kind = mode & 0o170000;
            if kind == 0o120000 {
                return Err(integrity_error(format!("archive entry {name:?} rejected: symbolic link")));
            }
            if kind != 0 && kind != 0o100000 && kind != 0o040000 {
                return Err(integrity_error(format!("archive entry {name:?} rejected: special file")));
            }
        }
        if e.enclosed_name().is_none() {
            return Err(integrity_error(format!("archive entry {name:?} rejected: path escapes the archive root")));
        }
        let segs: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect();
        let first = segs[0].clone();
        match &top {
            None if first.ends_with(&suffix) => top = Some(first),
            None => return Err(integrity_error(format!("archive is not of commit {}: top folder {first:?}", src.git_ref))),
            Some(t) if *t != first => return Err(integrity_error(format!("archive has more than one top folder ({t:?}, {first:?})"))),
            Some(_) => {}
        }
        if e.is_dir() {
            continue;
        }
        // Below the top folder and the source's `path`, inside one of the skill folders.
        let inner: Vec<&str> = segs[1..].iter().map(String::as_str).collect();
        let Some(in_base) = inner.strip_prefix(base.as_slice()) else { continue };
        if !skills.iter().any(|s| !s.is_empty() && in_base.len() > s.len() && in_base.starts_with(s)) {
            continue;
        }
        let rel_in_base = in_base.join("/");
        if exclude.is_match(&rel_in_base) || rel_in_base == MARKER_FILE {
            continue;
        }
        if e.size() > MAX_FILE_BYTES {
            return Err(integrity_error(format!("{rel_in_base} is larger than {MAX_FILE_BYTES} bytes")));
        }
        total = total.saturating_add(e.size());
        if total > MAX_EXTRACTED_BYTES {
            return Err(integrity_error("the skill folders expand beyond the size limit"));
        }
        if !names.insert(rel_in_base.to_ascii_lowercase()) {
            return Err(integrity_error(format!("archive entry {rel_in_base:?} rejected: duplicate entry")));
        }
        let mut out = PathBuf::new();
        for s in in_base {
            out.push(s);
        }
        plan.push((i, out));
    }
    if top.is_none() {
        return Err(integrity_error("archive is empty"));
    }
    for s in &src.skill_paths {
        let p = format!("{}/SKILL.md", split(s).join("/"));
        if !plan.iter().any(|(_, o)| o.to_string_lossy().replace('\\', "/") == p) {
            return Err(CoreError::not_found(format!("{}: the commit {} has no skill {s:?} ({p} is missing)", src.title, &src.git_ref[..12])));
        }
    }
    std::fs::create_dir_all(dest).map_err(|e| CoreError::io(dest, e))?;
    let mut written: u64 = 0;
    for (i, rel) in &plan {
        let target = dest.join(rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| CoreError::io(parent, e))?;
        }
        let mut entry = ar.by_index(*i).map_err(|e| integrity_error(format!("corrupt zip entry: {e}")))?;
        let mut out = std::fs::File::create(&target).map_err(|e| CoreError::io(&target, e))?;
        // Declared sizes can lie: cap the copy.
        let mut limited = (&mut entry).take(MAX_FILE_BYTES + 1);
        let n = std::io::copy(&mut limited, &mut out).map_err(|e| integrity_error(format!("extracting {}: {e}", rel.display())))?;
        out.flush().map_err(|e| CoreError::io(&target, e))?;
        written += n;
        if n > MAX_FILE_BYTES || written > MAX_EXTRACTED_BYTES {
            return Err(integrity_error("the skill folders expand beyond the size limit"));
        }
    }
    Ok((plan.len(), written))
}

/// Download the outside sources the `wanted` skills come from that are not cached yet. Returns
/// one issue per source that failed (the skills of a failed source wait; nothing else does).
pub fn ensure(registry: &ContextRegistry, wanted: &[&SkillSource]) -> Vec<SkillSourceIssue> {
    let mut keys: Vec<&str> = Vec::new();
    for s in wanted {
        if let Some(k) = s.source.as_deref() {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
    }
    let mut issues = Vec::new();
    for k in keys {
        let Some(src) = registry.remote_source(k) else { continue };
        if src.is_cached() {
            continue;
        }
        let res = match registry.fetcher() {
            Some(f) => download(src, f),
            None => Err(CoreError::unsupported("downloading skill sources is not available here")),
        };
        if let Err(e) = res {
            log::warn!("[context] skill source {k}: {}", e.message);
            issues.push(SkillSourceIssue { source: k.to_string(), plugin_id: src.plugin_id.clone(), title: src.title.clone(), message: e.message });
        }
    }
    issues
}

/// [`ensure`] the skills a project with `modules` on (and the skills `disabled` off) gets (its own
/// and the user-wide ones).
pub fn ensure_for_project(registry: &ContextRegistry, modules: &[String], disabled: &[String]) -> Vec<SkillSourceIssue> {
    let mut wanted = super::skills::project_skills(registry, modules, disabled);
    wanted.extend(super::skills::user_skills(registry, registry.global()));
    ensure(registry, &wanted)
}

/// Turning `module` on (for a project with `modules`, or for all projects): download what it
/// needs first, and fail with the reason when a source it needs cannot be downloaded.
/// `disabled`: the project's skills turned off (`agentContext.disabledSkills`).
pub fn ensure_for_enable(registry: &ContextRegistry, modules: &[String], disabled: &[String], module: &str, all_projects: bool) -> Result<()> {
    let mut on: Vec<String> = modules.to_vec();
    on.push(module.to_string());
    let wanted: Vec<&SkillSource> = if all_projects {
        let mut g = registry.global().to_vec();
        g.push(module.to_string());
        super::skills::user_skills(registry, &g)
    } else {
        super::skills::project_skills(registry, &on, disabled)
    };
    let needs: Vec<&SkillSource> = wanted.into_iter().filter(|s| s.modules().any(|m| m == module)).collect();
    match ensure(registry, &needs).into_iter().next() {
        None => Ok(()),
        Some(i) => Err(CoreError::external(format!("{}: could not download the skills ({}). Check the connection and try again.", i.title, i.message))
            .with_details(serde_json::json!({ "skillSource": i.source }))),
    }
}

/// What a plugin's UI shows about one of its sources.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkillSourceStatus {
    pub id: String,
    pub title: String,
    pub repo: String,
    /// The pin in effect.
    #[serde(rename = "ref")]
    pub git_ref: String,
    /// The manifest's pin.
    pub default_ref: String,
    pub ref_setting: Option<String>,
    pub license: Option<String>,
    /// The pinned commit is downloaded.
    pub cached: bool,
    /// The plugin holds `network:codeload.github.com`.
    pub permitted: bool,
    /// The skill ids it provides.
    pub skills: Vec<String>,
}

/// The sources of `plugin_id`.
pub fn status(registry: &ContextRegistry, plugin_id: &str) -> Vec<SkillSourceStatus> {
    registry
        .remote_sources()
        .iter()
        .filter(|r| r.plugin_id == plugin_id)
        .map(|r| {
            let key = r.key();
            SkillSourceStatus {
                id: r.id.clone(),
                title: r.title.clone(),
                repo: r.repo.clone(),
                git_ref: r.git_ref.clone(),
                default_ref: r.default_ref.clone(),
                ref_setting: r.ref_setting.clone(),
                license: r.license.clone(),
                cached: r.is_cached(),
                permitted: r.permitted,
                skills: registry.skills().iter().filter(|s| s.source.as_deref() == Some(key.as_str())).map(|s| s.id.clone()).collect(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::context::writer;
    use crate::model::Actor;
    use crate::testing::TempProject;
    use parking_lot::Mutex;
    use zip::write::SimpleFileOptions;

    const SHA: &str = "953e45f5aeec61c349f92dfc914fbebd571bb684";
    const SHA2: &str = "1111111111111111111111111111111111111111";

    /// Serves fixed archives by URL and counts requests; never touches the network.
    #[derive(Default)]
    pub(crate) struct FakeFetch {
        pub archives: Mutex<std::collections::BTreeMap<String, Vec<u8>>>,
        pub calls: Mutex<Vec<String>>,
        pub offline: Mutex<bool>,
    }

    impl ArchiveFetch for Arc<FakeFetch> {
        fn fetch(&self, url: &str, max: u64) -> Result<Vec<u8>> {
            self.calls.lock().push(url.to_string());
            if *self.offline.lock() {
                return Err(CoreError::external(format!("could not download {url}: offline")));
            }
            let b = self.archives.lock().get(url).cloned().ok_or_else(|| CoreError::external(format!("{url}: HTTP 404")))?;
            if b.len() as u64 > max {
                return Err(integrity_error("too large"));
            }
            Ok(b)
        }
    }

    enum Entry<'a> {
        File(&'a str, &'a [u8]),
        Link(&'a str, &'a str),
    }

    fn zip_of(entries: &[Entry], comment: Option<&str>) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for e in entries {
            match e {
                Entry::File(n, d) => {
                    z.start_file(*n, SimpleFileOptions::default()).unwrap();
                    z.write_all(d).unwrap();
                }
                Entry::Link(n, t) => z.add_symlink(*n, *t, SimpleFileOptions::default()).unwrap(),
            }
        }
        if let Some(c) = comment {
            z.set_comment(c);
        }
        z.finish().unwrap().into_inner()
    }

    /// A GitHub-like archive of `repo-<sha>/skills/…`.
    fn repo_zip(sha: &str, files: &[(&str, &str)]) -> Vec<u8> {
        let names: Vec<(String, &str)> = files.iter().map(|(n, d)| (format!("repo-{sha}/{n}"), *d)).collect();
        let entries: Vec<Entry> = names.iter().map(|(n, d)| Entry::File(n, d.as_bytes())).collect();
        zip_of(&entries, Some(sha))
    }

    fn remote(cache: &Path, sha: &str) -> RemoteSkillSource {
        RemoteSkillSource {
            plugin_id: "acme".into(),
            id: "pack".into(),
            title: "Pack".into(),
            repo: "someone/repo".into(),
            git_ref: sha.into(),
            default_ref: SHA.into(),
            ref_setting: None,
            path: Some("skills".into()),
            exclude: vec!["one/.mcp.json".into()],
            license: Some("MIT".into()),
            skill_paths: vec!["one".into(), "two-src".into()],
            cache_base: cache.join("acme/pack"),
            permitted: true,
        }
    }

    const FILES: &[(&str, &str)] = &[
        ("README.md", "readme"),
        ("skills/one/SKILL.md", "---\nname: one\n---\none\n"),
        ("skills/one/.mcp.json", "{\"mcpServers\":{}}"),
        ("skills/one/scripts/run.sh", "echo hi\n"),
        ("skills/two-src/SKILL.md", "two\n"),
        ("skills/other/SKILL.md", "not declared\n"),
    ];

    struct Fx {
        _cache: tempfile::TempDir,
        reg: ContextRegistry,
        fake: Arc<FakeFetch>,
        p: TempProject,
    }

    fn fx() -> Fx {
        let cache = tempfile::tempdir().unwrap();
        let fake = Arc::new(FakeFetch::default());
        let r = remote(cache.path(), SHA);
        fake.archives.lock().insert(r.archive_url(), repo_zip(SHA, FILES));
        let mut reg = ContextRegistry::builtin();
        reg.add("acme", "Acme", "acme", "# Acme\n");
        reg.add("acme.film", "Film", "acme", "# Film\n");
        reg.add_skill(SkillSource { source: Some(r.key()), ..SkillSource::bundled("one", "acme", r.skill_dir("one"), vec!["acme".into()]) });
        reg.add_skill(SkillSource { source: Some(r.key()), ..SkillSource::bundled("two", "acme", r.skill_dir("two-src"), vec!["acme".into()]) });
        reg.add_skill(SkillSource {
            source: Some(r.key()),
            requires_any: vec!["acme".into(), "acme.film".into()],
            ..SkillSource::bundled("router", "acme", r.skill_dir("one"), vec![])
        });
        reg.add_remote(r);
        reg.set_fetcher(Some(Fetcher::new(fake.clone())));
        reg.add_agent(super::super::registry::AgentSkillTarget {
            provider_id: "agent".into(),
            context_file: "AGENT.md".into(),
            project_dir: Some(".agent/skills".into()),
            user_dir: None,
            cli_permission: None,
        });
        let p = TempProject::new();
        writer::update_config(&p.store, &reg, &Actor::human("t"), |ac| {
            ac.files = vec!["AGENT.md".into()];
            Ok(())
        })
        .unwrap();
        assert!(fake.calls.lock().is_empty(), "nothing is downloaded while no module is on");
        Fx { _cache: cache, reg, fake, p }
    }

    fn proj(f: &Fx) -> PathBuf {
        f.p.store.root().path.join(".agent/skills")
    }

    #[test]
    fn turning_a_module_on_downloads_once_and_writes_the_skills() {
        let f = fx();
        let rep = writer::enable_module(&f.p.store, &f.reg, &Actor::human("t"), "acme").unwrap();
        assert_eq!(f.fake.calls.lock().len(), 1);
        let mut written = rep.skills[0].written.clone();
        written.sort();
        assert_eq!(written, ["one", "router", "two"]);
        let one = proj(&f).join("one");
        assert_eq!(std::fs::read_to_string(one.join("scripts/run.sh")).unwrap(), "echo hi\n");
        assert!(!one.join(".mcp.json").exists(), "excluded files are never written");
        assert!(!proj(&f).join("other").exists(), "undeclared skills of the source are ignored");
        let cached = f.reg.remote_sources()[0].dir();
        assert!(cached.join(MARKER_FILE).is_file() && !cached.join("README.md").exists());
        // Cached: syncing again does not download.
        writer::sync(&f.p.store, &f.reg, &Actor::human("t"), false).unwrap();
        assert_eq!(f.fake.calls.lock().len(), 1);
        // requiresAny: the router stays while any of its modules is on.
        writer::enable_module(&f.p.store, &f.reg, &Actor::human("t"), "acme.film").unwrap();
        writer::disable_module(&f.p.store, &f.reg, &Actor::human("t"), "acme").unwrap();
        let mut left: Vec<String> = std::fs::read_dir(proj(&f)).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
        left.sort();
        assert_eq!(left, [super::super::skills::RECORD_FILE, "router"]);
    }

    #[test]
    fn offline_fails_the_switch_and_changes_nothing() {
        let f = fx();
        *f.fake.offline.lock() = true;
        let e = writer::enable_module(&f.p.store, &f.reg, &Actor::human("t"), "acme").unwrap_err();
        assert!(e.message.contains("could not download the skills") && e.message.contains("offline"), "{e}");
        assert!(crate::domains::project_config::read(&f.p.store).unwrap().agent_context.modules.is_empty());
        assert!(!proj(&f).exists());
        // A sync with the module on (e.g. a fresh machine) reports it and keeps going.
        *f.fake.offline.lock() = false;
        writer::enable_module(&f.p.store, &f.reg, &Actor::human("t"), "acme").unwrap();
        std::fs::remove_dir_all(f.reg.remote_sources()[0].dir()).unwrap();
        *f.fake.offline.lock() = true;
        let rep = writer::sync(&f.p.store, &f.reg, &Actor::human("t"), false).unwrap();
        assert_eq!(rep.source_errors.len(), 1, "{rep:?}");
        assert_eq!(rep.skills[0].unavailable.len(), 3, "{rep:?}");
        assert!(proj(&f).join("one/SKILL.md").is_file(), "copies of a source that cannot be read are kept");
    }

    #[test]
    fn a_new_pin_updates_unchanged_copies_and_keeps_edits() {
        let f = fx();
        writer::enable_module(&f.p.store, &f.reg, &Actor::human("t"), "acme").unwrap();
        std::fs::write(proj(&f).join("two/SKILL.md"), "two, edited\n").unwrap();
        let mut reg = f.reg.clone();
        let mut r = remote(f.reg.remote_sources()[0].cache_base.parent().unwrap().parent().unwrap(), SHA2);
        let v2: Vec<(&str, &str)> = FILES.iter().map(|(n, d)| if *n == "skills/one/SKILL.md" { (*n, "one v2\n") } else if *n == "skills/two-src/SKILL.md" { (*n, "two v2\n") } else { (*n, *d) }).collect();
        f.fake.archives.lock().insert(r.archive_url(), repo_zip(SHA2, &v2));
        r.default_ref = SHA.into();
        reg = rebuilt(&reg, r);
        let rep = writer::sync(&f.p.store, &reg, &Actor::human("t"), false).unwrap();
        assert!(rep.source_errors.is_empty(), "{rep:?}");
        assert!(rep.skills[0].updated.contains(&"one".to_string()), "{rep:?}");
        assert_eq!(rep.skills[0].edited, ["two"]);
        assert_eq!(std::fs::read_to_string(proj(&f).join("one/SKILL.md")).unwrap(), "one v2\n");
        assert_eq!(std::fs::read_to_string(proj(&f).join("two/SKILL.md")).unwrap(), "two, edited\n");
        let base = &reg.remote_sources()[0].cache_base;
        assert!(!base.join(SHA).exists() && base.join(SHA2).is_dir(), "the old commit's cache is pruned");
    }

    /// `reg` with its source moved to `r` (the skill directories follow the pin).
    fn rebuilt(reg: &ContextRegistry, r: RemoteSkillSource) -> ContextRegistry {
        let mut out = ContextRegistry::builtin();
        out.add("acme", "Acme", "acme", "# Acme\n");
        out.add("acme.film", "Film", "acme", "# Film\n");
        for s in reg.skills() {
            let rel = if s.id == "two" { "two-src" } else { "one" };
            out.add_skill(SkillSource { dir: r.skill_dir(rel), ..s.clone() });
        }
        for a in reg.agents() {
            out.add_agent(a.clone());
        }
        out.set_fetcher(reg.fetcher().cloned());
        out.add_remote(r);
        out
    }

    fn try_extract(bytes: Vec<u8>) -> Result<(usize, u64)> {
        let d = tempfile::tempdir().unwrap();
        let r = remote(d.path(), SHA);
        extract(&bytes, &r, &d.path().join("out"))
    }

    #[test]
    fn hostile_archives_are_rejected_before_writing() {
        let top = format!("repo-{SHA}");
        let ok = |n: &str| format!("{top}/{n}");
        // Wrong commit (comment or top folder).
        assert!(try_extract(repo_zip(SHA2, FILES)).unwrap_err().message.contains("integrity"));
        let mut other = Vec::new();
        for (n, d) in FILES {
            other.push((format!("{top}/{n}"), *d));
        }
        let entries: Vec<Entry> = other.iter().map(|(n, d)| Entry::File(n, d.as_bytes())).collect();
        assert!(try_extract(zip_of(&entries, Some(SHA2))).unwrap_err().message.contains("not the pinned"));
        assert!(try_extract(zip_of(&entries, None)).is_ok(), "no comment: the top folder decides");
        // Path escapes, a second top folder, symlinks.
        for bad in [
            zip_of(&[Entry::File(&ok("skills/one/SKILL.md"), b"x"), Entry::File(&format!("{top}/../evil"), b"x")], None),
            zip_of(&[Entry::File(&ok("skills/one/SKILL.md"), b"x"), Entry::File("/abs/x", b"x")], None),
            zip_of(&[Entry::File(&ok("skills/one/SKILL.md"), b"x"), Entry::File("elsewhere/skills/one/x", b"x")], None),
            zip_of(&[Entry::File(&ok("skills/one/SKILL.md"), b"x"), Entry::Link(&ok("skills/one/link"), "/etc/passwd")], None),
            zip_of(&[Entry::File(&ok("skills/one/SKILL.md"), b"x"), Entry::File(&ok("skills\\one\\x"), b"x")], None),
        ] {
            let e = try_extract(bad).unwrap_err();
            assert!(e.message.contains("integrity"), "{e}");
        }
        // A declared skill the commit lacks.
        let e = try_extract(repo_zip(SHA, &[("skills/one/SKILL.md", "x")])).unwrap_err();
        assert!(e.message.contains("two-src"), "{e}");
        assert!(try_extract(b"not a zip".to_vec()).unwrap_err().message.contains("integrity"));
    }

    #[test]
    fn oversized_files_are_rejected() {
        let big = vec![b'a'; (MAX_FILE_BYTES + 1) as usize];
        let top = format!("repo-{SHA}");
        let n1 = format!("{top}/skills/one/SKILL.md");
        let n2 = format!("{top}/skills/two-src/SKILL.md");
        let n3 = format!("{top}/skills/one/huge.bin");
        let z = zip_of(&[Entry::File(&n1, b"x"), Entry::File(&n2, b"x"), Entry::File(&n3, &big)], None);
        assert!(try_extract(z).unwrap_err().message.contains("larger than"));
    }

    #[test]
    fn resolve_reads_the_pin_setting_and_the_grant() {
        use crate::plugins::manifest::{AgentSkillSource, AgentSourceSkill};
        use crate::plugins::registry::{Isolation, LoadedPlugin, PluginOrigin, PluginStatus};
        let app = crate::testing::TempApp::new();
        let src = AgentSkillSource {
            id: "pack".into(),
            title: None,
            github: "someone/repo".into(),
            git_ref: SHA.into(),
            ref_setting: Some("pin".into()),
            path: None,
            exclude: vec![],
            license: None,
            skills: vec![AgentSourceSkill { id: "x".into(), path: Some("dir/x".into()), requires: vec!["acme".into()], requires_any: vec![] }],
        };
        let mut p = LoadedPlugin {
            id: "acme".into(),
            manifest: None,
            root: app.dir.path().into(),
            origin: PluginOrigin::Bundled,
            isolation: Isolation::Trusted,
            status: PluginStatus::Active,
            enabled: true,
            granted: [Permission::parse("network:codeload.github.com").unwrap()].into_iter().collect(),
            errors: vec![],
            warnings: vec![],
            shadowed: vec![],
        };
        let r = RemoteSkillSource::resolve(&p, &src, &cache_root(&app.paths), Some(&app.db));
        assert_eq!((r.git_ref.as_str(), r.permitted), (SHA, true));
        assert_eq!(r.skill_dir("dir/x"), cache_root(&app.paths).join("acme").join("pack").join(SHA).join("dir").join("x"));
        let ns = crate::plugins::host::settings_namespace("acme");
        crate::domains::app::settings::set(&app.db, &ns, "pin", serde_json::json!(SHA2)).unwrap();
        assert_eq!(RemoteSkillSource::resolve(&p, &src, &cache_root(&app.paths), Some(&app.db)).git_ref, SHA2);
        crate::domains::app::settings::set(&app.db, &ns, "pin", serde_json::json!("main")).unwrap();
        assert_eq!(RemoteSkillSource::resolve(&p, &src, &cache_root(&app.paths), Some(&app.db)).git_ref, SHA, "not a SHA: ignored");
        p.granted.clear();
        assert!(!RemoteSkillSource::resolve(&p, &src, &cache_root(&app.paths), None).permitted);
    }

    #[test]
    fn pins_and_permissions() {
        assert_eq!(effective_ref(SHA, Some(SHA2)), SHA2);
        assert_eq!(effective_ref(SHA, Some("main")), SHA, "a branch is not a pin");
        assert_eq!(effective_ref(SHA, None), SHA);
        let d = tempfile::tempdir().unwrap();
        let mut r = remote(d.path(), SHA);
        assert_eq!(r.archive_url(), format!("https://codeload.github.com/someone/repo/zip/{SHA}"));
        r.permitted = false;
        let fake = Arc::new(FakeFetch::default());
        let e = download(&r, &Fetcher::new(fake.clone())).unwrap_err();
        assert!(e.message.contains("network:codeload.github.com"), "{e}");
        assert!(fake.calls.lock().is_empty(), "no request without the permission");
    }
}
