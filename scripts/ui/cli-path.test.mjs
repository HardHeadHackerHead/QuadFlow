// `quadflow` in QuadFlow's own terminals: every terminal QuadFlow starts has this build's
// `quadflow` first on PATH (cli_install.rs `prepare_terminal_cli`), installed CLI or not; and the
// CLI flyout's status check answers without running a console program for our own shim.
//
//   node --test scripts/ui/cli-path.test.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch } from "./harness.mjs";
import { readTerminalLines, typeInTerminal, terminalCount } from "./xterm.mjs";

let s;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "package.json"), "utf8")).version;

async function waitUntil(fn, { timeout = 30_000, interval = 300, msg = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(interval);
  }
  throw new Error(`timed out waiting for ${msg}`);
}

before(async () => {
  s = await launch();
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
});

after(async () => {
  if (s) await s.close();
});

test("a QuadFlow terminal runs this build's quadflow (no install needed)", async () => {
  await s.page.locator('button[title^="Terminal"]').first().click();
  await waitUntil(async () => (await terminalCount(s.page)) > 0, { msg: "a terminal" });
  await waitUntil(async () => (await readTerminalLines(s.page)).some((l) => l.trim().length > 0), { msg: "the prompt" });
  // PowerShell is the default shell on Windows; `cmd /c` keeps it shell-agnostic enough for both
  await typeInTerminal(s.page, "quadflow --version\r");
  const line = await waitUntil(
    async () => (await readTerminalLines(s.page)).find((l) => /^quadflow \d+\.\d+\.\d+/.test(l.trim())),
    { msg: "quadflow --version output" },
  );
  assert.equal(line.trim(), `quadflow ${APP_VERSION}`);
});

test("the CLI status reads PATH from the registry and knows our own version without running it", async () => {
  const st = await s.page.evaluate(() => window.__TAURI_INTERNALS__.invoke("cli_install_status"));
  assert.equal(st.app_version, APP_VERSION);
  if (st.resolved_exe_on_path && st.bin_on_path) {
    // our own install folder is the one on PATH: the version comes from the build, not a process
    assert.equal(st.version_match, true, JSON.stringify(st));
  }
});

test("no uncaught page errors", () => {
  assert.deepEqual(s.pageErrors.map((e) => e.message), []);
});
