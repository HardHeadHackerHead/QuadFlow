//! A cheap cyclomatic-complexity estimate per file and test detection.
//!
//! Comments and string literals are blanked out first (with tokei's per-language comment and
//! quote syntax), so an `if` in a comment or a `"||"` string does not count. Then decision points
//! are counted on the remaining text: branch keywords, `&&`, `||` and (C-family) ternaries. It is
//! per file, so callers also report it per 100 lines of code ("density"), which is fair to big files.

use tokei::LanguageType;

/// Replace comments and string literals with spaces, keeping newlines (so line numbers stay).
pub fn strip_comments_and_strings(text: &str, lang: LanguageType) -> String {
    let line: Vec<&str> = lang.line_comments().to_vec();
    let mut blocks: Vec<(&str, &str)> = lang.multi_line_comments().to_vec();
    blocks.extend_from_slice(lang.nested_comments());
    let mut quotes: Vec<(&str, &str)> = lang.doc_quotes().to_vec();
    quotes.extend_from_slice(lang.verbatim_quotes());
    quotes.extend_from_slice(lang.quotes());
    // Longest openers first, so `"""` wins over `"` and `/**` cases behave.
    quotes.sort_by_key(|q| std::cmp::Reverse(q.0.len()));

    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    let blank = |out: &mut String, s: &str| {
        for c in s.chars() {
            out.push(if c == '\n' { '\n' } else { ' ' });
        }
    };

    'outer: while i < bytes.len() {
        let rest = &text[i..];
        // Line comment → skip to end of line.
        if line.iter().any(|p| !p.is_empty() && rest.starts_with(*p)) {
            let end = rest.find('\n').unwrap_or(rest.len());
            blank(&mut out, &rest[..end]);
            i += end;
            continue;
        }
        // Block comment.
        for (open, close) in &blocks {
            if !open.is_empty() && rest.starts_with(open) {
                let after = &rest[open.len()..];
                let end = after.find(close).map(|e| open.len() + e + close.len()).unwrap_or(rest.len());
                blank(&mut out, &rest[..end]);
                i += end;
                continue 'outer;
            }
        }
        // String literal (backslash escapes; unterminated → rest of line for single-char quotes).
        for (open, close) in &quotes {
            if !open.is_empty() && rest.starts_with(open) {
                let mut j = open.len();
                let mut end = None;
                while j < rest.len() {
                    if rest[j..].starts_with('\\') {
                        j += 1 + rest[j + 1..].chars().next().map_or(0, char::len_utf8);
                        continue;
                    }
                    if rest[j..].starts_with(close) {
                        end = Some(j + close.len());
                        break;
                    }
                    if close.len() == 1 && rest[j..].starts_with('\n') {
                        end = Some(j);
                        break;
                    }
                    j += rest[j..].chars().next().map_or(1, char::len_utf8);
                }
                let end = end.unwrap_or(rest.len());
                out.push_str(open);
                blank(&mut out, &rest[open.len()..end]);
                i += end;
                continue 'outer;
            }
        }
        let c = rest.chars().next().unwrap();
        out.push(c);
        i += c.len_utf8();
    }
    out
}

const BRANCH_WORDS: &[&str] = &[
    "if", "elif", "elsif", "elseif", "unless", "for", "foreach", "while", "until", "case", "when",
    "catch", "except", "rescue", "guard",
];

/// Languages where `cond ? a : b` is a ternary (not Rust's `?` operator or TS optional marks).
fn has_ternary(lang: LanguageType) -> bool {
    use LanguageType::*;
    matches!(
        lang,
        C | CHeader | Cpp | CppHeader | CSharp | Java | JavaScript | Jsx | TypeScript | Tsx | Php
            | Dart | Swift | Kotlin | ObjectiveC | ObjectiveCpp | Go | Groovy | Scala | Vue
            | Svelte | Astro
    )
}

