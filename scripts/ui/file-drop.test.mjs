// E2E: files dropped from the OS onto tiles (plugin API 1.5 `ui.onFileDrop`) and all-projects
// context modules (user-wide agent instruction files).
//
// The harness cannot start a real OS drag (Explorer → WebView2), so the drops are fed to the
// shell's router as Tauri would deliver them (`window.__qfNativeFileDrop`, the same handler
// `getCurrentWebview().onDragDropEvent` calls, positions in physical px). Hit-testing, highlight,
// routing to terminals / trusted tiles / terminal views / sandboxed frames are all real. Because
// no native drop happened, Rust grants none of the paths (`plugins_allow_dropped_paths` only
// grants paths of the last real native drop): the plugin's `fs.stat(…, 'absolute')` is refused —
// which this test checks too.
//
// Run: node --test scripts/ui/file-drop.test.mjs   (needs a debug exe: npm run build:dev-exe)

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./harness.mjs";
import { terminalCount, readTerminalLines } from "./xterm.mjs";
import { connectFrame, waitForFrameTarget } from "./frames.mjs";

let s;
let home; // fake home for the user-wide agent files (QUADFLOW_HOME_DIR)
let frame;

const P1 = process.platform === "win32" ? "C:\\qf-drop\\notes.md" : "/tmp/qf-drop/notes.md";
const P2 = process.platform === "win32" ? "C:\\qf drop\\My Image.png" : "/tmp/qf drop/My Image.png";

async function shot(name) {
  if (!s) return;
  try { await s.screenshot(path.join(process.env.QF_UI_SHOTS_DIR || s.runDir, `${name}.png`)); } catch { /* best effort */ }
}

async function waitUntil(fn, { timeout = 20_000, interval = 250, msg = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await fn().catch(() => null);
    if (last) return last;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`timed out waiting for ${msg}`);
}

/** Center of the first element matching `sel`, in physical px (what Tauri reports). */
async function physicalCenter(sel) {
  return s.page.evaluate((q) => {
    const el = document.querySelector(q);
    if (!el) throw new Error(`no ${q}`);
    const r = el.getBoundingClientRect();
    const d = window.devicePixelRatio || 1;
    return { x: (r.left + r.width / 2) * d, y: (r.top + r.height / 2) * d };
  }, sel);
}

const drag = (ev) => s.page.evaluate((e) => window.__qfNativeFileDrop(e), ev);
const highlight = () => s.page.evaluate(() => document.querySelector("[data-qf-file-drop-highlight]")?.getAttribute("data-target") ?? null);

async function openFromPalette(title) {
  const input = s.page.locator('input[placeholder="Type a command or search..."]');
  await waitUntil(async () => {
    if (!(await input.isVisible())) await s.press("Control+k");
    return input.isVisible();
  }, { timeout: 30_000, interval: 1000, msg: "the command palette" });
  const esc = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const item = s.page.locator("div.cursor-pointer", { hasText: new RegExp(`^\\s*${esc}\\s*plugin `) }).first();
  await input.fill(title);
  await item.waitFor({ state: "visible", timeout: 60_000 });
  await item.click();
  await input.waitFor({ state: "hidden", timeout: 10_000 });
}

before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "qf-drop-home-"));
  // Only `.claude/` exists: that agent's user file is written, the other one is skipped.
  fs.mkdirSync(path.join(home, ".claude"));
  s = await launch({ env: { QUADFLOW_HOME_DIR: home } });
  await s.waitFor("#root > *", { timeout: 60_000 });
});

after(async () => {
  frame?.close();
  if (s) {
    await shot("drop-final");
    if (s.pageErrors.length) console.log("page errors:", JSON.stringify(s.pageErrors, null, 2));
    console.log(`artifacts: ${s.runDir}`);
    await s.close();
  }
  if (home) fs.rmSync(home, { recursive: true, force: true });
});

test("a drop on a terminal types the paths, quoted when needed", async () => {
  await s.page.locator('button[title^="Terminal"]').first().click();
  await waitUntil(() => terminalCount(s.page), { timeout: 30_000, msg: "a terminal" });
  await waitUntil(async () => (await readTerminalLines(s.page)).some((l) => l.trim().length > 0), { timeout: 30_000, msg: "shell prompt" });
  const termId = await s.page.locator("[data-qf-terminal]").first().getAttribute("data-qf-terminal");
  const pos = await physicalCenter("[data-qf-terminal]");
  await drag({ type: "enter", paths: [P1, P2], position: pos });
  assert.equal(await highlight(), `terminal:${termId}`);
  await shot("drop-01-terminal-over");
  await drag({ type: "drop", paths: [P1, P2], position: pos });
  assert.equal(await highlight(), null, "highlight gone after the drop");
  const expected = `${P1} "${P2}"`;
  await waitUntil(async () => (await readTerminalLines(s.page)).some((l) => l.includes(expected)), { msg: `terminal shows ${expected}` });
  await shot("drop-02-terminal-typed");
  // Leave without a drop: nothing stays highlighted.
  await drag({ type: "enter", paths: [P1], position: pos });
  await drag({ type: "leave" });
  assert.equal(await highlight(), null);
});

