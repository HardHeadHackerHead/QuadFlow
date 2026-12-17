// E2E: answers to pages shown with `quadflow show` (Agent Chat 0.5, plugin API 1.11).
//
// Never reads or writes the real ~/.claude: an init script answers Agent Chat's
// `agents.sessionRoots` / `agents.sessionFile` with a fake transcript under the temp folder (inside
// the home folder, so the chat reads it through its `home` fs scope). The pages are made with the
// built CLI (isolated data dir, scratch projects), the transcript runs `quadflow show` on them.
// Nothing opens the user's browser (the pages have no links; "Show file" is never clicked).
//
// Covers: a plain form saves a draft while typing; switching projects and back restores it;
// `show answer <id> --wait` makes the card say "Waiting for your answer" and returns when the user
// submits; Edit answer makes a new revision; a wait in another project shows a toast and a badge
// on that project, and both go away when the wait ends (also when its process is killed).
//
// Run: node --test scripts/ui/agent-chat-show.test.mjs   (needs a debug exe: npm run build:dev-exe)
// Screenshots: QF_UI_SHOTS_DIR (default: the run dir).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { launch } from "./harness.mjs";
import { useFirstPartyPlugins } from "./dev-plugins.mjs";

let s;
let projectA;
let projectB;
let sessionsRoot;
const pages = {};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(fn, { timeout = 20_000, interval = 250, msg = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await fn().catch(() => null);
    if (last) return last;
    await sleep(interval);
  }
  throw new Error(`timed out waiting for ${msg}`);
}

async function shot(name, id) {
  if (!s) return;
  try {
    if (id) await card(id).scrollIntoViewIfNeeded().catch(() => {});
    await s.screenshot(path.join(process.env.QF_UI_SHOTS_DIR || s.runDir, `${name}.png`));
  } catch {
    /* best effort */
  }
}

const cliEnv = () => ({
  ...process.env,
  QUADFLOW_PROFILE: "dev",
  QUADFLOW_DATA_DIR: path.join(s.runDir, "data"),
  QUADFLOW_SECRETS_BACKEND: "memory",
  CLAUDECODE: "1",
});

