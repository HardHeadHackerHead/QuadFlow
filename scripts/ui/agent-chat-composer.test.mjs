// E2E: the composer draft of an Agent Chat terminal view survives a project switch (the chat
// remounts) and is cleared when the message is sent.
//
// The chat is opened on the scratch project's plain shell terminal with a fake agent binding (a
// fake Claude Code transcript under a temp folder): no agent runs, ~/.claude is never touched,
// and "sending" types a harmless `echo` into that shell. Nothing is opened outside the app (the
// chat's shell calls are stubbed and checked at the end).
//
// Run: node --test scripts/ui/agent-chat-composer.test.mjs   (needs a debug exe: npm run build:dev-exe)

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch } from "./harness.mjs";
import { useFirstPartyPlugins } from "./dev-plugins.mjs";
import { makeSessionsRoot, openAgentChat, paletteInput, plainDefaultWorkspace, sleep, waitUntil, writeTranscript } from "./agent-chat-fixture.mjs";

let s;
let project;
let projectB;
let sessionsRoot;
let terminalId;
const SESSION = "55555555-5555-4555-8555-555555555555";

const isActive = (dir) =>
  s.eval(async (d) => {
    const p = await window.__TAURI_INTERNALS__.invoke("projects_active");
    return !!p && p.root.toLowerCase() === d.toLowerCase();
  }, dir);

async function switchProject(dir) {
  await s.eval((d) => {
    window.__QF_TEST_PICK_FOLDER__ = () => d;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, dir);
  await waitUntil(async () => {
    if (!(await paletteInput(s).isVisible().catch(() => false))) {
      await s.press("Control+k");
      await paletteInput(s).waitFor({ state: "visible", timeout: 5_000 });
    }
    if ((await paletteInput(s).inputValue()) !== "Switch Project") await paletteInput(s).fill("Switch Project");
    await sleep(200);
    return s.page.evaluate(() => [...document.querySelectorAll("div.cursor-pointer")].some((r) => r.className.includes("border-vibe-primary") && r.textContent.trim().startsWith("Switch Project")));
  }, { timeout: 15_000, interval: 300, msg: "'Switch Project...' selected" });
  await s.press("Enter");
  await paletteInput(s).waitFor({ state: "hidden", timeout: 5_000 });
  await waitUntil(() => isActive(dir), { msg: `project ${path.basename(dir)} open` });
  await sleep(1000);
}

/** Agent Chat's plugin context, found through a mounted chat tile. */
function chatCtx() {
  for (const host of document.querySelectorAll('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]')) {
    const key = Object.keys(host).find((k) => k.startsWith("__reactFiber$"));
    const queue = [host[key]];
    for (let n = 0; queue.length && n < 20000; n++) {
      const f = queue.shift();
      if (!f) continue;
      const c = f.memoizedProps?.ctx;
      if (c?.ui && c.plugin?.id === "agent-chat") return c;
      if (f.child) queue.push(f.child);
      if (f.sibling && n > 0) queue.push(f.sibling);
    }
  }
  return null;
}

const composer = () => s.page.locator('[data-plugin-tile="chat"] .qf-ac__textarea').first();

before(async () => {
  s = await launch();
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  project = fs.realpathSync.native(s.projectDir);
  projectB = fs.realpathSync.native(fs.mkdtempSync(path.join(path.dirname(s.projectDir), "project-b-")));
  sessionsRoot = makeSessionsRoot();
  await useFirstPartyPlugins(s, ["agent-chat"], { beforeReload: plainDefaultWorkspace });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  await switchProject(projectB);
  await switchProject(project);
  writeTranscript(sessionsRoot, project, SESSION, []);
  await openAgentChat(s, sessionsRoot);
  // A plain shell terminal of the project (the chat's composer writes into it).
  await s.page.locator('button[title^="Terminal"]').first().click();
  terminalId = await waitUntil(
    () => s.eval(async () => (await window.__TAURI_INTERNALS__.invoke("list_terminals")).map((t) => t.id)[0] ?? null),
    { timeout: 30_000, msg: "the project's terminal" },
  );
  // The chat view of that terminal, as if an agent ran in it (its session: the fake transcript).
  await s.eval(
    async ([fn, id, cwd, sessionId]) => {
      const ctx = new Function(`return (${fn})`)()();
      await ctx.ui.openTile("chat", { state: { terminal: { id, cwd, agent: { providerId: "claude-code", sessionId } } }, placement: "split-active" });
    },
    [chatCtx.toString(), terminalId, project, SESSION],
  );
  await composer().waitFor({ state: "visible", timeout: 30_000 });
});

after(async () => {
  if (s?.pageErrors.length) console.log("page errors:", JSON.stringify(s.pageErrors.slice(0, 10), null, 2));
  if (s) {
    console.log(`artifacts: ${s.runDir}`);
    await s.close();
  }
  if (sessionsRoot) fs.rmSync(sessionsRoot, { recursive: true, force: true });
});

test("a typed draft survives a project switch (text and caret); sending clears it", async () => {
  const text = "echo qf-draft-check\nsecond line of the draft";
  await composer().click();
  await composer().fill(text);
  // The caret at the start of the second line (as the user moves it).
  await composer().press("Home");
  await waitUntil(() => composer().evaluate((el) => el.selectionStart === 20), { msg: "caret moved" });
  await sleep(800); // remembered at once in memory, stored 500 ms after the last change
  await switchProject(projectB);
  await switchProject(project);
  await composer().waitFor({ state: "visible", timeout: 30_000 });
  await waitUntil(async () => (await composer().inputValue()) === text, { msg: "the draft is back" });
  assert.equal(await composer().evaluate((el) => el.selectionStart), 20, "the caret where it was");

  // Send: the draft goes, and stays gone after another remount.
  await composer().fill("echo qf-draft-sent");
  await composer().press("Enter");
  await waitUntil(async () => (await composer().inputValue()) === "", { msg: "the composer emptied" });
  await sleep(800);
  await switchProject(projectB);
  await switchProject(project);
  await composer().waitFor({ state: "visible", timeout: 30_000 });
  await sleep(1000);
  assert.equal(await composer().inputValue(), "", "no draft after sending");
  const opened = await s.eval(() => {
    for (const host of document.querySelectorAll('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]')) {
      const key = Object.keys(host).find((k) => k.startsWith("__reactFiber$"));
      const queue = [host[key]];
      for (let n = 0; queue.length && n < 20000; n++) {
        const f = queue.shift();
        const c = f?.memoizedProps?.ctx;
        if (c?.shell?.__opened) return c.shell.__opened;
        if (f?.child) queue.push(f.child);
        if (f?.sibling && n > 0) queue.push(f.sibling);
      }
    }
    return [];
  });
  assert.deepEqual(opened, [], "nothing was opened outside the app");
});
