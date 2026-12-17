// Shared setup for GUI tests of Agent Chat's `quadflow show` pages (agent-chat-pages.test.mjs).
//
// Never reads or writes the real ~/.claude: a fake Claude Code transcript lives in a temp folder
// under the home folder, and the chat's session lookups are answered from it through its context
// object (patchChatCtx). Pages are made with the built CLI (isolated data dir, scratch project).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitUntil(fn, { timeout = 20_000, interval = 250, msg = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await fn().catch(() => null);
    if (last) return last;
    await sleep(interval);
  }
  throw new Error(`timed out waiting for ${msg}`);
}

export const cliEnv = (s) => ({
  ...process.env,
  QUADFLOW_PROFILE: "dev",
  QUADFLOW_DATA_DIR: path.join(s.runDir, "data"),
  QUADFLOW_SECRETS_BACKEND: "memory",
  CLAUDECODE: "1",
});

/** The built CLI in `cwd` (a scratch project); asserts the exit code. */
export function qf(s, args, cwd, { status = 0 } = {}) {
  const r = spawnSync(s.exe, args, { cwd, encoding: "utf8", timeout: 120_000, env: cliEnv(s) });
  if (r.error) throw r.error;
  assert.equal(r.status, status, `quadflow ${args.join(" ")} → exit ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

/** A temp folder for fake transcripts: inside the home folder (the chat reads them through its home scope), never ~/.claude. */
export function makeSessionsRoot() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "qf-ac-sessions-")));
  assert.ok(root.toLowerCase().startsWith(os.homedir().toLowerCase()), "the fake sessions live under the home folder");
  assert.ok(!root.toLowerCase().includes(`${path.sep}.claude`), "not in ~/.claude");
  return root;
}

const nonalnumDash = (p) => p.replace(/[^A-Za-z0-9]/g, "-");

/** A Claude Code transcript in which the agent ran `quadflow show` once per entry of `calls` ({ command, output }). */
export function writeTranscript(sessionsRoot, project, sessionId, calls) {
  const dir = path.join(sessionsRoot, nonalnumDash(project));
  fs.mkdirSync(dir, { recursive: true });
  const at = (n) => new Date(Date.UTC(2026, 11, 16, 10, 0, 0) + n * 1000).toISOString();
  const base = { cwd: project, sessionId, version: "2.1.0", gitBranch: "main" };
  const lines = [{ ...base, type: "user", uuid: "u0", timestamp: at(0), message: { role: "user", content: "Show me the pages." } }];
  calls.forEach((c, i) => {
    lines.push({ ...base, type: "assistant", uuid: `a${i}`, timestamp: at(2 * i + 1), message: { role: "assistant", content: [{ type: "tool_use", id: `tu${i}`, name: "Bash", input: { command: c.command, description: "Show a page" } }] } });
    lines.push({ ...base, type: "user", uuid: `r${i}`, timestamp: at(2 * i + 2), message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tu${i}`, content: c.output }] } });
  });
  lines.push({ ...base, type: "assistant", uuid: "end", timestamp: at(2 * calls.length + 1), message: { role: "assistant", content: [{ type: "text", text: "That's all of them." }] } });
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

/** Page-side: make Agent Chat's session lookups answer from the fake root (never ~/.claude). */
export function patchChatCtx({ root, home }) {
  const host = document.querySelector('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');
  if (!host) return false;
  const key = Object.keys(host).find((k) => k.startsWith("__reactFiber$"));
  const queue = [host[key]];
  let ctx = null;
  for (let n = 0; queue.length && n < 20000; n++) {
    const f = queue.shift();
    if (!f) continue;
    const c = f.memoizedProps?.ctx;
    if (c?.agents && c.plugin?.id === "agent-chat") {
      ctx = c;
      break;
    }
    if (f.child) queue.push(f.child);
    if (f.sibling && n > 0) queue.push(f.sibling);
  }
  if (!ctx) return false;
  if (ctx.agents.__qfFake) return true;
  ctx.agents.__qfFake = true;
  ctx.agents.sessionRoots = async () => [{ providerId: "claude-code", root, glob: "*/*.jsonl", cwdSegments: 1 }];
  ctx.agents.sessionFile = async (o) => {
    const abs = [root, String(o.cwd).replace(/[^A-Za-z0-9]/g, "-"), `${o.sessionId}.jsonl`].join("\\");
    return { path: abs, homePath: abs.slice(home.length + 1).split("\\").join("/"), size: 1, modifiedAt: Date.now() };
  };
  // Nothing a test does may open the user's browser or a file manager.
  ctx.shell.__opened = [];
  ctx.shell.openExternal = async (url) => void ctx.shell.__opened.push(String(url));
  ctx.shell.revealInFileManager = async (p) => void ctx.shell.__opened.push(String(p));
  return true;
}

