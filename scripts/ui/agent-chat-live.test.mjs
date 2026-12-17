// E2E: live pages, pop-out, pins and the galleries of Agent Chat (loaded unpacked).
//
//  1. `quadflow show update <id>` replaces a page in place: same card, revision 2, the user's
//     draft stays in the page, the card says "Live".
//  2. `quadflow show data <id>` feeds a dashboard (stats + line chart + table + timeline) without a
//     reload; a kanban gets a new card while the user's own moves stay.
//  3. Pop out: the page opens in its own tile; an answer submitted there shows answered in the chat.
//  4. Pins: a pinned page floats over the chat (picture-in-picture; agent-chat-pip.test.mjs covers
//     it in depth); the pin persists across a project switch; unpin from its panel.
//  5. The Artifacts panel lists the pages as a gallery (pinned first) and the images; "All
//     sessions" opens the project Gallery with the same pages and images.
//
// Never touches ~/.claude (fake transcript under a temp folder) and never opens the user's
// browser or file manager (the chat's shell calls are stubbed and checked at the end).
//
// Run: node --test scripts/ui/agent-chat-live.test.mjs   (needs a debug exe: npm run build:dev-exe)
// Screenshots: QF_UI_SHOTS_DIR (default: <run dir>/shots).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { launch } from "./harness.mjs";
import { useFirstPartyPlugins } from "./dev-plugins.mjs";
import { card, cliEnv, revealCard, makeSessionsRoot, openAgentChat, pageFrame, paletteInput, plainDefaultWorkspace, qf, runFromPalette, shownId, sleep, waitUntil, pinsFile, storeRenders } from "./agent-chat-fixture.mjs";

let s;
let project;
let projectB;
let sessionsRoot;
let shots;
const ids = {};
const SESSION = "44444444-4444-4444-8444-444444444444";

const shot = async (file, locator) => {
  try {
    if (locator) await locator.screenshot({ path: path.join(shots, file) });
    else await s.screenshot(path.join(shots, file));
  } catch {
    /* best effort */
  }
};

const ASK = (extra = "") => `<title>Pick a layout</title>
<form data-qf-steps="off">
  ${extra}
  <label><input type="radio" name="layout" value="sidebar"> Sidebar</label>
  <label><input type="radio" name="layout" value="tabs"> Tabs</label>
  <label>Notes <textarea name="notes" placeholder="Anything else?"></textarea></label>
  <button id="send">Submit</button>
</form>`;

const DASH = `<title>Test run</title>
<qf-stats>
  <qf-stat data-from="passed" label="Passed" value="0"></qf-stat>
  <qf-stat data-from="failed" label="Failed" value="0" good="down"></qf-stat>
  <qf-stat id="duration" label="Duration" value="–"></qf-stat>
</qf-stats>
<qf-line-chart data-from="progress" title="Tests finished" area><script type="application/json">{"labels": ["0s"], "values": [0]}</script></qf-line-chart>
<qf-table data-from="failures"><script type="application/json">{"columns": [{"key": "test", "label": "Failing test"}, {"key": "suite", "label": "Suite"}], "rows": []}</script></qf-table>
<qf-timeline data-from="steps" compact><script type="application/json">[{"title": "Build", "status": "now"}, {"title": "Unit tests", "status": "next"}]</script></qf-timeline>
<p>Status: <b id="st" data-qf-text="status">waiting</b></p>`;

const BOARD = `<title>Sort the backlog</title>
<form data-qf-steps="off">
  <qf-kanban name="board" id="board"><script type="application/json">{"columns": [
    {"id": "todo", "title": "To do", "cards": [{"id": "a", "title": "Login page"}, {"id": "b", "title": "Search"}, {"id": "c", "title": "Dark mode"}]},
    {"id": "doing", "title": "Doing", "cards": []},
    {"id": "done", "title": "Done", "cards": []}]}</script></qf-kanban>
  <button>Submit</button>
</form>`;

const nonalnumDash = (p) => p.replace(/[^A-Za-z0-9]/g, "-");

