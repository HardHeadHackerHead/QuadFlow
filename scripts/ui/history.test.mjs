// History tile (core plugin, src/plugins/core/HistoryPanel.tsx) against the dev exe.
// Sessions and previews come from test seams (__QF_TEST_AGENT_SESSIONS__ /
// __QF_TEST_AGENT_SESSION_INFO__): no agent folder of the real home is read or written.
//   node --test scripts/ui/history.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { launch } from "./harness.mjs";
import { tauriInvoke } from "./dev-plugins.mjs";

let s;
const shot = async (n) => {
  if (!s) return;
  try {
    await s.screenshot(path.join(process.env.QF_UI_SHOTS_DIR || s.runDir, `history-${n}.png`));
  } catch { /* best effort */ }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, { timeout = 20_000, interval = 250, msg = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(interval);
  }
  throw new Error(`timed out waiting for ${msg} (last=${JSON.stringify(last)})`);
}

/** Installed before any app code: fixture sessions for every project, previews by session id. */
function installHistorySeam() {
  const now = Date.now();
  const H = 3_600_000;
  const mk = (providerId, id, agoHours, sizeBytes = 50_000) => ({
    providerId, id, path: `/fixture/${providerId}/${id}.jsonl`, cwd: null,
    createdAt: now - agoHours * H, modifiedAt: now - agoHours * H, sizeBytes, title: null,
  });
  const sessions = {
    "claude-code": [
      mk("claude-code", "s-titled", 1),
      mk("claude-code", "s-prompt", 3),
      mk("claude-code", "s-empty-1", 2, 3_900),
      mk("claude-code", "s-empty-2", 2, 3_900),
      mk("claude-code", "s-empty-3", 2, 3_900),
      mk("claude-code", "s-old", 24 * 45),
    ],
    codex: [mk("codex", "c-thread", 5)],
  };
  const previews = {
    "s-titled": { title: "Token Spend plugin for reckon", firstPrompt: "My friend Bob has some tool on his GitHub", empty: false },
    "s-prompt": { title: null, firstPrompt: "Fix the flaky stub server test", empty: false },
    "s-empty-1": { title: null, firstPrompt: null, empty: true },
    "s-empty-2": { title: null, firstPrompt: null, empty: true },
    "s-empty-3": { title: null, firstPrompt: null, empty: true },
    "s-old": { title: "Advent of Code repo setup", firstPrompt: "Review this repo", empty: false },
    "c-thread": { title: "Update Codex CLI", firstPrompt: "update codex", empty: false },
  };
  window.__QF_TEST_AGENT_SESSIONS__ = (providerId) => sessions[providerId] ?? [];
  window.__QF_TEST_AGENT_SESSION_INFO__ = (session) => previews[session.id] ?? null;
}

const paletteInput = () => s.page.locator('input[placeholder="Type a command or search..."]');
async function runFromPalette(query) {
  await waitUntil(async () => {
    if (!(await paletteInput().isVisible())) await s.press("Control+k");
    return paletteInput().isVisible();
  }, { timeout: 30_000, interval: 1000, msg: "the command palette" });
  await paletteInput().fill(query);
  await sleep(500);
  await s.page.getByText(query, { exact: true }).first().click();
  await paletteInput().waitFor({ state: "hidden", timeout: 10_000 });
}

const panel = () => s.page.locator('[data-testid="history-panel"]').first();
const names = () => panel().locator('[data-testid="history-name"]').allInnerTexts();
const groupIds = () => panel().locator('[data-testid="history-group"]').evaluateAll((els) => els.map((e) => e.dataset.group));

before(async () => {
  s = await launch();
  await s.page.addInitScript(installHistorySeam);
  await s.page.reload();
  await s.page.waitForLoadState("domcontentloaded");
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  assert.equal(await s.eval(() => typeof window.__QF_TEST_AGENT_SESSIONS__), "function", "the history seam is installed");
});

after(async () => {
  await shot("final");
  if (s?.pageErrors?.length) console.log("page errors:", JSON.stringify(s.pageErrors, null, 2));
  if (s) await s.close();
});

