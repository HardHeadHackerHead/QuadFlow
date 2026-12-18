#!/usr/bin/env node
/**
 * QwickCert (`qwick`) Authenticode signing for Windows releases (docs/RELEASING.md → Signing).
 *
 *   node scripts/release/qwick.mjs ensure-login   make sure there is a live QwickCert session:
 *                                                 `qwick auth whoami` (which also refreshes the
 *                                                 access token); when the session is dead, run
 *                                                 `qwick auth login --force` (browser OAuth) and
 *                                                 wait for it. Exit 1 if still not logged in.
 *
 * scripts/release.mjs runs `ensure-login` before the release starts and again as the
 * `qwick-login` phase right before the build (the check phase can outlive a session), and uses
 * `signCommand()` as Tauri's `bundle.windows.signCommand`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './lib.mjs'

/** Absolute path of `qwick.cmd` (the npm shim), or null when qwick is not installed. */
export function qwickCmd() {
  const r = run('where', ['qwick.cmd'], { capture: true })
  return r.status === 0 ? r.stdout.split(/\r?\n/).find((l) => l.trim())?.trim() ?? null : null
}

const qwick = (cmd, args, opts) => run('C:\\Windows\\System32\\cmd.exe', ['/C', cmd, ...args], opts)

/** True when qwick has a live session (refreshing the access token if needed). */
export function loggedIn(cmd = qwickCmd()) {
  return !!cmd && qwick(cmd, ['auth', 'whoami'], { capture: true }).status === 0
}

/** Logs in through the browser when needed. Returns true when a session is live afterwards. */
export function ensureLogin() {
  const cmd = qwickCmd()
  if (!cmd) {
    console.error('qwick: qwick.cmd is not on PATH (npm i -g @qwickcert/cli), or release with --no-sign')
    return false
  }
  if (loggedIn(cmd)) {
    console.log('qwick: logged in')
    return true
  }
  console.log('qwick: QwickCert session expired — opening the browser to log in (waiting for you)…')
  qwick(cmd, ['auth', 'login', '--force'])
  if (loggedIn(cmd)) {
    console.log('qwick: logged in')
    return true
  }
  console.error('qwick: still not logged in — run `qwick auth login`, then rerun the release')
  return false
}

/**
 * Writes the signing wrapper and returns the sign command template (with `{file}`).
 *
 * Why a wrapper: Tauri runs the sign command without a shell, and `qwick` is an npm `.cmd` shim.
 * Calling it directly through `cmd /C` failed on the main exe 3 times out of 4 ("failed to run
 * cmd.exe", no attempt reached QwickCert); a `.cmd` that `call`s qwick, retries 5× and logs to
 * %TEMP%\qwick-sign.log works. It lives under %TEMP% because the repo path may contain spaces.
 */
export function signCommand(cmd = qwickCmd()) {
  if (!cmd) throw new Error('qwick.cmd is not on PATH')
  const dir = join(tmpdir(), 'quadflow-sign')
  if (/\s/.test(dir)) throw new Error(`temp dir has spaces (${dir}): set QUADFLOW_SIGN_COMMAND yourself`)
  mkdirSync(dir, { recursive: true })
  const wrapper = join(dir, 'sign-retry.cmd')
  writeFileSync(
    wrapper,
    [
      '@echo off',
      // NSIS hands over the uninstaller as `nst*.tmp`, a file type qwick rejects: retrying cannot
      // succeed, so fail at once (NSIS ignores it; the uninstaller stays unsigned, as before).
      'if /I "%~x1"==".tmp" (',
      '  echo ---- skip %~1 ^(qwick cannot sign .tmp^) >> "%TEMP%\\qwick-sign.log"',
      '  exit /b 1',
      ')',
      'for /L %%i in (1,1,5) do (',
      '  echo ---- try %%i %~1 >> "%TEMP%\\qwick-sign.log"',
      `  call "${cmd}" sign --verify "%~1" >> "%TEMP%\\qwick-sign.log" 2>&1 && exit /b 0`,
      '  ping -n 4 127.0.0.1 >nul',
      ')',
      'exit /b 1',
      '',
    ].join('\r\n'),
  )
  return `C:\\Windows\\System32\\cmd.exe /C ${wrapper} {file}`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const sub = process.argv[2]
  if (sub === 'ensure-login') process.exit(ensureLogin() ? 0 : 1)
  console.error('usage: node scripts/release/qwick.mjs ensure-login')
  process.exit(2)
}
