//! The project scan: tokei counts every file (nested `.gitignore`s honoured, code embedded in
//! Markdown/HTML found), then a parallel pass over source files adds complexity and test lines.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::time::Instant;

use rayon::prelude::*;
use serde::Serialize;
use tokei::{Config, LanguageType, Languages};

use crate::categories::{category, Category};
use crate::complexity;

/// Always skipped, even when not gitignored: dependencies and build output.
pub const IGNORED: &[&str] = &[
    "node_modules", "bower_components", "jspm_packages", "target", "vendor", "__pycache__",
    "site-packages", "venv", "dist", "coverage", "Pods", "DerivedData", ".git",
    // Lock files are generated: thousands of "config" lines nobody wrote.
    "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "composer.lock",
    "Cargo.lock", "poetry.lock", "Gemfile.lock", "Pipfile.lock", "go.sum",
];

/// Source files larger than this are counted but not read for complexity.
const MAX_COMPLEXITY_BYTES: u64 = 1024 * 1024;
/// Files with fewer code lines than this are left out of density statistics (too noisy).
pub const MIN_DENSITY_LINES: usize = 20;

const MANIFEST_NAMES: &[&str] = &[
    "package.json", "Cargo.toml", "pyproject.toml", "requirements.txt", "requirements-dev.txt",
    "setup.py", "Pipfile", "go.mod", "Gemfile", "composer.json", "pubspec.yaml", "pom.xml",
    "build.gradle", "build.gradle.kts", "deno.json", "mix.exs", "Package.swift",
];

#[derive(Serialize, Default, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Lines {
    pub files: usize,
    pub code: usize,
    pub comments: usize,
    pub blanks: usize,
}