/// Decision points in already-stripped text (base complexity 1 is added by the caller).
pub fn count_decisions(stripped: &str, lang: LanguageType) -> usize {
    let mut n = 0;
    let bytes = stripped.as_bytes();
    let mut i = 0;
    let ternary = has_ternary(lang);
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_alphabetic() || b == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            // `foo.if` / `$if` are not keywords.
            let prev = if start > 0 { bytes[start - 1] } else { b' ' };
            if prev != b'.' && prev != b'$' && BRANCH_WORDS.contains(&&stripped[start..i]) {
                n += 1;
            }
            continue;
        }
        if (b == b'&' || b == b'|') && bytes.get(i + 1) == Some(&b) {
            n += 1;
            i += 2;
            continue;
        }
        if ternary && b == b'?' {
            let next = bytes.get(i + 1).copied().unwrap_or(b' ');
            let prev = if i > 0 { bytes[i - 1] } else { b' ' };
            // Skip `?.`, `??`, `?:` (optional field), `x?` before `)`/`,`/`=` (optional param).
            if next.is_ascii_whitespace() && prev != b'?' {
                n += 1;
            }
        }
        i += 1;
    }
    n
}

/// Lines of code from the first `#[cfg(test)]` to the end of a Rust file — the usual place of an
/// inline `mod tests`. Counted as test code. Non-blank lines of the stripped text.
pub fn rust_inline_test_lines(stripped: &str) -> usize {
    match stripped.find("#[cfg(test)]") {
        Some(at) => stripped[at..].lines().filter(|l| !l.trim().is_empty()).count(),
        None => 0,
    }
}

/// Test files by name or folder (same rules as the built-in TS scanner, plus `e2e`).
pub fn is_test_path(rel_path: &str) -> bool {
    let p = rel_path.replace('\\', "/").to_lowercase();
    let name = p.rsplit('/').next().unwrap_or(&p);
    let stem_has = |marker: &str| {
        // name.test.ts, name.spec.js, name_test.go, name_spec.rb
        name.contains(&format!(".{marker}.")) || name.contains(&format!(".{marker}s."))
            || name.rsplit_once('.').map(|(stem, _)| stem.ends_with(&format!("_{marker}"))).unwrap_or(false)
    };
    if stem_has("test") || stem_has("spec") || name.starts_with("test_") {
        return true;
    }
    let dirs: Vec<&str> = p.split('/').collect();
    dirs[..dirs.len().saturating_sub(1)]
        .iter()
        .any(|d| matches!(*d, "test" | "tests" | "__tests__" | "__test__" | "spec" | "specs" | "e2e"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use LanguageType::*;

    fn decisions(src: &str, lang: LanguageType) -> usize {
        count_decisions(&strip_comments_and_strings(src, lang), lang)
    }

    #[test]
    fn ignores_comments_and_strings() {
        let src = "// if this or that\nconst s = \"if || &&\"\n/* while\n for */\nif (a) {}\n";
        assert_eq!(decisions(src, TypeScript), 1);
    }

    #[test]
    fn else_if_counts_once() {
        assert_eq!(decisions("if (a) {} else if (b) {} else {}", JavaScript), 2);
    }

    #[test]
    fn ternary_only_where_it_is_one() {
        assert_eq!(decisions("const x = a ? b : c; let y = o?.p ?? q; function f(x?: T) {}", TypeScript), 1);
        assert_eq!(decisions("let v = f()?;", Rust), 0);
    }

    #[test]
    fn logical_ops_and_python() {
        assert_eq!(decisions("if a and b:\n    pass\nelif c:\n    pass\n# if\n", Python), 2);
        assert_eq!(decisions("if a && b || c {}", Rust), 3);
    }

    #[test]
    fn rust_inline_tests() {
        let src = "fn a() {}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn t() {}\n}\n";
        assert_eq!(rust_inline_test_lines(&strip_comments_and_strings(src, Rust)), 5);
    }

    #[test]
    fn test_paths() {
        assert!(is_test_path("src/foo.test.ts"));
        assert!(is_test_path("src/foo.spec.tsx"));
        assert!(is_test_path("pkg/foo_test.go"));
        assert!(is_test_path("tests/integration.rs"));
        assert!(is_test_path("app/__tests__/x.js"));
        assert!(is_test_path("test_utils.py"));
        assert!(!is_test_path("src/testing.ts"));
        assert!(!is_test_path("src/contest/foo.ts"));
        assert!(!is_test_path("tests"));
    }
}