test("History opens in a pane: named sessions, grouped by day, empty ones hidden", async () => {
  await runFromPalette("Open History");
  await panel().waitFor({ timeout: 30_000 });
  await waitUntil(async () => (await names()).includes("Token Spend plugin for reckon"), { msg: "the agent title" });
  const shown = await names();
  assert.ok(shown.includes("Fix the flaky stub server test"), `first prompt names an untitled session: ${shown}`);
  assert.ok(shown.includes("Update Codex CLI"), `the Codex thread name: ${shown}`);
  assert.ok(shown.includes("Advent of Code repo setup"), `an old session: ${shown}`);
  assert.equal(shown.length, 4, `the three empty sessions are hidden: ${shown}`);
  assert.deepEqual(await groupIds(), ["today", "older"]);
  const counts = await panel().locator('[data-testid="history-counts"]').innerText();
  assert.match(counts, /4 sessions/);
  assert.match(await panel().locator('[data-testid="history-toggle-empty"]').innerText(), /3 empty hidden/);
  // The first prompt shows under a session named otherwise.
  await panel().getByText("My friend Bob has some tool on his GitHub").first().waitFor({ timeout: 5_000 });
  await shot("pane");
});

test("empty sessions can be shown; search narrows the list", async () => {
  await panel().locator('[data-testid="history-toggle-empty"]').click();
  await waitUntil(async () => (await names()).length === 7, { msg: "seven sessions with the empty ones" });
  await panel().locator('[data-testid="history-toggle-empty"]').click();
  await waitUntil(async () => (await names()).length === 4, { msg: "empty ones hidden again" });

  await panel().locator('[data-testid="history-search"] input, input[aria-label="Search sessions"]').first().fill("bob token");
  await waitUntil(async () => JSON.stringify(await names()) === JSON.stringify(["Token Spend plugin for reckon"]), { msg: "one search hit" });
  await panel().locator('input[aria-label="Search sessions"]').first().fill("nothing like this");
  await panel().locator('[data-testid="history-empty"]').waitFor({ timeout: 5_000 });
  await panel().locator('input[aria-label="Search sessions"]').first().fill("");
  await waitUntil(async () => (await names()).length === 4, { msg: "all sessions after clearing the search" });
});

test("a rename sticks and wins over the agent's title", async () => {
  const row = panel().locator('[data-testid="history-row"]', { hasText: "Fix the flaky stub server test" }).first();
  await row.hover();
  await row.locator('[data-testid="history-rename"]').click();
  const input = panel().locator('[data-testid="history-rename-input"]');
  await input.fill("Stub server fix");
  await input.press("Enter");
  await waitUntil(async () => (await names()).includes("Stub server fix"), { msg: "the new name" });
  const from = await panel().locator('[data-testid="history-row"]', { hasText: "Stub server fix" }).first().getAttribute("data-name-from");
  assert.equal(from, "rename");
  await shot("renamed");
});

test("as a tall flyout the list fills the whole flyout (no fixed-height list)", async () => {
  // Close the pane, make the flyout tall, open History as a flyout.
  await s.press("Escape");
  const configs = await tauriInvoke(s, "tool_configs_list", {});
  const cfg = configs.find((c) => c.pluginId === "core" && c.contributionId === "chat-history");
  assert.ok(cfg, "History has a tool config");
  await tauriInvoke(s, "tool_configs_update", { id: cfg.id, patch: { flyoutWidth: 480, flyoutHeight: 850 } });
  await s.page.reload();
  await s.page.waitForLoadState("domcontentloaded");
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  await runFromPalette("Open History in Flyout");
  await panel().waitFor({ timeout: 30_000 });
  await waitUntil(async () => (await names()).length === 4, { msg: "sessions in the flyout" });
  const m = await panel().evaluate((el) => {
    const list = el.querySelector('[data-testid="history-list"]');
    return {
      panel: el.getBoundingClientRect().height,
      parent: el.parentElement.getBoundingClientRect().height,
      list: list.getBoundingClientRect().height,
      listMax: getComputedStyle(list).maxHeight,
    };
  });
  assert.ok(m.panel > 600, `the panel uses the flyout's height: ${JSON.stringify(m)}`);
  assert.ok(Math.abs(m.panel - m.parent) <= 2, `the panel fills its container: ${JSON.stringify(m)}`);
  assert.ok(m.list > 450, `the list grows with the flyout: ${JSON.stringify(m)}`);
  assert.equal(m.listMax, "none", "no max-height on the list");
  await shot("flyout-tall");
});