/** The built CLI in `cwd` (one of the scratch projects). */
function qf(args, cwd, { status = 0 } = {}) {
  const r = spawnSync(s.exe, args, { cwd, encoding: "utf8", timeout: 120_000, env: cliEnv() });
  if (r.error) throw r.error;
  assert.equal(r.status, status, `quadflow ${args.join(" ")} → exit ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

/** `show answer <id> --wait <s> --json` in the background: { child, done: Promise<{code, out}> }. */
function waitInBackground(id, cwd, seconds) {
  const child = spawn(s.exe, ["show", "answer", id, "--wait", String(seconds), "--json"], { cwd, env: cliEnv() });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const done = new Promise((resolve) => child.on("exit", (code) => resolve({ code, out })));
  return { child, done };
}

// A plain form on one page (steps off: three questions would otherwise be asked one at a time;
// agent-chat-pages.test.mjs covers the step-by-step flow).
const ASK = `<title>Pick a layout</title>
<style>label{display:block;margin:4px 0} textarea{width:100%;height:60px}</style>
<form data-qf-steps="off">
  <label><input type="radio" name="layout" value="sidebar"> Sidebar</label>
  <label><input type="radio" name="layout" value="tabs"> Tabs</label>
  <label><input type="checkbox" name="extras" value="search"> Search</label>
  <label><input type="checkbox" name="extras" value="shortcuts"> Shortcuts</label>
  <textarea name="notes" placeholder="Anything else?"></textarea>
  <button id="send">Submit</button>
</form>`;

const nonalnumDash = (p) => p.replace(/[^A-Za-z0-9]/g, "-");

/** A Claude Code transcript in which the agent ran `quadflow show` (its real output). */
function writeTranscript(project, sessionId, showOutput) {
  const dir = path.join(sessionsRoot, nonalnumDash(project));
  fs.mkdirSync(dir, { recursive: true });
  const at = (n) => new Date(Date.UTC(2026, 11, 16, 10, 0, n)).toISOString();
  const base = { cwd: project, sessionId, version: "2.1.0", gitBranch: "main" };
  const lines = [
    { ...base, type: "user", uuid: "u1", timestamp: at(0), message: { role: "user", content: "Which layout do you want? Show me options." } },
    { ...base, type: "assistant", uuid: "a1", timestamp: at(1), message: { role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "quadflow show ask.html", description: "Ask for a layout" } }] } },
    { ...base, type: "user", uuid: "u2", timestamp: at(2), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: showOutput }] } },
    { ...base, type: "assistant", uuid: "a2", timestamp: at(3), message: { role: "assistant", content: [{ type: "text", text: "Pick one in the page above and submit it." }] } },
  ];
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

/**
 * Page-side: make Agent Chat's session lookups answer from the fake root (never ~/.claude). The
 * plugin's context object is shared by its tiles; it is reached through the tile's React props.
 */
function patchChatCtx({ root, home }) {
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
  return true;
}

const paletteInput = () => s.page.locator('input[placeholder="Type a command or search..."]');

async function switchProject(dir) {
  await s.eval((d) => {
    window.__QF_TEST_PICK_FOLDER__ = () => d;
    // A page frame may have the keyboard focus: give it back to the app (Ctrl+K).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, dir);
  await waitUntil(async () => {
    if (!(await paletteInput().isVisible().catch(() => false))) {
      await s.press("Control+k");
      await paletteInput().waitFor({ state: "visible", timeout: 5_000 });
    }
    if ((await paletteInput().inputValue()) !== "Switch Project") await paletteInput().fill("Switch Project");
    await sleep(200);
    return s.page.evaluate(() =>
      [...document.querySelectorAll("div.cursor-pointer")].some((r) => r.className.includes("border-vibe-primary") && r.textContent.trim().startsWith("Switch Project")),
    );
  }, { timeout: 15_000, interval: 300, msg: "'Switch Project...' selected" });
  await s.press("Enter");
  await paletteInput().waitFor({ state: "hidden", timeout: 5_000 });
  await waitUntil(() => isActive(dir), { msg: `project ${path.basename(dir)} open` });
  await sleep(1000); // the workspace settles
}

/** Is the project at `dir` the active one? */
const isActive = (dir) =>
  s.eval(async (d) => {
    const p = await window.__TAURI_INTERNALS__.invoke("projects_active");
    return !!p && p.root.toLowerCase() === d.toLowerCase();
  }, dir);

const chatTiles = () => s.page.locator('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');

async function openAgentChat() {
  const before = await chatTiles().count();
  await waitUntil(async () => {
    if (!(await paletteInput().isVisible())) await s.press("Control+k");
    return paletteInput().isVisible();
  }, { msg: "the palette" });
  await paletteInput().fill("Agent Chat");
  const row = s.page.locator("div.cursor-pointer", { hasText: /Agent Chat/ }).first();
  await row.waitFor({ state: "visible", timeout: 30_000 });
  await row.click();
  await waitUntil(async () => (await chatTiles().count()) > before, { msg: "an Agent Chat tile" });
  await waitUntil(() => s.eval(patchChatCtx, { root: sessionsRoot, home: os.homedir() }), { msg: "Agent Chat's context" });
  // List again with the fake roots.
  const refresh = s.page.locator('[data-testid="agent-chat-browser"] button', { hasText: "Refresh" }).first();
  if (await refresh.isVisible().catch(() => false)) await refresh.click();
  await s.page.locator('[data-testid="agent-chat-session"]').first().waitFor({ state: "visible", timeout: 20_000 });
}

/** The card of a render and the frame that shows its page. */
const card = (id) => s.page.locator(`[data-render="${id}"]`).first();
async function pageFrame(id) {
  return waitUntil(async () => {
    const handle = await card(id).locator("iframe.qf-ac__htmlframe").first().elementHandle();
    const f = handle && (await handle.contentFrame());
    if (!f) return null;
    return (await f.evaluate(() => !!window.qf).catch(() => false)) ? f : null;
  }, { timeout: 30_000, msg: `the page of ${id}` });
}

// Pages live in Agent Chat's app-wide store (pluginData, since 0.6), whatever the project.
const answerFile = (_project, id) => path.join(s.runDir, "data", "plugin-data", "agent-chat", "renders", `${id}.answer.json`);
const readAnswer = (project, id) => (fs.existsSync(answerFile(project, id)) ? JSON.parse(fs.readFileSync(answerFile(project, id), "utf8")) : null);

before(async () => {
  s = await launch();
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  projectA = fs.realpathSync.native(s.projectDir);
  projectB = fs.realpathSync.native(fs.mkdtempSync(path.join(path.dirname(s.projectDir), "project-b-")));
  // Inside the home folder (the chat reads transcripts through its `home` scope), never ~/.claude.
  sessionsRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "qf-ac-sessions-")));
  assert.ok(sessionsRoot.toLowerCase().startsWith(os.homedir().toLowerCase()), "the fake sessions live under the home folder");
  assert.ok(!sessionsRoot.toLowerCase().includes(`${path.sep}.claude`), "not in ~/.claude");

  await useFirstPartyPlugins(s, ["agent-chat"], {
    beforeReload: async (sx) => {
      // New projects open with one plain terminal (the built-in default launches an agent CLI).
      await sx.eval(async () => {
        const inv = window.__TAURI_INTERNALS__.invoke;
        await inv("settings_set", { namespace: "shell", key: "defaultWorkspace.panes", value: [{ id: "p1", type: "terminal" }] });
        await inv("settings_set", { namespace: "shell", key: "defaultWorkspace.layoutTree", value: JSON.stringify("p1") });
      });
    },
  });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });

  // Project B exists as a QuadFlow project (open it once), then back to A.
  await switchProject(projectB);
  await switchProject(projectA);

  for (const [key, dir] of [["A", projectA], ["B", projectB]]) {
    fs.writeFileSync(path.join(dir, "ask.html"), ASK);
    const out = qf(["show", "ask.html"], dir);
    const id = /\(([^()\s]+)\)\r?\n/.exec(out)?.[1];
    assert.ok(id, out);
    assert.match(out, new RegExp(`Id: ${id}`), "the id is printed for chaining");
    pages[key] = id;
    writeTranscript(dir, key === "A" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222", out.trim());
  }
});

after(async () => {
  await shot("ac-show-final");
  if (s?.pageErrors.length) console.log("page errors:", JSON.stringify(s.pageErrors, null, 2));
  if (s) {
    console.log(`artifacts: ${s.runDir}`);
    await s.close();
  }
  if (sessionsRoot) fs.rmSync(sessionsRoot, { recursive: true, force: true });
});

test("no answer yet: `show answer` exits 3 with answered:false", () => {
  const out = qf(["show", "answer", pages.A, "--json"], projectA, { status: 3 });
  const v = JSON.parse(out);
  assert.equal(v.ok, true);
  assert.deepEqual([v.data.answered, v.data.status, v.data.title], [false, "none", "Pick a layout"]);
  qf(["show", "answer", "20261216-000000-zzzz-nope"], projectA, { status: 3 });
});

test("a plain form saves a draft while typing", async () => {
  await openAgentChat();
  await s.page.locator('[data-testid="agent-chat-session"]').first().click();
  await card(pages.A).waitFor({ state: "visible", timeout: 30_000 });
  const f = await pageFrame(pages.A);
  await f.locator('input[value="tabs"]').check();
  await f.locator('input[value="search"]').check();
  await f.locator('textarea[name="notes"]').fill("dark mode please");
  const a = await waitUntil(async () => {
    const x = readAnswer(projectA, pages.A);
    return x?.data?.notes === "dark mode please" ? x : null;
  }, { msg: "the draft on disk" });
  assert.equal(a.status, "draft");
  assert.deepEqual(a.data, { layout: "tabs", extras: ["search"], notes: "dark mode please" });
  assert.match(await card(pages.A).innerText(), /Draft saved/);
  const draftOut = JSON.parse(qf(["show", "answer", pages.A, "--json", "--draft"], projectA, { status: 3 }));
  assert.deepEqual([draftOut.data.status, draftOut.data.draft.data.notes], ["draft", "dark mode please"]);
  await shot("ac-show-01-draft", pages.A);
});

test("switching projects and back restores the draft in the page", async () => {
  await switchProject(projectB);
  await switchProject(projectA);
  await card(pages.A).waitFor({ state: "visible", timeout: 30_000 });
  const f = await pageFrame(pages.A);
  await waitUntil(() => f.evaluate(() => document.querySelector('textarea[name="notes"]').value === "dark mode please"), { msg: "notes restored" });
  assert.equal(await f.locator('input[value="tabs"]').isChecked(), true);
  assert.equal(await f.locator('input[value="search"]').isChecked(), true);
  assert.equal(await f.locator('input[value="shortcuts"]').isChecked(), false);
  assert.equal(await f.evaluate(() => window.qf.answer?.status), "draft");
  await shot("ac-show-02-restored", pages.A);
});

test("`show answer --wait` shows Waiting and returns when the user submits", async () => {
  const w = waitInBackground(pages.A, projectA, 60);
  await waitUntil(async () => (await card(pages.A).getAttribute("data-waiting")) === "1", { timeout: 30_000, msg: "Waiting badge" });
  assert.match(await card(pages.A).innerText(), /Waiting for your answer/);
  assert.equal(await card(pages.A).locator('[data-testid="show-skip"]').count(), 1, "Skip while waiting");
  await shot("ac-show-03-waiting", pages.A);
  const f = await pageFrame(pages.A);
  await f.locator("#send").click();
  const r = await w.done;
  assert.equal(r.code, 0, r.out);
  const v = JSON.parse(r.out.trim().split(/\r?\n/).pop());
  assert.deepEqual([v.data.answered, v.data.status], [true, "submitted"]);
  assert.deepEqual(v.data.data, { layout: "tabs", extras: ["search"], notes: "dark mode please" });
  await waitUntil(async () => (await card(pages.A).getAttribute("data-answer")) === "submitted", { msg: "Answered badge" });
  await waitUntil(async () => (await card(pages.A).getAttribute("data-waiting")) !== "1", { msg: "no longer waiting" });
  assert.match(await card(pages.A).innerText(), /✓ Answered/);
  // The answer went to the waiting agent: the card says so (no "Tell the agent").
  assert.match(await card(pages.A).innerText(), /Sent to the agent/);
  assert.equal(await card(pages.A).locator('[data-testid="show-tell"]').count(), 0);
  assert.equal(await f.locator('textarea[name="notes"]').isDisabled(), true, "the answered form is locked");
  assert.ok(!fs.existsSync(answerFile(projectA, pages.A).replace(".answer.json", ".waiting.json")), "the marker is removed");
  await shot("ac-show-04-answered", pages.A);
});

test("Edit answer: a new revision; the agent keeps the old answer until the new submit", async () => {
  await card(pages.A).locator('[data-testid="show-edit"]').click();
  const f = await pageFrame(pages.A);
  await waitUntil(async () => !(await f.locator('textarea[name="notes"]').isDisabled()), { msg: "unlocked" });
  await f.locator('input[value="sidebar"]').check();
  // While editing, the agent still gets the submitted answer.
  await waitUntil(async () => readAnswer(projectA, pages.A)?.status === "draft", { msg: "editing draft" });
  const mid = JSON.parse(qf(["show", "answer", pages.A, "--json"], projectA));
  assert.deepEqual([mid.data.status, mid.data.data.layout, mid.data.editing], ["submitted", "tabs", true]);
  await f.locator("#send").click();
  await waitUntil(async () => readAnswer(projectA, pages.A)?.status === "submitted", { msg: "resubmitted" });
  const v = JSON.parse(qf(["show", "answer", pages.A, "--json"], projectA));
  assert.equal(v.data.data.layout, "sidebar");
  assert.ok(v.data.revision > mid.data.revision);
  // The session browser has no composer: no "Tell the agent?" there (a terminal's chat offers it).
  await waitUntil(async () => /Answer saved/.test(await card(pages.A).innerText()), { msg: "Answer saved" });
  assert.equal(await card(pages.A).locator('[data-testid="show-tell"]').count(), 0);
  await shot("ac-show-05-edited", pages.A);
});

test("a wait in another project: toast with Go there and a badge, gone when the wait ends", async () => {
  const projectBId = await s.eval(async (root) => {
    const list = await window.__TAURI_INTERNALS__.invoke("projects_list");
    return list.find((p) => p.root.toLowerCase() === root.toLowerCase())?.id ?? null;
  }, projectB);
  assert.ok(projectBId, "project B is registered");
  // Show the sidebar (keys go to the app, not a page frame).
  await s.eval(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await waitUntil(async () => {
    if (await s.page.locator('button[title="Keep terminals alive when switching projects"]').first().isVisible().catch(() => false)) return true;
    await s.press("Control+Shift+B");
    await sleep(500);
    return false;
  }, { msg: "the project sidebar", interval: 300 });

  const w = waitInBackground(pages.B, projectB, 60);
  const toasts = s.page.locator('[data-testid="project-attention-toasts"]');
  await toasts.waitFor({ state: "visible", timeout: 30_000 });
  assert.match(await toasts.innerText(), /Claude in project-b-\S+ is waiting for your answer: Pick a layout/);
  const badge = s.page.locator(`[data-testid="project-attention-badge"][data-project-id="${projectBId}"]`);
  await badge.waitFor({ state: "visible", timeout: 15_000 });
  await shot("ac-show-06-toast-badge");

  // Killing the waiting command ends the badge (its process is gone), before the marker expires.
  w.child.kill();
  await w.done;
  await waitUntil(async () => (await badge.count()) === 0, { timeout: 20_000, msg: "badge gone after the wait was killed" });
  await waitUntil(async () => (await toasts.count()) === 0, { msg: "the toast goes with it" });

  // A new wait, answered from project B through Go there.
  const w2 = waitInBackground(pages.B, projectB, 60);
  await badge.waitFor({ state: "visible", timeout: 15_000 });
  const go = toasts.locator("button", { hasText: "Go there" }).first();
  await go.waitFor({ state: "visible", timeout: 15_000 });
  await go.click();
  await waitUntil(() => isActive(projectB), { msg: "switched to project B" });
  await sleep(1000);
  await openAgentChat();
  await s.page.locator('[data-testid="agent-chat-session"]').first().click();
  await card(pages.B).waitFor({ state: "visible", timeout: 30_000 });
  await waitUntil(async () => (await card(pages.B).getAttribute("data-waiting")) === "1", { msg: "B waiting" });
  await pageFrame(pages.B);
  await waitUntil(async () => (await card(pages.B).locator(".qf-ac__htmlloading").count()) === 0, { msg: "B's page shown" });
  assert.equal(await toasts.count(), 0, "no toast for the open project");
  await shot("ac-show-07-project-b-waiting", pages.B);
  await card(pages.B).locator('[data-testid="show-skip"]').click();
  const r = await w2.done;
  assert.equal(r.code, 0, r.out);
  const v = JSON.parse(r.out.trim().split(/\r?\n/).pop());
  assert.deepEqual([v.data.answered, v.data.status], [true, "declined"]);
  await waitUntil(async () => (await badge.count()) === 0, { msg: "badge gone after the answer" });
  await waitUntil(async () => (await card(pages.B).getAttribute("data-answer")) === "declined", { msg: "Skipped badge" });
  await shot("ac-show-08-skipped", pages.B);
});
