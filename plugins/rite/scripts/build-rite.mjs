#!/usr/bin/env node
/**
 * Build Bob's `rite` (https://github.com/bobisme/rite, MIT) at the version pinned in
 * package.json → `quadflow.rite` and put it in `bin/rite/` with its license, where the
 * manifest's `terminalEnvironment.path` puts it on the agents' PATH.
 *
 * The pin is either a crates.io version (`version`) or, until a published version has what we
 * need, a commit of a git repository (`git` + `rev`, which wins). `cargo install --locked` builds
 * the crate's own `rite` binary; this plugin contains none of rite's source.
 *
 * Windows: when `QUADFLOW_SIGN_COMMAND` is set (a template with `{file}`, the same one the app
 * release uses), the binary is Authenticode-signed after the build.
 *
 * Skips the build when `bin/rite/BUILD.json` already records this pin and the binary exists;
 * `--force` rebuilds. Run before `npm run build`, which hashes everything in `bin/`.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const OUT = join(ROOT, 'bin', 'rite')
const EXE = process.platform === 'win32' ? 'rite.exe' : 'rite'
const force = process.argv.includes('--force')

const pin = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).quadflow?.rite
if (!pin?.crate || !(pin.version || (pin.git && pin.rev))) {
  console.error('build-rite: package.json quadflow.rite needs crate and version, or git and rev')
  process.exit(2)
}
const stamp = { crate: pin.crate, version: pin.version ?? null, git: pin.git ?? null, rev: pin.rev ?? null }
const stampFile = join(OUT, 'BUILD.json')

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Authenticode-sign `file` with `QUADFLOW_SIGN_COMMAND` (Windows only); exits on failure. */
function signBinary(file) {
  const cmd = process.env.QUADFLOW_SIGN_COMMAND.replaceAll('{file}', `"${file}"`)
  console.log(`build-rite: signing ${file}`)
  const r = spawnSync(cmd, { stdio: 'inherit', shell: true })
  if (r.status !== 0) {
    console.error('build-rite: signing failed')
    process.exit(r.status ?? 1)
  }
}
const wantSigned = Boolean(process.env.QUADFLOW_SIGN_COMMAND && process.platform === 'win32')

if (!force && existsSync(join(OUT, EXE)) && existsSync(stampFile)) {
  const had = JSON.parse(readFileSync(stampFile, 'utf8'))
  if (same(had.pin, stamp)) {
    // Built for this pin; a release that signs gets an unsigned copy signed, not rebuilt.
    if (wantSigned && !had.signed) {
      signBinary(join(OUT, EXE))
      writeFileSync(stampFile, JSON.stringify({ ...had, signed: true }, null, 2) + '\n')
    }
    console.log(`build-rite: ${had.reports ?? 'rite'} already built for this pin (--force rebuilds)`)
    process.exit(0)
  }
}

const installRoot = join(tmpdir(), `quadflow-rite-${process.pid}`)
const args = ['install', '--locked', '--root', installRoot, '--force']
if (pin.git && pin.rev) args.push('--git', pin.git, '--rev', pin.rev)
else args.push('--version', pin.version)
args.push(pin.crate)
console.log(`build-rite: cargo ${args.join(' ')}`)
const built = spawnSync('cargo', args, {
  stdio: 'inherit',
  // A target dir inside the repo's (gitignored) target/ keeps rebuilds incremental.
  env: { ...process.env, CARGO_TARGET_DIR: join(REPO, 'target', 'rite-build') },
})
if (built.status !== 0) {
  console.error('build-rite: cargo install failed')
  process.exit(built.status ?? 1)
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
cpSync(join(installRoot, 'bin', EXE), join(OUT, EXE))
rmSync(installRoot, { recursive: true, force: true })

// rite's license travels with the binary (MIT requires the notice).
const source = pin.git && pin.rev ? { repo: pin.git.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, ''), ref: pin.rev } : { repo: 'bobisme/rite', ref: `v${pin.version}` }
const licenseUrl = `https://raw.githubusercontent.com/${source.repo}/${source.ref}/LICENSE`
const res = await fetch(licenseUrl)
if (!res.ok) {
  console.error(`build-rite: could not download rite's LICENSE (${res.status} ${licenseUrl})`)
  process.exit(1)
}
writeFileSync(join(OUT, 'LICENSE-rite.txt'), await res.text())

if (wantSigned) signBinary(join(OUT, EXE))

const reports = execFileSync(join(OUT, EXE), ['--version'], { encoding: 'utf8' }).trim()
writeFileSync(
  stampFile,
  JSON.stringify(
    {
      pin: stamp,
      reports,
      source: `https://github.com/${source.repo}/tree/${source.ref}`,
      license: 'MIT (LICENSE-rite.txt)',
      signed: wantSigned,
    },
    null,
    2,
  ) + '\n',
)
console.log(`build-rite: ${reports} → ${join(OUT, EXE)}`)
