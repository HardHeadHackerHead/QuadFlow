// E2E: plugin terminal views (plugin API 1.5, `contributes.terminalViews`).
// The dev `hello` plugin contributes a view for every terminal (`providers: ["*"]`).
// Run: node --test scripts/ui/terminal-views.test.mjs   (needs a debug exe: npm run build:dev-exe)

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { launch } from "./harness.mjs";
import { terminalCount, readTerminalLines, typeInTerminal, terminalSize } from "./xterm.mjs";

let s;

async function shot(name) {
  if (!s) return;
  try { await s.screenshot(path.join(process.env.QF_UI_SHOTS_DIR || s.runDir, `${name}.png`)); } catch { /* best effort */ }
}

async function waitUntil(fn, { timeout = 20_000, interval = 250, msg = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`timed out waiting for ${msg}`);
}

const VIEW = '[data-terminal-view-button="hello/hello-view"]';
const box = (sel) => s.page.locator(sel).first().boundingBox()

before(async () => {
  s = await launch();
  await s.waitFor("#root > *", { timeout: 60_000 });
});

after(async () => {
  if (!s) return;
  await shot("final");
  if (s.pageErrors.length) console.log("page errors:", JSON.stringify(s.pageErrors, null, 2));
  console.log(`artifacts: ${s.runDir}`);
  await s.close();
});

test("a terminal tile offers the plugin's view", async () => {
  await s.page.locator('button[title^="Terminal"]').first().click();
  await waitUntil(() => terminalCount(s.page), { timeout: 30_000, msg: "a terminal" });
  await waitUntil(async () => (await readTerminalLines(s.page)).some((l) => l.trim().length > 0), { timeout: 30_000, msg: "shell prompt" });
  await s.waitFor('[data-testid="terminal-view-switcher"]', { timeout: 30_000 });
  assert.equal(await s.page.locator(VIEW).count(), 1, "the hello view button");
  await shot("tv-01-switcher");
});

test("switching to the view covers the terminal but keeps its size", async () => {
  const before = await terminalSize(s.page);
  await s.page.locator(VIEW).click();
  await s.waitFor('[data-testid="hello-terminal-view"]', { timeout: 30_000 });
  const ctxText = await s.page.locator('[data-testid="hello-terminal-view-id"]').innerText();
  const termId = await s.page.locator("[data-terminal-id]").first().getAttribute("data-terminal-id");
  assert.equal(ctxText.trim(), termId, "the view gets its terminal in instance.state.terminal");
  assert.equal(await s.page.locator("[data-terminal-pane]").first().evaluate((el) => getComputedStyle(el).visibility), "hidden");
  assert.deepEqual(await terminalSize(s.page), before, "the hidden terminal keeps cols/rows");
  await shot("tv-02-view");
});

test("side by side shows both, and the terminal still works", async () => {
  await s.page.locator('[data-testid="terminal-view-switcher"] button[title="Side by side"]').click();
  await waitUntil(async () => {
    const [t, v] = await Promise.all([box("[data-terminal-pane]"), box('[data-testid="hello-terminal-view"]')])
    return t && v && t.width > 50 && v.width > 50 && t.x < v.x
  }, { msg: "terminal left of the view" });
  await s.page.locator("[data-terminal-pane] .xterm").first().click();
  await typeInTerminal(s.page, "echo qf-split\r");
  await waitUntil(async () => (await readTerminalLines(s.page)).some((l) => l.trim() === "qf-split"), { msg: "echo in split layout" });
  await shot("tv-03-split");
});

test("the view's state survives switching back and forth", async () => {
  await s.page.locator('[data-testid="hello-terminal-view-bump"]').click();
  await s.page.locator('[data-testid="hello-terminal-view-bump"]').click();
  await s.page.locator('[data-testid="terminal-view-switcher"] button[title="Terminal"]').click();
  await waitUntil(async () => (await s.page.locator('[data-testid="hello-terminal-view"]').count()) === 0, { msg: "view closed" });
  await s.page.locator(VIEW).click();
  const n = await s.page.locator('[data-testid="hello-terminal-view-count"]').innerText();
  assert.equal(n.trim(), "2");
  assert.equal(s.pageErrors.length, 0, JSON.stringify(s.pageErrors));
});

test("a popped-out terminal shows its view, and switching there reaches the main window", async () => {
  // The terminal shows the hello view (previous test). Pop it out from the toolbar's overflow menu.
  const context = s.page.context();
  const popped = context.waitForEvent("page", { timeout: 30_000 });
  await s.page.locator('button[title="More actions"]').first().click();
  await s.page.getByText("Pop out", { exact: true }).first().click();
  const win = await popped;
  await win.waitForSelector('[data-testid="hello-terminal-view"]', { timeout: 30_000 });
  try { await win.screenshot({ path: path.join(process.env.QF_UI_SHOTS_DIR || s.runDir, "tv-04-popout.png") }); } catch { /* best effort */ }
  // The switcher is in the floating window's toolbar: back to the plain terminal there.
  await win.locator('[data-testid="terminal-view-switcher"] button[title="Terminal"]').click();
  await win.waitForFunction(() => !document.querySelector('[data-testid="hello-terminal-view"]'), null, { timeout: 15_000 });
  // Pop In: the main window shows what was chosen in the floating window (the terminal), not the
  // view it had when the terminal was popped out.
  const closed = win.waitForEvent("close", { timeout: 30_000 });
  await win.locator('button[title^="Return to main window"]').click();
  await closed;
  await waitUntil(async () => (await s.page.locator("[data-terminal-pane]").count()) > 0, { msg: "terminal back in the main window" });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await s.page.locator('[data-testid="hello-terminal-view"]').count(), 0, "the main window took the floating window's choice");
  assert.equal(await s.page.locator("[data-terminal-pane]").first().evaluate((el) => getComputedStyle(el).visibility), "visible");
  await shot("tv-05-popped-in");
  assert.equal(s.pageErrors.length, 0, JSON.stringify(s.pageErrors));
});
