# Code Quality

**What your project is made of, and how healthy it is.**

*Bundled with QuadFlow.*

Scan the open project to see how much of it is source code, tests, config, docs and styles, in
which languages, what it is built with, where the complex code is, and an overall quality grade.
Lines are counted by [tokei](https://github.com/XAMPPRocky/tokei), natively in the plugin's
sidecar, so even large repositories scan in well under a second. An optional AI insight sums up
the scan in a few sentences.

![Code Quality tile](../../docs/images/plugins/code-quality.png)

## Features

- **Composition**: every file is put in a category: source code, tests, config & data (JSON, YAML,
  TOML, XML, SQL, …), docs (Markdown, text), styles (CSS, Sass), markup (HTML, SVG, templates) and
  build & infra (Dockerfile, Makefile, CMake, …). Only source code counts as "lines of code".
- **Languages**: code, comment and blank lines per language (250+ languages), grouped by category.
  Comments are recognised inside lines and in nested block comments; code blocks in Markdown are
  listed under the Markdown row. Lock files are skipped.
- **Built with**: frameworks, libraries and tools read from the dependency manifests
  (`package.json`, `Cargo.toml`, `pyproject.toml`, `requirements.txt`, `go.mod`, `Gemfile`,
  `composer.json`, `pubspec.yaml`, `pom.xml`, Gradle, `.csproj`, …), plus the full dependency list
  per ecosystem.
- **Where the code lives**: source lines per top-level folder (per package in `plugins/`,
  `packages/`, `apps/`, `crates/`).
- **Complexity**: decision points (branches, loops, `catch`, `&&`/`||`, ternaries) per file, with
  comments and strings excluded, and per 100 lines of code so big files are not penalised for their
  size. Bands: low (≤ 10 per 100 lines), moderate (≤ 20), high (≤ 30), very high (> 30).
  Most complex and largest files.
- **Tests**: test code vs. source code, overall and per language. Test code is files named
  `*.test.*`, `*.spec.*`, `*_test.*`, `test_*` or in a `test(s)`, `__tests__`, `spec` or `e2e`
  folder, plus Rust's inline `#[cfg(test)]` modules.
- **Grade**: 0–100 and A–F (A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40), from source code only:
  comments (20%, 8–25% of source lines is ideal), tests (30%, test code ≥ 40% of source code is
  ideal), complexity (30%, median per 100 lines, minus the share of very complex files) and
  organization (20%: README, docs, tests, CI, few very complex files).
- Respects every `.gitignore` in the project and skips hidden folders, dependency folders
  (`node_modules`, `vendor`, `target`, …) and `dist`/`coverage` output.
- **AI insight**: a short assessment of the last scan from the chat endpoint configured in
  QuadFlow. Errors (for example no endpoint configured) are shown in the tile.

## Usage

Open the **Code Quality** tool from the toolbar, as a pane or a flyout (needs an open project). The
pane and the flyout share one scan.

| Command | What it does |
|---|---|
| Rescan Code Quality | Opens the tile and scans the project again |
| Code Quality AI Insight | Scans if needed, then asks for the AI assessment |

## Permissions

| Permission | Why |
|---|---|
| `fs:read:project` | Check the project folder before scanning and read the dependency manifests |
| `data:chat:write` | Ask the chat endpoint for the AI insight |

The line counting runs in the plugin's sidecar (`code-quality-sidecar`), which reads the project
folder directly.

## Data

Nothing is stored: scan results and the insight live in memory until you rescan or restart.

## Development

```bash
cd plugins/code-quality
npm run build      # quadflow-plugin build --no-sidecar → dist/
npm run dev        # rebuild on change (UI and sidecar)
npm test           # stack parsers and scoring
cargo test -p code-quality-sidecar
```

- `src/index.tsx` — plugin entry: the `report` tile and the commands
- `src/model.ts` — per-context store shared by the pane and flyout; scan request; AI insight
- `src/techStack.ts` — manifest parsers and the known-technology table
- `src/score.ts` — the quality score
- `src/pathCheck.ts` — refuses drive roots, home and system folders before a scan
- `src/CodeQualityTile.tsx`, `src/types.ts` — the report view and its types
- `sidecar/` — Rust sidecar: tokei scan (`scan.rs`), categories, complexity and test detection

The GUI e2e test is `scripts/ui/code-quality.test.mjs`. Plugin authoring docs:
[docs/plugins/](../../docs/plugins/README.md).

## License

AGPL-3.0-only, part of QuadFlow. tokei is MIT/Apache-2.0.
