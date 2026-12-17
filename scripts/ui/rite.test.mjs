// E2E test of the optional Rite plugin (plugins/rite) and the core feature it rests on,
// `contributes.terminalEnvironment` (plugin API 1.12):
//
//   - the plugin loads (unpacked: it is never bundled) and its tile offers to turn rite on;
//   - turning it on for the scratch project switches the context module `rite.chat` on;
//   - a terminal opened afterwards has the bundled `rite` on its PATH and its own name
//     (`rite whoami`), and what it posts and claims shows up live in the tile;
//   - the tile posts as you.
//
// rite's store is isolated: RITE_DATA_DIR points into the run dir, never at the real one.
//
// Run: node --test scripts/ui/rite.test.mjs   (dev exe: npm run build:dev-exe; the plugin's
// `npm run build` builds rite at its pin and the UI; the sidecar is built here if stale)

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./harness.mjs";
import { useFirstPartyPlugins } from "./dev-plugins.mjs";
import { ensurePluginBuilt } from "./devplugins.mjs";
import { readTerminalLines } from "./xterm.mjs";

let s;
let riteData;
const SHOTS = process.env.QF_UI_SHOTS_DIR;
const PLUGIN = "rite";

async function shot(name) {
  if (!s) return;
  try { await s.screenshot(path.join(SHOTS || s.runDir, `${name}.png`)); } catch { /* best effort */ }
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

const paletteInput = () => s.page.locator('input[placeholder="Type a command or search..."]');

async function runCommand(title) {
  await waitUntil(async () => {
    if (!(await paletteInput().isVisible())) await s.press("Control+k");
    return paletteInput().isVisible();
  }, { timeout: 30_000, interval: 1000, msg: "the command palette" });
  await paletteInput().fill(title);
  const item = s.page.locator("div.cursor-pointer", { hasText: title }).first();
  await item.waitFor({ state: "visible", timeout: 30_000 });
  await item.click();
  await paletteInput().waitFor({ state: "hidden", timeout: 10_000 });
}

const tile = () => s.page.locator(`[data-plugin-id="${PLUGIN}"] [data-testid="rite-tile"]`).first();

/** Run `line` in the newest terminal and wait until its output matches `expect`. */
async function inTerminal(line, expect, msg) {
  await s.page.locator(".xterm").last().click();
  await s.typeKeys(line);
  await s.press("Enter");
  return waitUntil(async () => {
    const text = (await readTerminalLines(s.page)).join("\n");
    return text.match(expect);
  }, { timeout: 30_000, msg });
}

before(async () => {
  riteData = fs.mkdtempSync(path.join(os.tmpdir(), "qf-rite-data-"));
  s = await launch({ env: { RITE_DATA_DIR: riteData } });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  ensurePluginBuilt(PLUGIN, { cargoArgs: [] });
  await useFirstPartyPlugins(s, [PLUGIN]);
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
});

after(async () => {
  await shot("rite-final");
  if (s) await s.close();
  if (riteData) fs.rmSync(riteData, { recursive: true, force: true });
});

test("the tile opens and offers to turn rite on for the project", async () => {
  await runCommand("Rite: Open agent chat");
  await tile().waitFor({ timeout: 30_000 });
  await tile().locator('[data-testid="rite-offer"]').waitFor({ timeout: 30_000 });
  // The sidecar found the bundled rite.
  await tile().locator('[title*="(bundled)"]').first().waitFor({ state: "attached", timeout: 30_000 });
  await shot("rite-offer");
});

test("turning it on switches the project's module on", async () => {
  await tile().locator('[data-testid="rite-turn-on"]').click();
  await tile().locator('[data-testid="rite-offer"]').waitFor({ state: "hidden", timeout: 30_000 });
  const config = path.join(s.projectDir, ".quadflow-dev", "config.json");
  await waitUntil(async () => {
    const cfg = JSON.parse(fs.readFileSync(config, "utf8"));
    return cfg.agentContext?.modules?.includes("rite.chat");
  }, { msg: "rite.chat in the project config" });
});

test("a new terminal has rite on its PATH and a name of its own", async () => {
  await s.click('button[title^="Terminal"]');
  await s.page.locator(".xterm").last().waitFor({ timeout: 30_000 });
  const who = await inTerminal("rite whoami", /Agent:\s*([a-z]+-[a-z]+)/, "rite whoami to print a name");
  assert.ok(who, "rite whoami printed an adjective-noun name");
  const name = who[1];
  await inTerminal(`rite send general "hello from ${name}"`, /sent to #general|channel: general/, "the send to be confirmed");
  await tile().locator('button[data-channel="general"]').click();
  await tile().locator('[data-testid="rite-messages"]', { hasText: `hello from ${name}` }).waitFor({ timeout: 30_000 });

  await inTerminal('rite claims stake "src/**" -m "e2e"', /Claimed 1 pattern/, "the claim to be confirmed");
  // Medium and narrow tiles keep the agents and their claims behind the Agents toggle.
  const toggle = tile().locator('[data-testid="rite-people-toggle"]');
  if (await toggle.isVisible().catch(() => false)) await toggle.click();
  await tile().locator('[data-testid="rite-claim"]', { hasText: "src/**" }).waitFor({ timeout: 30_000 });
  await shot("rite-live");
});

test("the tile posts as you", async () => {
  await tile().locator('[data-testid="rite-composer"]').fill("hi agents, from the tile");
  await s.press("Enter");
  await tile().locator('[data-testid="rite-messages"]', { hasText: "hi agents, from the tile" }).waitFor({ timeout: 30_000 });
  await shot("rite-posted");
});

// Plugin API 1.13: `contributes.agentLaunch` and `ui.decorate`. Starts the default agent
// (Claude Code when installed); skipped when no agent CLI is installed. Nothing is typed into it.
test("an agent started here gets rite's hooks in its own settings file, and a badge", async (t) => {
  const before = await s.page.locator(".xterm").count();
  const agentButton = s.page.locator('button[title^="AI Agent"]').first();
  if (!(await agentButton.isVisible().catch(() => false))) return t.skip("no AI Agent button");
  await agentButton.click();
  // The launch dialog: start the CLI without a prompt (Claude Code is preselected when installed).
  const start = s.page.locator('button[title="Launch the CLI without sending an initial prompt"]');
  if (await start.waitFor({ timeout: 10_000 }).then(() => true, () => false)) await start.click();
  const appeared = await waitUntil(async () => (await s.page.locator(".xterm").count()) > before, { timeout: 30_000, msg: "an agent terminal" }).catch(() => false);
  if (!appeared) return t.skip("no agent provider is installed");

  // The settings file: in the app data, never in the project.
  const dir = path.join(s.runDir, "data", "agent-launch");
  const file = await waitUntil(async () => fs.readdirSync(dir).find((f) => f.startsWith("claude-code-")), { timeout: 30_000, msg: "a settings file" })
    .catch(() => null);
  if (!file) return t.skip("the default agent is not Claude Code");
  const settings = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  assert.match(settings.env.RITE_AGENT, /^[a-z]+-[a-z]+$/);
  for (const [event, arg] of [["UserPromptSubmit", "prompt"], ["PostToolUse", "tool"], ["Stop", "stop"], ["SessionEnd", "end"]]) {
    const cmd = settings.hooks[event][0].hooks[0].command;
    assert.ok(cmd.endsWith(`hook ${arg}`), cmd);
    const exe = cmd.match(/^"([^"]+)"/)[1];
    assert.ok(exe.includes("/plugin-programs/rite/"), `a stable copy: ${exe}`);
    assert.ok(fs.existsSync(exe), exe);
  }
  assert.ok(!fs.existsSync(path.join(s.projectDir, ".claude", "settings.json")), "nothing written into the project");
  const local = path.join(s.projectDir, ".claude", "settings.local.json");
  if (fs.existsSync(local)) assert.ok(!fs.readFileSync(local, "utf8").includes("hook"), "no hooks in the project's settings");

  // The badge: the agent's rite name in its tile header (in the tooltip; a narrow header shows
  // only the dot).
  const badge = s.page.locator(`[data-testid="tile-decorations"] [data-plugin="rite"][title*="${settings.env.RITE_AGENT}"]`);
  await badge.first().waitFor({ timeout: 40_000 });
  await shot("rite-agent-badge");
});