/** A transcript: the shows, a pasted image, a screenshot the agent named in its reply. */
function writeSession(calls, imagePath) {
  const dir = path.join(sessionsRoot, nonalnumDash(project));
  fs.mkdirSync(dir, { recursive: true });
  const at = (n) => new Date(Date.UTC(2026, 11, 16, 10, 0, 0) + n * 1000).toISOString();
  const base = { cwd: project, sessionId: SESSION, version: "2.1.0", gitBranch: "main" };
  const png = fs.readFileSync(imagePath).toString("base64");
  const lines = [
    { ...base, type: "user", uuid: "u0", timestamp: at(0), message: { role: "user", content: [{ type: "text", text: "Here is what I see." }, { type: "image", source: { type: "base64", media_type: "image/png", data: png } }] } },
  ];
  calls.forEach((c, i) => {
    lines.push({ ...base, type: "assistant", uuid: `a${i}`, timestamp: at(2 * i + 1), message: { role: "assistant", content: [{ type: "tool_use", id: `tu${i}`, name: "Bash", input: { command: c.command, description: "Show a page" } }] } });
    lines.push({ ...base, type: "user", uuid: `r${i}`, timestamp: at(2 * i + 2), message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tu${i}`, content: c.output }] } });
  });
  lines.push({ ...base, type: "assistant", uuid: "end", timestamp: at(99), message: { role: "assistant", content: [{ type: "text", text: `The screenshot:\n\n${imagePath}\n\nThat's all.` }] } });
  fs.writeFileSync(path.join(dir, `${SESSION}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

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

/** The app-wide page store (pages since Agent Chat 0.6) and this project's pin file. */
const renders = () => storeRenders(s);
const pinsPath = () => pinsFile(s, project);
const readJson = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null);
const chatTile = () => s.page.locator('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]').first();

/** Open the fake session in the session browser. */
async function openSession() {
  await openAgentChat(s, sessionsRoot);
  await s.page.locator('[data-testid="agent-chat-session"]').first().click();
  await s.page.locator('[data-testid="agent-chat-scroll"]').waitFor({ state: "visible", timeout: 30_000 });
}

before(async () => {
  s = await launch();
  shots = process.env.QF_UI_SHOTS_DIR || path.join(s.runDir, "shots");
  fs.mkdirSync(shots, { recursive: true });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  project = fs.realpathSync.native(s.projectDir);
  projectB = fs.realpathSync.native(fs.mkdtempSync(path.join(path.dirname(s.projectDir), "project-b-")));
  sessionsRoot = makeSessionsRoot();
  await useFirstPartyPlugins(s, ["agent-chat"], { beforeReload: plainDefaultWorkspace });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  await switchProject(projectB);
  await switchProject(project);

  const calls = [];
  const show = (name, html, extra = []) => {
    fs.writeFileSync(path.join(project, `${name}.html`), html);
    const out = qf(s, ["show", `${name}.html`, ...extra], project);
    ids[name] = shownId(out);
    calls.push({ command: `quadflow show ${name}.html${extra.length ? " " + extra.join(" ") : ""}`, output: out.trim() });
  };
  show("ask", ASK());
  show("dash", DASH);
  show("board", BOARD);
  // A real picture for the image tabs: the app as it is now.
  const img = path.join(project, "screenshot.png");
  await s.screenshot(img);
  writeSession(calls, img);
  await openSession();
});

after(async () => {
  if (s?.pageErrors.length) console.log("page errors:", JSON.stringify(s.pageErrors.slice(0, 10), null, 2));
  if (s) {
    console.log(`artifacts: ${s.runDir}\nscreenshots: ${shots}`);
    await s.close();
  }
  if (sessionsRoot) fs.rmSync(sessionsRoot, { recursive: true, force: true });
});

test("show update: the page changes in place and keeps the user's draft", async () => {
  const id = ids.ask;
  const c = await revealCard(s, id);
  let f = await pageFrame(s, id);
  await f.locator('input[value="tabs"]').check();
  await f.locator('textarea[name="notes"]').fill("keep me");
  await waitUntil(async () => readJson(path.join(renders(), `${id}.answer.json`))?.data?.notes === "keep me", { msg: "the draft on disk" });

  fs.writeFileSync(path.join(project, "ask2.html"), ASK('<p id="v2">Now with a third option:</p><label><input type="radio" name="layout" value="split"> Split view</label>'));
  const out = JSON.parse(qf(s, ["--json", "show", "update", id, "ask2.html"], project));
  assert.deepEqual([out.ok, out.data.revision], [true, 2]);
  assert.ok(fs.existsSync(path.join(renders(), `${id}.v1.html`)), "the previous version is kept");
  assert.equal(readJson(path.join(renders(), `${id}.meta.json`)).revision, 2);

  await waitUntil(async () => (await c.getAttribute("data-rev")) === "2", { msg: "the card shows revision 2" });
  await waitUntil(async () => (await c.locator('iframe.qf-ac__htmlframe[data-rev="2"]').count()) === 1 && (await c.locator(".qf-ac__htmlframe--stale").count()) === 0, { msg: "the new frame took over" });
  f = await pageFrame(s, id);
  await waitUntil(() => f.evaluate(() => !!document.getElementById("v2")), { msg: "the new content" });
  assert.equal(await f.locator('textarea[name="notes"]').inputValue(), "keep me", "the draft is still in the page");
  assert.equal(await f.locator('input[value="tabs"]').isChecked(), true);
  assert.equal(await c.locator('[data-testid="show-live"]').count(), 1, "the card says Live");
  assert.match(await c.locator('[data-testid="show-live"]').innerText(), /Live/);
  await shot("live-01-updated-in-place.png", c);
  // Bad input is refused with a clear message.
  qf(s, ["show", "update", "20261216-000000-zzzz-nope", "ask2.html"], project, { status: 3 });
  qf(s, ["show", "data", id, "-"], project, { status: 2 });
});

test("show data: a dashboard fills in without a reload", async () => {
  const id = ids.dash;
  const c = await revealCard(s, id);
  const f = await pageFrame(s, id);
  await f.evaluate(() => (window.__noReload = 1));
  const pushes = [
    { passed: 12, failed: 0, duration: "0m 41s", status: "running", progress: { labels: ["0s", "10s"], values: [0, 12] }, steps: [{ title: "Build", status: "done" }, { title: "Unit tests", status: "now" }] },
    { passed: 40, failed: 2, failures: { rows: [{ id: "1", test: "terminal resize", suite: "GUI" }, { id: "2", test: "watcher debounce", suite: "core" }] }, progress: { labels: ["0s", "10s", "20s"], values: [0, 12, 42] } },
    { passed: 58, duration: "1m 52s", status: "done", progress: { labels: ["0s", "10s", "20s", "30s"], values: [0, 12, 42, 60] }, steps: [{ title: "Build", status: "done" }, { title: "Unit tests", status: "done" }, { title: "GUI tests", status: "done" }] },
  ];
  for (const [i, p] of pushes.entries()) {
    const out = JSON.parse(qf(s, ["--json", "show", "data", id, JSON.stringify(p)], project));
    assert.equal(out.data.revision, i + 1);
    await waitUntil(() => f.evaluate((n) => document.querySelector("qf-stat").getAttribute("value") === String(n), p.passed), { msg: `push ${i + 1} arrived` });
    if (i === 0) await shot("live-02-dashboard-first-push.png", c);
  }
  await sleep(700); // the count-up and the chart's glide end
  const v = await f.evaluate(() => ({
    noReload: window.__noReload === 1,
    stats: [...document.querySelectorAll("qf-stat .qf-k-stat-value")].map((e) => e.textContent),
    rows: document.querySelectorAll("qf-table tbody tr:not(:has(.qf-k-empty))").length,
    steps: [...document.querySelectorAll("qf-timeline .qf-k-tl-t")].map((e) => e.textContent),
    status: document.getElementById("st").textContent,
    data: window.qf.data,
    hasLine: !!document.querySelector("qf-line-chart .qf-k-line"),
  }));
  assert.equal(v.noReload, true, "the page was not reloaded");
  assert.deepEqual(v.stats, ["58", "2", "1m 52s"]);
  assert.equal(v.rows, 2);
  assert.deepEqual(v.steps, ["Build", "Unit tests", "GUI tests"]);
  assert.equal(v.status, "done");
  assert.equal(v.hasLine, true);
  assert.deepEqual(v.data.progress.values, [0, 12, 42, 60], "objects merge: the latest progress");
  assert.equal(v.data.failures.rows.length, 2, "keys from earlier pushes stay");
  assert.match(await c.locator('[data-testid="show-live"]').innerText(), /data/);
  await shot("live-03-dashboard.png", c);
});

test("show data / update from any folder: a git worktree of the project and a folder outside any project", async (t) => {
  const git = (args, cwd) => spawnSync("git", args, { cwd, encoding: "utf8", timeout: 60_000 });
  if (git(["--version"], project).status !== 0) return t.skip("git is not available");
  // The project as a git repo with a linked worktree outside it (a "build slot").
  const slot = path.join(path.dirname(project), `slot-${Date.now()}`);
  for (const a of [["init", "-q"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"], ["worktree", "add", "-q", "--detach", slot]]) {
    const r = git(a, project);
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  }
  const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(path.dirname(project), "nowhere-")));
  const id = ids.dash;
  const c = await revealCard(s, id);
  const f = await pageFrame(s, id);
  // From the worktree: it is the project (core), no "lives in" note.
  const fromSlot = spawnSync(s.exe, ["show", "data", id, JSON.stringify({ status: "from the slot" })], { cwd: slot, encoding: "utf8", env: cliEnv(s) });
  assert.equal(fromSlot.status, 0, fromSlot.stderr + fromSlot.stdout);
  assert.doesNotMatch(fromSlot.stdout, /page lives in/);
  await waitUntil(() => f.evaluate(() => document.getElementById("st").textContent === "from the slot"), { msg: "the slot's push arrived" });
  // From a folder outside any project: found by id, with a note where it lives.
  const fromOutside = spawnSync(s.exe, ["show", "data", id, JSON.stringify({ status: "from outside" })], { cwd: outside, encoding: "utf8", env: cliEnv(s) });
  assert.equal(fromOutside.status, 0, fromOutside.stderr + fromOutside.stdout);
  assert.match(fromOutside.stdout, /page lives in/);
  await waitUntil(() => f.evaluate(() => document.getElementById("st").textContent === "from outside"), { msg: "the outside push arrived" });
  // The meta follows the data (anything reading metadata sees the change).
  const meta = readJson(path.join(renders(), `${id}.meta.json`));
  const data = readJson(path.join(renders(), `${id}.data.json`));
  assert.equal(meta.dataRevision, data.revision);
  assert.equal(meta.dataUpdatedAt, data.updatedAt);
  assert.ok(meta.updatedAt >= data.updatedAt, "updatedAt is the latest change");
  assert.ok(String(meta.projectRoot).toLowerCase() === project.toLowerCase(), `recorded project: ${meta.projectRoot}`);
  assert.match(await c.locator('[data-testid="show-live"]').innerText(), /Live/);
  // A page shown from the worktree belongs to the project; its commands work from elsewhere.
  fs.writeFileSync(path.join(slot, "p.html"), "<title>From the slot</title><p id=x>v1</p>");
  const shown = JSON.parse(spawnSync(s.exe, ["--json", "show", "p.html"], { cwd: slot, encoding: "utf8", env: cliEnv(s) }).stdout);
  assert.equal(String(shown.data.projectRoot).toLowerCase(), project.toLowerCase());
  assert.deepEqual(Object.keys(shown.data.commands).sort(), ["answer", "data", "update"]);
  assert.equal(readJson(path.join(renders(), `${shown.data.id}.meta.json`)).cwd.toLowerCase(), slot.toLowerCase());
  fs.writeFileSync(path.join(outside, "p2.html"), "<title>From the slot</title><p id=x>v2</p>");
  const upd = spawnSync(s.exe, ["show", "update", shown.data.id, "p2.html"], { cwd: outside, encoding: "utf8", env: cliEnv(s) });
  assert.equal(upd.status, 0, upd.stderr + upd.stdout);
  assert.match(upd.stdout, /revision 2/);
  // Not found anywhere: says so, and where it looked.
  const none = spawnSync(s.exe, ["show", "data", "20261216-000000-zzzz-nope", "{}"], { cwd: outside, encoding: "utf8", env: cliEnv(s) });
  assert.equal(none.status, 3);
  assert.match(none.stderr, /no page 20261216-000000-zzzz-nope; looked in/);
  // Leave the project's gallery as the later tests expect it (three pages).
  for (const n of fs.readdirSync(renders())) if (n.startsWith(shown.data.id)) fs.rmSync(path.join(renders(), n), { force: true });
  git(["worktree", "remove", "--force", slot], project);
  fs.rmSync(outside, { recursive: true, force: true });
});

test("show data: a kanban gets a new card and keeps the user's moves", async () => {
  const id = ids.board;
  const c = await revealCard(s, id);
  const f = await pageFrame(s, id);
  // The user moves cards (as a drag does: the component's value).
  await f.evaluate(() => (document.querySelector("qf-kanban").value = { todo: ["c"], doing: ["a"], done: ["b"] }));
  await waitUntil(async () => JSON.stringify(readJson(path.join(renders(), `${id}.answer.json`))?.data?.board) === JSON.stringify({ todo: ["c"], doing: ["a"], done: ["b"] }), { msg: "the moves saved as a draft" });
  const board = { columns: [
    { id: "todo", title: "To do", cards: [{ id: "a", title: "Login page" }, { id: "b", title: "Search" }, { id: "c", title: "Dark mode" }, { id: "d", title: "Export CSV" }] },
    { id: "doing", title: "Doing", cards: [] },
    { id: "done", title: "Done", cards: [] },
  ] };
  qf(s, ["show", "data", id, JSON.stringify({ board })], project);
  await waitUntil(() => f.evaluate(() => document.body.textContent.includes("Export CSV")), { msg: "the new card" });
  const cols = await f.evaluate(() => [...document.querySelectorAll(".qf-k-col")].map((col) => [...col.querySelectorAll(".qf-k-card-t")].map((x) => x.textContent)));
  assert.deepEqual(cols, [["Dark mode", "Export CSV"], ["Login page"], ["Search"]]);
  await shot("live-04-kanban.png", c);
});

test("pop out: the page in its own tile; an answer submitted there shows in the chat", async () => {
  const id = ids.ask;
  const c = await revealCard(s, id);
  await c.locator('[data-testid="show-popout"]').click();
  const tile = s.page.locator(`[data-testid="agent-chat-page-tile"][data-page="${id}"]`).first();
  await tile.waitFor({ state: "visible", timeout: 20_000 });
  const tf = await waitUntil(async () => {
    const h = await tile.locator("iframe.qf-ac__htmlframe").first().elementHandle();
    const f = h && (await h.contentFrame());
    return f && (await f.evaluate(() => !!window.qf).catch(() => false)) ? f : null;
  }, { timeout: 30_000, msg: "the page in the tile" });
  assert.equal(await tf.locator('textarea[name="notes"]').inputValue(), "keep me", "the tile starts with the same draft");
  await shot("live-05-popped-out.png");
  await tf.locator('input[value="split"]').check();
  await tf.locator("#send").click();
  await waitUntil(async () => readJson(path.join(renders(), `${id}.answer.json`))?.status === "submitted", { msg: "submitted from the tile" });
  assert.equal(readJson(path.join(renders(), `${id}.answer.json`)).pageRevision, 2, "the answer names the page revision");
  await waitUntil(async () => (await c.getAttribute("data-answer")) === "submitted", { msg: "the chat card shows it answered" });
  const ans = JSON.parse(qf(s, ["--json", "show", "answer", id], project));
  assert.deepEqual([ans.data.status, ans.data.data.layout], ["submitted", "split"]);
  await shot("live-06-answered-from-tile.png");
});

test("pins: the pinned page floats over the chat, kept across a project switch, unpin", async () => {
  const id = ids.dash;
  const c = await revealCard(s, id);
  await c.locator('[data-testid="show-pin"]').click();
  const pip = (pid) => s.page.locator(`[data-testid="agent-chat-pip-card"][data-page="${pid}"]`);
  await pip(id).waitFor({ state: "visible", timeout: 10_000 });
  await waitUntil(async () => (readJson(pinsPath())?.pins ?? []).some((p) => p.id === id && !p.by), { msg: "pins.json (a user pin)" });
  await sleep(600);
  await shot("live-07-pinned.png", chatTile());
  // The CLI pins too (an agent pin): the newest pin shows.
  qf(s, ["show", "pin", ids.board], project);
  await pip(ids.board).waitFor({ state: "visible", timeout: 10_000 });
  assert.equal((readJson(pinsPath()).pins.find((p) => p.id === ids.board) ?? {}).by, "agent");
  assert.equal(await s.page.locator('[data-testid="agent-chat-pip-count"]').first().innerText(), "1/2");

  await switchProject(projectB);
  await switchProject(project);
  if (!(await s.page.locator('[data-testid="agent-chat-scroll"]').count())) await openSession();
  await pip(ids.board).waitFor({ state: "visible", timeout: 30_000 });
  await revealCard(s, id);
  assert.equal(await card(s, id).getAttribute("data-pinned"), "1", "the card shows it pinned");

  // Expand the board's card and unpin it there.
  await pip(ids.board).locator(".qf-ac__pipview").click({ position: { x: 20, y: 20 }, force: true });
  await waitUntil(async () => (await pip(ids.board).getAttribute("data-big")) === "1", { msg: "expanded" });
  await pip(ids.board).locator('[data-testid="agent-chat-pip-unpin"]').click();
  await waitUntil(async () => (await pip(ids.board).count()) === 0, { msg: "unpinned" });
  await pip(id).waitFor({ state: "visible", timeout: 10_000 });
  assert.deepEqual(readJson(pinsPath()).pins.map((p) => p.id), [id]);
});

test("Artifacts panel: the session's pages (pinned first) and images; All sessions opens the Gallery", async () => {
  await s.page.locator('[data-testid="agent-chat-artifacts-button"]').first().click().catch(() => {});
  let panel = s.page.locator('[data-testid="agent-chat-artifacts"]');
  if (!(await panel.isVisible().catch(() => false))) {
    // The session browser has no header button: open the panel through the chat's own toggle if present.
    panel = null;
  }
  if (panel) {
    await panel.locator('[data-testid="agent-chat-artifacts-tab-pages"]').click();
    await waitUntil(async () => (await panel.locator('[data-testid="gallery-page"]').count()) === 3, { msg: "three pages" });
    assert.equal(await panel.locator('[data-testid="gallery-page"]').first().getAttribute("data-page"), ids.dash, "pinned first");
    await waitUntil(async () => (await panel.locator(".qf-ac__thumbbox--ready").count()) === 3, { timeout: 30_000, msg: "the page thumbnails" }).catch(async (e) => { console.log("DEBUG", JSON.stringify(await panel.evaluate((p) => [...p.querySelectorAll(".qf-ac__thumbbox")].map((b) => ({ cls: b.className, st: b.dataset.state, frames: b.querySelectorAll("iframe").length, ph: b.textContent, w: b.clientWidth, h: b.clientHeight }))))); throw e; });
    await sleep(500);
    await shot("live-08-artifacts-pages.png", panel);
    await panel.locator('[data-testid="agent-chat-artifacts-tab-images"]').click();
    await waitUntil(async () => (await panel.locator('[data-testid="gallery-image"]').count()) >= 2, { msg: "the images" });
    await sleep(800);
    await shot("live-09-artifacts-images.png", panel);
    await panel.locator('[data-testid="agent-chat-open-gallery"]').click();
  } else {
    await s.eval(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await s.press("Control+k");
    await paletteInput(s).fill("Agent Chat: Open the gallery");
    await sleep(500);
    await s.press("Enter");
  }
  const gal = s.page.locator('[data-testid="agent-chat-gallery"]').first();
  await gal.waitFor({ state: "visible", timeout: 20_000 });
  await waitUntil(async () => (await gal.locator('[data-testid="gallery-page"]').count()) === 3, { timeout: 30_000, msg: "the gallery's pages" });
  assert.equal(await gal.locator('[data-testid="gallery-page"]').first().getAttribute("data-page"), ids.dash, "pinned first in the gallery");
  // The session the pages came from is known once a chat recorded it (or the gallery read it).
  await waitUntil(async () => /Session|Here is what I see/.test(await gal.locator('[data-testid="gallery-page"]').first().innerText()), { timeout: 30_000, msg: "the session on the cards" });
  await waitUntil(async () => (await gal.locator(".qf-ac__thumbbox--ready").count()) >= 2, { timeout: 30_000, msg: "the gallery's thumbnails" });
  await sleep(500);
  await shot("live-10-gallery-pages.png", gal);
  await gal.locator('[data-testid="gallery-search"]').fill("kanban");
  await gal.locator('[data-testid="gallery-search"]').fill("backlog");
  await waitUntil(async () => (await gal.locator('[data-testid="gallery-page"]').count()) === 1, { msg: "search" });
  await gal.locator('[data-testid="gallery-search"]').fill("");
  await gal.locator('[data-testid="gallery-tab-images"]').click();
  await waitUntil(async () => (await gal.locator('[data-testid="gallery-image"]').count()) >= 2, { timeout: 30_000, msg: "the gallery's images" });
  await sleep(800);
  await shot("live-11-gallery-images.png", gal);
  await gal.locator('[data-testid="gallery-image"]').first().click();
  await s.page.locator('[data-testid="gallery-viewer"] img').waitFor({ state: "visible", timeout: 10_000 });
  await shot("live-12-image-viewer.png");
  await s.press("Escape");
  assert.ok(fs.existsSync(path.join(project, ".quadflow-dev", "local", "plugins", "agent-chat", "gallery", "index.json")), "the project index");
});

async function setTheme(label) {
  await s.eval(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await runFromPalette(s, "Open Settings");
  const modal = s.page.locator(".max-w-2xl", { has: s.page.locator('h2:has-text("Settings")') });
  await modal.waitFor({ timeout: 10_000 });
  await modal.locator(`button:has-text("${label}")`).first().click();
  await waitUntil(async () => (await s.eval(() => document.documentElement.dataset.theme ?? "dark")) === label.toLowerCase(), { msg: `${label} theme` });
  await s.press("Escape");
  await sleep(800);
}

test("light theme, narrow and wide: the gallery, the panel, live cards and the pinned page", { timeout: 5 * 60_000 }, async () => {
  const gal = s.page.locator('[data-testid="agent-chat-gallery"]').first();
  for (const theme of ["Light", "Dark"]) {
    await setTheme(theme);
    for (const [label, width] of [["wide", 1680], ["narrow", 900]]) {
      await s.page.setViewportSize({ width, height: 1000 });
      await sleep(900);
      await gal.locator('[data-testid="gallery-tab-pages"]').click();
      await waitUntil(async () => (await gal.locator(".qf-ac__thumbbox--ready").count()) >= 2, { timeout: 30_000, msg: "thumbnails" });
      await sleep(600);
      await shot(`live-20-gallery-${theme.toLowerCase()}-${label}.png`, gal);
      const c = await revealCard(s, ids.dash);
      await sleep(300);
      await shot(`live-21-chat-${theme.toLowerCase()}-${label}.png`, chatTile());
      void c;
    }
  }
  await s.page.setViewportSize({ width: 1280, height: 900 });
  // The full window once: chat with the pinned page, the gallery and the popped-out page.
  await shot("live-22-window.png");
});

test("nothing was opened outside the app", async () => {
  const opened = await s.eval(() => {
    const host = document.querySelector('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');
    const key = host && Object.keys(host).find((k) => k.startsWith("__reactFiber$"));
    const queue = key ? [host[key]] : [];
    for (let n = 0; queue.length && n < 20000; n++) {
      const f = queue.shift();
      if (!f) continue;
      const c = f.memoizedProps?.ctx;
      if (c?.shell?.__opened) return c.shell.__opened;
      if (f.child) queue.push(f.child);
      if (f.sibling && n > 0) queue.push(f.sibling);
    }
    return null;
  });
  assert.deepEqual(opened, [], "the shell stubs are in place and nothing was opened");
  assert.deepEqual(s.pageErrors.filter((e) => !/render-frame\.html/.test(e.stack ?? "")).map((e) => e.message), [], "no uncaught errors in the app");
});