impl Lines {
    fn add(&mut self, code: usize, comments: usize, blanks: usize) {
        self.files += 1;
        self.code += code;
        self.comments += comments;
        self.blanks += blanks;
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Embedded {
    pub name: String,
    pub code: usize,
    pub comments: usize,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LanguageStats {
    pub name: String,
    pub category: Category,
    #[serde(flatten)]
    pub lines: Lines,
    pub test_files: usize,
    pub test_code: usize,
    pub avg_density: f64,
    pub embedded: Vec<Embedded>,
    pub inaccurate: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileStats {
    pub path: String,
    pub language: String,
    pub category: Category,
    pub code: usize,
    pub comments: usize,
    pub blanks: usize,
    pub complexity: usize,
    pub density: f64,
    pub is_test: bool,
    pub test_code: usize,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DirStats {
    pub path: String,
    pub files: usize,
    pub code: usize,
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Distribution {
    pub low: usize,
    pub moderate: usize,
    pub high: usize,
    pub very_high: usize,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub engine: &'static str,
    pub root: String,
    /// Per category key (`source`, `config`, …).
    pub categories: BTreeMap<&'static str, Lines>,
    pub languages: Vec<LanguageStats>,
    /// Source code that is tests (test files + Rust inline `#[cfg(test)]` modules).
    pub test_code: usize,
    pub test_files: usize,
    pub source_files: usize,
    pub complexity: ComplexitySummary,
    pub top_complex: Vec<FileStats>,
    pub largest: Vec<FileStats>,
    pub directories: Vec<DirStats>,
    pub manifests: Vec<String>,
    pub has_readme: bool,
    pub has_ci: bool,
    pub duration_ms: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ComplexitySummary {
    /// Median decision points per 100 lines of code over source files with ≥ 20 code lines.
    pub median_density: f64,
    pub avg_density: f64,
    pub total: usize,
    pub distribution: Distribution,
}

/// Density bands, decision points per 100 code lines.
pub fn band(density: f64) -> usize {
    if density <= 10.0 {
        0
    } else if density <= 20.0 {
        1
    } else if density <= 30.0 {
        2
    } else {
        3
    }
}

fn rel(root: &Path, p: &Path) -> String {
    p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/")
}

pub fn scan(root: &Path) -> ScanResult {
    let started = Instant::now();
    let mut languages = Languages::new();
    let config = Config { treat_doc_strings_as_comments: Some(true), ..Config::default() };
    languages.get_statistics(&[root], IGNORED, &config);

    // Flatten to (language, report) and compute per-file extras in parallel.
    let reports: Vec<(LanguageType, PathBuf, usize, usize, usize)> = languages
        .iter()
        .flat_map(|(lt, lang)| {
            lang.reports
                .iter()
                .map(move |r| (*lt, r.name.clone(), r.stats.code, r.stats.comments, r.stats.blanks))
        })
        .collect();

    let files: Vec<FileStats> = reports
        .par_iter()
        .map(|(lt, path, code, comments, blanks)| {
            let cat = category(*lt);
            let rel_path = rel(root, path);
            let is_test = cat == Category::Source && complexity::is_test_path(&rel_path);
            let mut f = FileStats {
                path: rel_path,
                language: lt.name().to_string(),
                category: cat,
                code: *code,
                comments: *comments,
                blanks: *blanks,
                complexity: 0,
                density: 0.0,
                is_test,
                test_code: if is_test { *code } else { 0 },
            };
            if cat == Category::Source && *code > 0 {
                let small = std::fs::metadata(path).map(|m| m.len() <= MAX_COMPLEXITY_BYTES).unwrap_or(false);
                if small {
                    if let Ok(bytes) = std::fs::read(path) {
                        let text = String::from_utf8_lossy(&bytes);
                        let stripped = complexity::strip_comments_and_strings(&text, *lt);
                        f.complexity = 1 + complexity::count_decisions(&stripped, *lt);
                        f.density = (f.complexity as f64 / *code as f64 * 1000.0).round() / 10.0;
                        if !is_test && *lt == LanguageType::Rust {
                            f.test_code = complexity::rust_inline_test_lines(&stripped).min(*code);
                        }
                    }
                }
            }
            f
        })
        .collect();

    // Totals per category and per language.
    let mut categories: BTreeMap<&'static str, Lines> =
        Category::ALL.iter().map(|c| (c.key(), Lines::default())).collect();
    for f in &files {
        categories.get_mut(f.category.key()).unwrap().add(f.code, f.comments, f.blanks);
    }

    let mut per_lang: HashMap<&str, Vec<&FileStats>> = HashMap::new();
    for f in &files {
        per_lang.entry(f.language.as_str()).or_default().push(f);
    }

    let mut langs: Vec<LanguageStats> = languages
        .iter()
        .filter(|(_, l)| !l.reports.is_empty() || !l.children.is_empty())
        .map(|(lt, l)| {
            let lf = per_lang.get(lt.name()).map(Vec::as_slice).unwrap_or(&[]);
            let mut lines = Lines::default();
            for f in lf {
                lines.add(f.code, f.comments, f.blanks);
            }
            let dense: Vec<f64> = lf.iter().filter(|f| f.code >= MIN_DENSITY_LINES && f.complexity > 0).map(|f| f.density).collect();
            let embedded = l
                .children
                .iter()
                .map(|(child, reports)| {
                    let (code, comments) = reports.iter().map(|r| r.stats.summarise()).fold((0, 0), |a, s| (a.0 + s.code, a.1 + s.comments));
                    Embedded { name: child.name().to_string(), code, comments }
                })
                .filter(|e| e.code + e.comments > 0)
                .collect();
            LanguageStats {
                name: lt.name().to_string(),
                category: category(*lt),
                lines,
                test_files: lf.iter().filter(|f| f.is_test).count(),
                test_code: lf.iter().map(|f| f.test_code).sum(),
                avg_density: if dense.is_empty() { 0.0 } else { (dense.iter().sum::<f64>() / dense.len() as f64 * 10.0).round() / 10.0 },
                embedded,
                inaccurate: l.inaccurate,
            }
        })
        .filter(|l| l.lines.files > 0)
        .collect();
    langs.sort_by_key(|l| std::cmp::Reverse(l.lines.code));

    // Complexity over source files.
    let source: Vec<&FileStats> = files.iter().filter(|f| f.category == Category::Source && f.code > 0).collect();
    let mut dense: Vec<&FileStats> = source.iter().copied().filter(|f| f.code >= MIN_DENSITY_LINES && f.complexity > 0).collect();
    let mut distribution = Distribution::default();
    for f in &dense {
        match band(f.density) {
            0 => distribution.low += 1,
            1 => distribution.moderate += 1,
            2 => distribution.high += 1,
            _ => distribution.very_high += 1,
        }
    }
    dense.sort_by(|a, b| a.density.total_cmp(&b.density));
    let median_density = if dense.is_empty() { 0.0 } else { dense[dense.len() / 2].density };
    let avg_density = if dense.is_empty() { 0.0 } else { (dense.iter().map(|f| f.density).sum::<f64>() / dense.len() as f64 * 10.0).round() / 10.0 };

    let mut top_complex: Vec<FileStats> = source.iter().map(|f| (*f).clone()).collect();
    top_complex.sort_by_key(|f| std::cmp::Reverse(f.complexity));
    top_complex.truncate(25);
    let mut largest: Vec<FileStats> = files.iter().filter(|f| f.category != Category::Docs).cloned().collect();
    largest.sort_by_key(|f| std::cmp::Reverse(f.code));
    largest.truncate(25);

    // Where the source code lives: first path segment (two for `plugins/x`, `packages/x`, `apps/x`, …).
    let mut dirs: HashMap<String, (usize, usize)> = HashMap::new();
    for f in &source {
        let parts: Vec<&str> = f.path.split('/').collect();
        let key = match parts.as_slice() {
            [_] => "(root)".to_string(),
            [first, second, _, ..] if matches!(*first, "plugins" | "packages" | "apps" | "crates" | "libs" | "services" | "modules") => format!("{first}/{second}"),
            [first, ..] => (*first).to_string(),
            [] => continue,
        };
        let e = dirs.entry(key).or_default();
        e.0 += 1;
        e.1 += f.code - f.test_code;
    }
    let mut directories: Vec<DirStats> = dirs.into_iter().map(|(path, (files, code))| DirStats { path, files, code }).collect();
    directories.sort_by_key(|d| std::cmp::Reverse(d.code));
    directories.truncate(15);

    let test_code = source.iter().map(|f| f.test_code).sum();
    let test_files = source.iter().filter(|f| f.is_test).count();

    ScanResult {
        engine: "tokei",
        root: root.to_string_lossy().into_owned(),
        categories,
        languages: langs,
        test_code,
        test_files,
        source_files: source.len() - test_files,
        complexity: ComplexitySummary {
            median_density,
            avg_density,
            total: source.iter().map(|f| f.complexity).sum(),
            distribution,
        },
        top_complex,
        largest,
        directories,
        manifests: find_manifests(root),
        has_readme: has_file(root, &["README.md", "README", "README.rst", "README.txt", "readme.md"]),
        has_ci: root.join(".github/workflows").is_dir() || root.join(".gitlab-ci.yml").is_file() || root.join(".circleci").is_dir() || root.join("azure-pipelines.yml").is_file(),
        duration_ms: started.elapsed().as_millis() as u64,
    }
}

fn has_file(root: &Path, names: &[&str]) -> bool {
    names.iter().any(|n| root.join(n).is_file())
}

/// Dependency manifests up to 4 levels deep (gitignore honoured, dependency folders skipped).
pub fn find_manifests(root: &Path) -> Vec<String> {
    let mut out: Vec<String> = ignore::WalkBuilder::new(root)
        .max_depth(Some(4))
        .filter_entry(|e| {
            let n = e.file_name().to_string_lossy();
            !(e.file_type().is_some_and(|t| t.is_dir()) && IGNORED.contains(&n.as_ref()))
        })
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .filter(|e| {
            let n = e.file_name().to_string_lossy();
            MANIFEST_NAMES.contains(&n.as_ref()) || n.ends_with(".csproj")
        })
        .map(|e| rel(root, e.path()))
        .collect();
    out.sort_by_key(|p| (p.matches('/').count(), p.clone()));
    out.truncate(60);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_project() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cq-sidecar-test-{}-{}", std::process::id(), rand_suffix()));
        fs::create_dir_all(dir.join("src/bin")).unwrap();
        fs::create_dir_all(dir.join("tests")).unwrap();
        fs::create_dir_all(dir.join("node_modules/dep")).unwrap();
        fs::create_dir_all(dir.join("generated")).unwrap();
        fs::write(dir.join(".gitignore"), "generated/\n").unwrap();
        // tokei only applies .gitignore inside a git repo; an empty .git dir is enough for `ignore`.
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join("src/main.ts"), "// entry\nexport function f(a: number) {\n  if (a > 1 && a < 5) {\n    return 1\n  }\n  return 0\n}\n").unwrap();
        fs::write(dir.join("src/bin/tool.rs"), "fn main() {\n    println!(\"hi\");\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn t() {}\n}\n").unwrap();
        fs::write(dir.join("tests/it.rs"), "#[test]\nfn it() {}\n").unwrap();
        fs::write(dir.join("package.json"), "{\n  \"name\": \"x\",\n  \"dependencies\": { \"react\": \"^18\" }\n}\n").unwrap();
        fs::write(dir.join("package-lock.json"), "{\n}\n").unwrap();
        fs::write(dir.join("README.md"), "# X\n\nSome docs.\n\n```typescript\nconst a = 1\nconst b = 2\n```\n").unwrap();
        fs::write(dir.join("node_modules/dep/index.js"), "module.exports = 1\n").unwrap();
        fs::write(dir.join("generated/out.ts"), "export const x = 1\n").unwrap();
        dir
    }

    fn rand_suffix() -> u128 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    }

    #[test]
    fn scans_categories_tests_and_embedded_code() {
        let dir = temp_project();
        let r = scan(&dir);
        let src = r.categories["source"];
        // main.ts 6 code + tool.rs 8 code + it.rs 2 code; node_modules and gitignored dir skipped.
        assert_eq!(src.files, 3, "{:#?}", r.languages);
        assert_eq!(src.code, 16);
        assert_eq!(src.comments, 1);
        assert_eq!(r.categories["config"].files, 1, "lock file excluded");
        assert_eq!(r.categories["docs"].files, 1);
        // tests/it.rs (2) + inline #[cfg(test)] module of tool.rs (5).
        assert_eq!(r.test_code, 7);
        assert_eq!(r.test_files, 1);
        assert!(r.has_readme);
        assert_eq!(r.manifests, vec!["package.json".to_string()]);
        let md = r.languages.iter().find(|l| l.name == "Markdown").unwrap();
        assert_eq!(md.embedded.iter().find(|e| e.name == "TypeScript").map(|e| e.code), Some(2), "{md:#?}");
        let main = r.top_complex.iter().find(|f| f.path == "src/main.ts").unwrap();
        assert_eq!(main.complexity, 3);
        assert!(r.directories.iter().any(|d| d.path == "src"));
        fs::remove_dir_all(&dir).ok();
    }
}