test("a terminal view of a listening plugin gets the drop with its terminal id", async () => {
  const VIEW = '[data-terminal-view-button="hello/hello-view"]';
  await s.waitFor(VIEW, { timeout: 30_000 });
  await s.page.locator(VIEW).click();
  await s.waitFor('[data-testid="hello-terminal-view"] [data-testid="hello-file-drop"]', { timeout: 30_000 });
  const termId = (await s.page.locator('[data-testid="hello-terminal-view-id"]').innerText()).trim();
  const pos = await physicalCenter('[data-testid="hello-terminal-view"]');
  await drag({ type: "enter", paths: [P1], position: pos });
  assert.match(await highlight(), new RegExp(`^plugin:hello:tview:${termId}:`));
  await waitUntil(async () => (await s.page.locator('[data-testid="hello-terminal-view"] [data-testid="hello-file-drop"]').getAttribute("data-over")) === "true", { msg: "the view sees the drag" });
  await shot("drop-03-view-over");
  await drag({ type: "drop", paths: [P1], position: pos });
  const view = s.page.locator('[data-testid="hello-terminal-view"]');
  await waitUntil(async () => (await view.locator('[data-testid="hello-file-drop-paths"]').count()) > 0, { msg: "the view got the drop" });
  assert.equal((await view.locator('[data-testid="hello-file-drop-paths"]').innerText()).trim(), P1);
  assert.equal((await view.locator('[data-testid="hello-file-drop-terminal"]').innerText()).trim(), termId);
  // No real native drop → the path was not granted to the plugin's absolute fs scope.
  await waitUntil(async () => /error/i.test(await view.locator('[data-testid="hello-file-drop-stat"]').innerText()), { msg: "stat refused" });
  await shot("drop-04-view-dropped");
  await s.page.locator('[data-testid="terminal-view-switcher"] button[title="Terminal"]').click();
});

test("trusted and sandboxed plugin tiles get drops; only the tile under the cursor", async () => {
  await openFromPalette("Open Hello");
  await s.waitFor('[data-plugin-id="hello"] [data-testid="hello-file-drop"]', { timeout: 30_000 });
  const tile = '[data-plugin-id="hello"][data-plugin-tile="hello"]';
  const pos = await physicalCenter(tile);
  await drag({ type: "enter", paths: [P1, P2], position: pos });
  assert.match(await highlight(), /^plugin:hello:/);
  await drag({ type: "drop", paths: [P1, P2], position: pos });
  const t = s.page.locator(tile);
  await waitUntil(async () => (await t.locator('[data-testid="hello-file-drop-paths"]').count()) > 0, { msg: "the hello tile got the drop" });
  assert.equal((await t.locator('[data-testid="hello-file-drop-paths"]').innerText()).trim(), `${P1} | ${P2}`);
  assert.equal(await t.locator('[data-testid="hello-file-drop-terminal"]').count(), 0);

  await openFromPalette("Open Hello (sandboxed)");
  const iframeSel = '[data-plugin-id="hello-sandboxed"] iframe';
  await s.waitFor(iframeSel, { timeout: 30_000 });
  frame = await connectFrame(await waitForFrameTarget(s.port, "/_frame/hello-sandboxed?role=tile"));
  await waitUntil(() => frame.evaluate(() => !!document.querySelector('[data-testid="hello-file-drop"]')), { timeout: 30_000, msg: "the sandboxed tile's drop panel" });
  const spos = await physicalCenter(iframeSel);
  await drag({ type: "enter", paths: [P2], position: spos });
  assert.match(await highlight(), /^plugin:hello-sandboxed:/);
  await waitUntil(() => frame.evaluate(() => document.querySelector('[data-testid="hello-file-drop"]')?.getAttribute("data-over") === "true"), { msg: "the frame sees the drag (RPC)" });
  await shot("drop-05-sandboxed-over");
  await drag({ type: "drop", paths: [P2], position: spos });
  const got = await waitUntil(() => frame.evaluate(() => document.querySelector('[data-testid="hello-file-drop-paths"]')?.textContent ?? null), { msg: "the frame got the drop" });
  assert.equal(got.trim(), P2);
  // The trusted tile did not get the sandboxed tile's drop.
  assert.equal((await t.locator('[data-testid="hello-file-drop-paths"]').innerText()).trim(), `${P1} | ${P2}`);
  assert.equal(s.pageErrors.length, 0, JSON.stringify(s.pageErrors));
});

test("all-projects context modules go into the user-wide agent files and come out again", async () => {
  const invoke = (cmd, args) => s.eval(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
  const state = await invoke("agents_context_global_get", {});
  const files = state.files;
  const written = files.filter((f) => f.available);
  const skipped = files.filter((f) => !f.available);
  assert.ok(written.length >= 1, `a provider with a user file under the fake home: ${JSON.stringify(files)}`);
  for (const f of files) assert.ok(f.path.startsWith(home), `${f.path} is under the fake home`);
  const mod = state.modules.find((m) => !m.global)?.module.id;
  assert.ok(mod, "an optional module");
  await invoke("agents_context_set_global_module", { module: mod, enabled: true, projectRoot: null });
  for (const f of written) {
    const text = fs.readFileSync(f.path, "utf8");
    assert.match(text, /quadflow:global-context:start/);
  }
  for (const f of skipped) assert.ok(!fs.existsSync(path.dirname(f.path)), "no directory created for a missing agent");
  const after = await invoke("agents_context_global_get", {});
  assert.equal(after.modules.find((m) => m.module.id === mod).global, true);
  await shot("drop-06-global-on");
  await invoke("agents_context_set_global_module", { module: mod, enabled: false, projectRoot: null });
  for (const f of written) assert.ok(!fs.existsSync(f.path), "created only for the region, removed with it");
});
