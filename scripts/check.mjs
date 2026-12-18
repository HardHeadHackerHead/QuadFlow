#!/usr/bin/env node
// Local pre-push checks. QuadFlow has no hosted CI: run `npm run check` before pushing or opening
// a pull request.
//
// Three lanes run side by side; steps inside a lane run in order and a lane stops at its first
// failure (the others finish the step they are on). Each step's output is captured and printed only
// when it fails (`--verbose` prints all of it). The Rust lane holds Cargo's build lock most of the
// time, so the JS lane's own cargo work (plugin sidecars) waits for it rather than racing it.
//
// When no file changed during the run, the pass is recorded for the files' tree hash
// (scripts/lib/check-pass.mjs), committed or not: `npm run release` of exactly those files skips
// its check phase.
import { spawn } from 'node:child_process'
import { recordPass, workingTree } from './lib/check-pass.mjs'

const win = process.platform === 'win32'
const verbose = process.argv.includes('--verbose')

// Workspaces of plugins that are not bundled (bundle `none`), so `plugins build` does not build them.
const optional = ['semantic-search', 'youtube-live', 'youtube-shorts', ...(win ? ['obs-tracker'] : []), 'local-titles', 'discord-bot', 'snitch', 'music']
const typecheck = ['youtube-live', 'youtube-shorts', 'obs-tracker', 'local-titles', 'discord-bot', 'snitch', 'music']
const tested = ['codex', 'claude-code', 'usage-monitor', 'missions', 'scripts', 'semantic-search', 'snitch', 'music']
const rustTested = ['-p', 'quadflow-core', '-p', 'quadflow-sidecar', '-p', 'youtube-live-sidecar', '-p', 'obs-tracker-sidecar']
const ws = (ids) => ids.flatMap((id) => ['--workspace', `plugins/${id}`])

const lanes = {
  rust: [
    // One clippy pass over the workspace is also the compile check (replaces `cargo check`).
    // The heavy optional semantic-search sidecar (candle) is built only on request.
    ['clippy (workspace)', 'cargo', ['clippy', '--workspace', '--exclude', 'semantic-search-sidecar']],
    // cargo-nextest (.config/nextest.toml): every test its own process, binaries side by side.
    // It does not run doctests, so those run with cargo test. Never falls back to `cargo test`.
    ['rust tests (nextest)', 'cargo', ['nextest', 'run', ...rustTested], 'install it: cargo install cargo-nextest --locked'],
    ['rust doctests', 'cargo', ['test', '--doc', ...rustTested]],
    ['bindings export', 'cargo', ['test', '-p', 'quadflow-tauri', '--test', 'export_bindings']],
    ['bindings drift', 'git', ['diff', '--exit-code', '--', 'src/generated', 'packages/plugin-api/src/generated'], 'commit the regenerated bindings'],
  ],
  js: [
    ['no agent literals in core/shell', 'node', ['scripts/check-agent-literals.mjs']],
    ['typecheck', 'npx', ['tsc', '--noEmit']],
    // = `npm run build:web` minus its `tsc`, which the step above ran.
    ['web build', 'node', ['scripts/gen-shared-shims.mjs'], null, ['npx', ['vite', 'build']]],
    // Unit tests of pure shell logic in src/ (no DOM), e.g. the terminal copy join.
    ['shell + sidecar sdk unit tests', 'node', ['--test', '--experimental-strip-types', '--no-warnings', 'scripts/unit/*.test.ts', 'packages/sidecar-sdk-node/test/server.test.mjs']],
    // Builds packages/* and the bundled plugins (parallel), staging them as a dev build does.
    ['plugins build', 'npm', ['run', 'check:plugins']],
    ['optional plugins typecheck', 'npm', ['run', 'typecheck', ...ws(typecheck)]],
    ['optional plugins build', 'npm', ['run', 'build', ...ws(optional)]],
    ['plugin tests', 'npm', ['test', ...ws(tested)]],
    ['plugin-build / create-quadflow-plugin tests', 'node', ['--test', 'packages/plugin-build/test/plugin-build.test.mjs', 'packages/create-quadflow-plugin/test/create.test.mjs']],
    ['plugin docs (manifest reference drift, TypeDoc)', 'npm', ['run', 'check:docs']],
    ['plugin index drift', 'npm', ['run', 'check:index']],
    ['release config', 'npm', ['run', 'check:release']],
  ],
  // Standalone crate with its own target/ (no shared Cargo lock); the stub build needs no C++
  // toolchain (llama.cpp off).
  'local-titles': [
    ['local-titles sidecar tests', 'cargo', ['test', '--manifest-path', 'plugins/local-titles/sidecar/Cargo.toml', '--no-default-features']],
  ],
}

// Tests must never touch the OS keychain. Cargo: 8 jobs (measured on 24 cores: as fast as 20 for
// the check, 50 s faster for the release build, and the PC stays usable); the linker is set
// repo-wide in .cargo/config.toml.
const env = { ...process.env, QUADFLOW_SECRETS_BACKEND: 'memory' }
env.CARGO_BUILD_JOBS ??= '8'

function exec(cmd, args) {
  return new Promise((done) => {
    let out = ''
    // npm/npx are .cmd shims on Windows and need a shell; node, cargo and git do not.
    const child = spawn(cmd, args, { env, shell: win && (cmd === 'npm' || cmd === 'npx') })
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('error', (e) => done({ code: 1, out: `${out}${e.message}\n` }))
    child.on('close', (code) => done({ code: code ?? 1, out }))
  })
}

const startedAt = Date.now()
const tree = workingTree()
const times = []
let failed = false

async function runLane(lane, steps) {
  for (const [name, cmd, args, hint, then] of steps) {
    if (failed) return
    const t0 = Date.now()
    let r = await exec(cmd, args)
    if (r.code === 0 && then) {
      const r2 = await exec(...then)
      r = { code: r2.code, out: r.out + r2.out }
    }
    const sec = (Date.now() - t0) / 1000
    times.push({ lane, name, sec })
    if (r.code === 0) {
      console.log(`✓ ${name}  ${sec.toFixed(1)}s  [${lane}]`)
      if (verbose && r.out.trim()) console.log(r.out.trimEnd())
    } else {
      failed = true
      console.error(`\n✗ ${name} failed (${cmd} ${args.join(' ')})${hint ? ` — ${hint}` : ''}\n`)
      console.error(r.out.trimEnd())
    }
  }
}

console.log(`check: ${Object.keys(lanes).length} lanes side by side (CARGO_BUILD_JOBS=${env.CARGO_BUILD_JOBS})`)
await Promise.all(Object.entries(lanes).map(([lane, steps]) => runLane(lane, steps)))

const total = (Date.now() - startedAt) / 1000
const laneSum = (lane) => times.filter((t) => t.lane === lane).reduce((s, t) => s + t.sec, 0)
console.log(`\nlanes: ${Object.keys(lanes).map((l) => `${l} ${laneSum(l).toFixed(0)}s`).join(', ')}`)
console.log(`slowest: ${[...times].sort((a, b) => b.sec - a.sec).slice(0, 4).map((t) => `${t.name} ${t.sec.toFixed(0)}s`).join(', ')}`)
if (failed) {
  console.error(`\n✗ check failed after ${total.toFixed(0)}s`)
  process.exit(1)
}
if (tree && workingTree() === tree) {
  recordPass({ tree, startedAt })
  console.log(`(recorded: these files passed — a release of exactly them, once committed, skips the check)`)
}
console.log(`\n✓ all checks passed in ${total.toFixed(0)}s`)
