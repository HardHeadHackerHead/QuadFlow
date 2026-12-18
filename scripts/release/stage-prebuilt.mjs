#!/usr/bin/env node
/**
 * Release `beforeBuildCommand` (src-tauri/tauri.release.conf.json). The release's `npm run check`
 * phase has already built the web app (`dist/`), the workspace packages, every plugin and their
 * Rust sidecars in this run; running `npm run build:plugins && npm run build:web` again would
 * redo all of it. This only stages the existing plugin builds for release
 * (`bundle-plugins.mjs --skip-build`: release selection, drops dev-only plugins, verifies every
 * file each manifest references).
 *
 * When the release skipped its check because `npm run check` already passed on this commit, the
 * builds of that recorded run are reused instead (QUADFLOW_RELEASE_CHECK_PASS).
 *
 * Safety net: when `dist/` was built by neither (check skipped with --skip-check, dist rebuilt
 * since, or the script used outside `scripts/release.mjs`), it falls back to the full build.
 */
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, run } from './lib.mjs'
import { distFromPass } from '../lib/check-pass.mjs'

const started = Number(process.env.QUADFLOW_RELEASE_STARTED || 0)
const index = join(ROOT, 'dist', 'index.html')
const pass = process.env.QUADFLOW_RELEASE_CHECK_PASS ? JSON.parse(process.env.QUADFLOW_RELEASE_CHECK_PASS) : null
const fresh = (started > 0 && existsSync(index) && statSync(index).mtimeMs >= started) || distFromPass(pass)

function step(cmd, args) {
  const r = run(cmd, args)
  if (r.status !== 0) process.exit(r.status)
}

if (fresh) {
  console.log(`stage-prebuilt: reusing dist/ and plugin builds from ${pass ? `the recorded check of ${pass.head.slice(0, 8)}` : "this run's `npm run check`"}`)
  step(process.execPath, [join(ROOT, 'scripts', 'bundle-plugins.mjs'), '--skip-build'])
} else {
  console.log('stage-prebuilt: no fresh build from this release run — full build')
  step('npm', ['run', 'build:plugins'])
  step('npm', ['run', 'build:web'])
}