export const paletteInput = (s) => s.page.locator('input[placeholder="Type a command or search..."]');

export async function runFromPalette(s, query) {
  await waitUntil(async () => {
    if (!(await paletteInput(s).isVisible())) await s.press("Control+k");
    return paletteInput(s).isVisible();
  }, { timeout: 30_000, interval: 1000, msg: "the command palette" });
  await paletteInput(s).fill(query);
  await sleep(500);
  await s.press("Enter");
  await paletteInput(s).waitFor({ state: "hidden", timeout: 10_000 });
}

/** Open Agent Chat from the palette (the session browser) with the fake sessions. */
export async function openAgentChat(s, sessionsRoot) {
  const tiles = () => s.page.locator('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');
  const before = await tiles().count();
  await waitUntil(async () => {
    if (!(await paletteInput(s).isVisible())) await s.press("Control+k");
    return paletteInput(s).isVisible();
  }, { msg: "the palette" });
  await paletteInput(s).fill("Agent Chat");
  const row = s.page.locator("div.cursor-pointer", { hasText: /Agent Chat/ }).first();
  await row.waitFor({ state: "visible", timeout: 30_000 });
  await row.click();
  await waitUntil(async () => (await tiles().count()) > before, { msg: "an Agent Chat tile" });
  await waitUntil(() => s.eval(patchChatCtx, { root: sessionsRoot, home: os.homedir() }), { msg: "Agent Chat's context" });
  const refresh = s.page.locator('[data-testid="agent-chat-browser"] button', { hasText: "Refresh" }).first();
  if (await refresh.isVisible().catch(() => false)) await refresh.click();
  await s.page.locator('[data-testid="agent-chat-session"]').first().waitFor({ state: "visible", timeout: 20_000 });
}

/** The card of a render, and the frame that shows its page (once its bridge runs). */
export const card = (s, id) => s.page.locator(`[data-render="${id}"]`).first();

/**
 * Scroll the chat until the card of render `id` is mounted (the list is virtualized: cards far
 * from the view are not in the DOM), then into view.
 */
export async function revealCard(s, id) {
  const scroller = '[data-testid="agent-chat-scroll"]';
  const step = (where) =>
    s.eval(([sel, w]) => {
      const sc = document.querySelector(sel);
      if (!sc) return false;
      const before = sc.scrollTop;
      if (w === "top") sc.scrollTop = 0;
      else sc.scrollTop = before + sc.clientHeight * 0.7;
      return sc.scrollTop !== before || w === "top";
    }, [scroller, where]);
  if (!(await card(s, id).count())) {
    await step("top");
    await sleep(250);
    for (let i = 0; i < 600 && !(await card(s, id).count()); i++) {
      if (!(await step("down"))) break;
      await sleep(120);
    }
  }
  await card(s, id).waitFor({ state: "attached", timeout: 10_000 });
  await card(s, id).scrollIntoViewIfNeeded();
  return card(s, id);
}
export async function pageFrame(s, id) {
  return waitUntil(async () => {
    const handle = await card(s, id).locator("iframe.qf-ac__htmlframe").first().elementHandle();
    const f = handle && (await handle.contentFrame());
    if (!f) return null;
    return (await f.evaluate(() => !!window.qf).catch(() => false)) ? f : null;
  }, { timeout: 30_000, msg: `the page of ${id}` });
}

/** The render id in `quadflow show` output. */
export function shownId(out) {
  const id = /\(([^()\s]+)\)\r?\n/.exec(out)?.[1];
  assert.ok(id, out);
  return id;
}

/** New projects open with one plain terminal (the built-in default launches an agent CLI). */
export async function plainDefaultWorkspace(sx) {
  await sx.eval(async () => {
    const inv = window.__TAURI_INTERNALS__.invoke;
    await inv("settings_set", { namespace: "shell", key: "defaultWorkspace.panes", value: [{ id: "p1", type: "terminal" }] });
    await inv("settings_set", { namespace: "shell", key: "defaultWorkspace.layoutTree", value: JSON.stringify("p1") });
  });
}

/** Agent Chat's app-wide page store of the launched app (`pluginData renders/`, src/show/store.ts). */
export const storeRenders = (s) => path.join(s.runDir, "data", "plugin-data", "agent-chat", "renders");

/** The pin file of a project in the app-wide store (same key as src/show/store.ts `pinsRelPath`). */
export function pinsFile(s, root) {
  let n = root.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (/^[a-z]:(\/|$)/i.test(n)) n = n.toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < n.length; i++) {
    h ^= n.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const base = (n.split("/").pop() ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return path.join(s.runDir, "data", "plugin-data", "agent-chat", "pins", `${base ? `${base}-` : ""}${h.toString(16).padStart(8, "0")}.json`);
}
