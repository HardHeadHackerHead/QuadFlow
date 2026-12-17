// E2E: pinned pages as picture-in-picture over Agent Chat (loaded unpacked).
//
//  1. A page pinned by the agent (`quadflow show --pin`) floats over the chat that showed it, live:
//     data pushed with `quadflow show data` shows in the thumbnail, which shows the page's
//     `data-qf-pip` region.
//  2. Drag to each corner: it snaps there and never covers the bottom dock or "Jump to latest";
//     arrow keys move it too; the size is changed with the resize grip.
//  3. ‹ › cycle the pins; expanding grows it into an interactive panel where a form is answered;
//     Esc shrinks it. An agent's pin goes by itself once its page is answered.
//  4. "–" collapses to a pill, which restores; Alt+P toggles.
//  5. A pinned page that starts waiting for an answer (`show answer --wait`) comes forward.
//  6. "Pinned pages shown at once: 2" stacks two cards in the corner.
//  7. A narrow chat starts with the pill; corner, size and current pin survive a project switch.
//  8. Light and dark, narrow and wide screenshots.
//
// Never touches ~/.claude (fake transcripts under a temp folder) and never opens the user's
// browser or file manager (the chat's shell calls are stubbed and checked at the end).
//
// Run: node --test scripts/ui/agent-chat-pip.test.mjs   (needs a debug exe: npm run build:dev-exe)
// Screenshots: QF_UI_SHOTS_DIR (default: <run dir>/shots).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { launch } from "./harness.mjs";
import { useFirstPartyPlugins } from "./dev-plugins.mjs";
import { cliEnv, makeSessionsRoot, openAgentChat, paletteInput, plainDefaultWorkspace, qf, revealCard, runFromPalette, shownId, sleep, waitUntil, pinsFile, storeRenders } from "./agent-chat-fixture.mjs";

let s;
let project;
let projectB;
let sessionsRoot;
let shots;
const ids = {};
const SESSION = "55555555-5555-4555-8555-555555555555";
const SESSION_NARROW = "66666666-6666-4666-8666-666666666666";

const shot = async (file, locator) => {
  try {
    if (locator) await locator.screenshot({ path: path.join(shots, file) });
    else await s.screenshot(path.join(shots, file));
  } catch {
    /* best effort */
  }
};

const DASH = `<title>Test run</title>
<h2 style="margin:0 0 10px">Test run</h2>
<p style="color:var(--qf-muted);margin:0 0 12px">Unit, integration and GUI tests of the release build.</p>
<qf-stats data-qf-pip>
  <qf-stat data-from="passed" label="Passed" value="0"></qf-stat>
  <qf-stat data-from="failed" label="Failed" value="0" good="down"></qf-stat>
  <qf-stat id="duration" label="Duration" value="–"></qf-stat>
</qf-stats>
<qf-line-chart data-from="progress" title="Tests finished" area><script type="application/json">{"labels": ["0s"], "values": [0]}</script></qf-line-chart>
<p>Status: <b id="st" data-qf-text="status">waiting</b></p>`;

const ASK = (title) => `<title>${title}</title>
<form data-qf-steps="off">
  <p style="margin:0 0 8px">Which layout should the settings page use?</p>
  <label><input type="radio" name="layout" value="sidebar"> Sidebar</label>
  <label><input type="radio" name="layout" value="tabs"> Tabs</label>
  <button id="send">Submit</button>
</form>`;

const NOTE = (n) => `<title>Note ${n}</title><p>Filler page ${n}: ${"lorem ipsum dolor sit amet ".repeat(30)}</p>`;

const nonalnumDash = (p) => p.replace(/[^A-Za-z0-9]/g, "-");

function writeSession(sessionId, calls, filler = 0) {
  const dir = path.join(sessionsRoot, nonalnumDash(project));
  fs.mkdirSync(dir, { recursive: true });
  const at = (n) => new Date(Date.UTC(2026, 11, 16, 10, 0, 0) + n * 1000).toISOString();
  const base = { cwd: project, sessionId, version: "2.1.0", gitBranch: "main" };
  const lines = [{ ...base, type: "user", uuid: "u0", timestamp: at(0), message: { role: "user", content: "Run the release tests and keep me posted." } }];
  let n = 1;
  calls.forEach((c, i) => {
    lines.push({ ...base, type: "assistant", uuid: `a${i}`, timestamp: at(n++), message: { role: "assistant", content: [{ type: "tool_use", id: `tu${i}`, name: "Bash", input: { command: c.command, description: "Show a page" } }] } });
    lines.push({ ...base, type: "user", uuid: `r${i}`, timestamp: at(n++), message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tu${i}`, content: c.output }] } });
  });
  for (let i = 0; i < filler; i++) {
    lines.push({ ...base, type: "user", uuid: `fu${i}`, timestamp: at(n++), message: { role: "user", content: `Question ${i}: what does step ${i} of the build do?` } });
    lines.push({ ...base, type: "assistant", uuid: `fa${i}`, timestamp: at(n++), message: { role: "assistant", content: [{ type: "text", text: `Step ${i} ${"stages the plugins, builds the web bundle and compiles the Rust app. ".repeat(4)}` }] } });
  }
  lines.push({ ...base, type: "assistant", uuid: "end", timestamp: at(n++), message: { role: "assistant", content: [{ type: "text", text: "The dashboard stays pinned while the tests run." }] } });
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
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
const pinIds = () => (readJson(pinsPath())?.pins ?? []).map((p) => p.id);
const reader = () => s.page.locator('[data-testid="agent-chat-reader"]').first();
const pipCards = () => s.page.locator('[data-testid="agent-chat-pip-card"]');
const pipCard = (i = 0) => pipCards().nth(i);
const pill = () => s.page.locator('[data-testid="agent-chat-pip-pill"]');
const wrapBox = () => s.page.locator(".qf-ac__scrollwrap").first().boundingBox();

/** Open a session of the fake root in the session browser. */
async function openSession(id = SESSION) {
  if (!(await s.page.locator('[data-testid="agent-chat-browser"], [data-testid="agent-chat-reader"]').count())) await openAgentChat(s, sessionsRoot);
  if (await reader().count()) {
    await reader().locator("button", { hasText: "Sessions" }).first().click();
  }
  const row = s.page.locator(`[data-testid="agent-chat-session"][title="${id}"]`).first();
  await row.waitFor({ state: "visible", timeout: 20_000 });
  await row.click();
  await s.page.locator('[data-testid="agent-chat-scroll"]').waitFor({ state: "visible", timeout: 30_000 });
}

/** The frame of the page inside a pinned card. */
async function pipFrame(i = 0) {
  return waitUntil(async () => {
    const h = await pipCard(i).locator("iframe.qf-ac__htmlframe").first().elementHandle();
    const f = h && (await h.contentFrame());
    return f && (await f.evaluate(() => !!window.qf).catch(() => false)) ? f : null;
  }, { timeout: 30_000, msg: "the page in the pinned card" });
}

/** Agent Chat's plugin context (for its settings). */
const setChatSetting = (key, value) =>
  s.eval(([k, v]) => {
    const host = document.querySelector('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');
    const fk = host && Object.keys(host).find((x) => x.startsWith("__reactFiber$"));
    const queue = fk ? [host[fk]] : [];
    for (let n = 0; queue.length && n < 20000; n++) {
      const f = queue.shift();
      if (!f) continue;
      const c = f.memoizedProps?.ctx;
      if (c?.settings && c.plugin?.id === "agent-chat") return c.settings.set(k, v).then(() => true);
      if (f.child) queue.push(f.child);
      if (f.sibling && n > 0) queue.push(f.sibling);
    }
    return false;
  }, [key, value]);

const overlaps = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The card is in `corner` of the chat area and clear of what must stay visible. */
async function assertCorner(corner) {
  await waitUntil(async () => (await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-corner")) === corner, { msg: `corner ${corner}` });
  await sleep(450); // the snap animation ends
  const w = await wrapBox();
  const b = await pipCard().boundingBox();
  const cx = b.x + b.width / 2 - w.x;
  const cy = b.y + b.height / 2 - w.y;
  assert.equal(cy < w.height / 2 ? "t" : "b", corner[0], `vertical ${corner}: ${JSON.stringify({ b, w })}`);
  assert.equal(cx < w.width / 2 ? "l" : "r", corner[1], `horizontal ${corner}`);
  assert.ok(b.y >= w.y - 1 && b.y + b.height <= w.y + w.height + 1, "inside the chat area, above the dock");
  const dock = await reader().locator(".qf-ac__resumedock, .qf-ac__bottom").first().boundingBox().catch(() => null);
  if (dock) assert.ok(!overlaps(b, dock), "never over the dock below the chat");
  const jump = await s.page.locator('[data-testid="agent-chat-jump"]').boundingBox().catch(() => null);
  if (jump) assert.ok(!overlaps(b, jump), "never over Jump to latest");
}

/** Wait until a locator stops moving (an animation or a re-placement ended). */
async function settled(loc) {
  let last = "";
  await waitUntil(async () => {
    const b = JSON.stringify(await loc.boundingBox());
    const same = b === last;
    last = b;
    return same;
  }, { interval: 200, msg: "the card to settle" });
}

/** Click the thumbnail's page: it expands; wait until the panel has its size. */
async function expand(i = 0) {
  await pipCard(i).locator(".qf-ac__pipview").click({ position: { x: 20, y: 20 }, force: true });
  await waitUntil(async () => (await pipCard().getAttribute("data-big")) === "1", { msg: "expanded" });
  await settled(pipCard());
}

/** Drag the card by its bar to (fx, fy) of the chat area and drop it. */
async function dragTo(fx, fy) {
  const w = await wrapBox();
  const head = await pipCard().locator('[data-testid="agent-chat-pip-head"] .qf-ac__piptitle').boundingBox();
  const sx = head.x + head.width / 2;
  const sy = head.y + head.height / 2;
  await s.page.mouse.move(sx, sy);
  await s.page.mouse.down();
  const tx = w.x + w.width * fx;
  const ty = w.y + w.height * fy;
  for (let i = 1; i <= 12; i++) {
    await s.page.mouse.move(sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12);
    await sleep(16);
  }
  await s.page.mouse.up();
}

before(async () => {
  s = await launch();
  shots = process.env.QF_UI_SHOTS_DIR || path.join(s.runDir, "shots");
  fs.mkdirSync(shots, { recursive: true });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  await s.page.setViewportSize({ width: 1400, height: 900 });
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
  show("note1", NOTE(1));
  show("ask", ASK("Pick a layout"), ["--pin"]);
  show("ask2", ASK("Pick a theme"));
  show("note2", NOTE(2));
  show("dash", DASH, ["--pin"]);
  // The user pins the second question (a user pin: it stays after an answer).
  qf(s, ["show", "pin", ids.ask2], project);
  const pins = readJson(pinsPath());
  // `show pin` from the CLI is an agent pin; make this one the user's as the chat's pin button does.
  pins.pins = pins.pins.map((p) => (p.id === ids.ask2 ? { id: p.id, title: p.title, at: p.at } : p));
  fs.writeFileSync(pinsPath(), JSON.stringify(pins, null, 2));
  writeSession(SESSION, calls, 14);
  // A second session (for the narrow chat) that showed the dashboard too.
  writeSession(SESSION_NARROW, [calls[4]], 0);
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

test("a pinned page floats over the chat, live, showing its data-qf-pip region", async () => {
  assert.equal(await s.page.locator('[data-testid="agent-chat-pinned"]').count(), 0, "no Pinned strip any more");
  await pipCard().waitFor({ state: "visible", timeout: 30_000 });
  const pins = readJson(pinsPath()).pins;
  assert.deepEqual(pins.map((p) => [p.id, p.by ?? "user"]), [[ids.ask2, "user"], [ids.dash, "agent"], [ids.ask, "agent"]], "pins.json: newest first, who pinned");
  assert.equal(await pipCard().getAttribute("data-page"), ids.ask2, "the newest pin first");
  assert.equal(await pipCard().locator('[data-testid="agent-chat-pip-count"]').innerText(), "1/3");
  await pipCard().locator('[data-testid="agent-chat-pip-next"]').click();
  await waitUntil(async () => (await pipCard().getAttribute("data-page")) === ids.dash, { msg: "the dashboard" });
  assert.equal(await pipCard().locator('[data-testid="agent-chat-pip-count"]').innerText(), "2/3");
  const f = await pipFrame();
  await f.evaluate(() => (window.__noReload = 1));
  qf(s, ["show", "data", ids.dash, JSON.stringify({ passed: 41, failed: 1, duration: "0m 52s", status: "running", progress: { labels: ["0s", "10s", "20s"], values: [0, 20, 41] } })], project);
  await waitUntil(() => f.evaluate(() => document.querySelector("qf-stat").getAttribute("value") === "41"), { msg: "the push in the thumbnail" });
  assert.equal(await f.evaluate(() => window.__noReload), 1, "no reload");
  await waitUntil(async () => (await pipCard().getAttribute("data-status")) === "live", { msg: "the live dot" });
  // The thumbnail shows the stats row (data-qf-pip), not the top of the page: all of it, from
  // just above it.
  const read = async () => {
    const region = await f.evaluate(() => {
      const r = document.querySelector("[data-qf-pip]").getBoundingClientRect();
      return { top: r.top + scrollY, height: r.height, width: r.width };
    });
    const [t, h] = await pipCard().locator(".qf-ac__pipinner").evaluate((el) => [el.style.transform, el.parentElement.clientHeight]);
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(t);
    return { region, v: m ? { ty: Number(m[2]), scale: Number(m[3]), bodyH: h } : null };
  };
  let last;
  const { region, v } = await waitUntil(async () => {
    last = await read();
    const { region: r, v: x } = last;
    if (!x || x.ty > -10) return null;
    const top = r.top * x.scale + x.ty;
    const bottom = (r.top + r.height) * x.scale + x.ty;
    return top >= -1 && top < 12 && bottom <= x.bodyH + 1 ? last : null;
  }, { msg: "the region filling the thumbnail" }).catch((e) => assert.fail(`${e.message}: ${JSON.stringify(last)}`));
  assert.ok(Math.abs(v.scale * (region.width + 16) - ((await pipCard().boundingBox()).width - 2)) < 2, "scaled to the thumbnail's width");
  await sleep(700);
  await shot("pip-01-live-region.png", reader());
});

test("drag to every corner: it snaps there, clear of the dock and Jump to latest; keyboard too", async () => {
  // Scrolled up: "Jump to latest" shows at the bottom.
  await s.eval(() => (document.querySelector('[data-testid="agent-chat-scroll"]').scrollTop = 0));
  await s.page.locator('[data-testid="agent-chat-jump"]').waitFor({ state: "visible", timeout: 10_000 });
  await assertCorner("br");
  await shot("pip-10-corner-br.png", reader());
  for (const [corner, fx, fy] of [["tl", 0.1, 0.1], ["tr", 0.9, 0.12], ["bl", 0.12, 0.88], ["br", 0.88, 0.9]]) {
    await dragTo(fx, fy);
    await assertCorner(corner);
    await shot(`pip-11-corner-${corner}.png`, reader());
  }
  // A short drag goes back to where it was.
  await dragTo(0.7, 0.75);
  await assertCorner("br");
  // Keyboard: focus the card, arrows move it.
  await pipCard().focus();
  await s.press("ArrowUp");
  await assertCorner("tr");
  await s.press("ArrowLeft");
  await assertCorner("tl");
  await s.press("ArrowDown");
  await s.press("ArrowRight");
  await assertCorner("br");
  // With the jump button and a narrow window, a wide card stays above it.
  const jump = await s.page.locator('[data-testid="agent-chat-jump"]').boundingBox();
  assert.ok(jump, "the jump button is shown");
});

test("size: the resize grip snaps to small / medium / large, + / − on the focused card", async () => {
  const w0 = (await pipCard().boundingBox()).width;
  const grip = await pipCard().locator('[data-testid="agent-chat-pip-resize"]').boundingBox();
  await pipCard().hover();
  await s.page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await s.page.mouse.down();
  for (let i = 1; i <= 8; i++) await s.page.mouse.move(grip.x - i * 12, grip.y - i * 4);
  await s.page.mouse.up();
  await waitUntil(async () => (await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-size")) === "l", { msg: "large" });
  await sleep(450);
  const w1 = (await pipCard().boundingBox()).width;
  assert.ok(w1 > w0 + 40, `wider: ${w0} → ${w1}`);
  await shot("pip-12-large.png", reader());
  await pipCard().focus();
  await s.press("-");
  await s.press("-");
  await waitUntil(async () => (await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-size")) === "s", { msg: "small" });
  await sleep(450);
  await shot("pip-13-small.png", reader());
  await s.press("+");
  await waitUntil(async () => (await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-size")) === "m", { msg: "medium" });
});

test("cycle pins with ‹ ›", async () => {
  const order = [];
  for (let i = 0; i < 3; i++) {
    order.push(await pipCard().getAttribute("data-page"));
    await pipCard().locator('[data-testid="agent-chat-pip-next"]').click();
    await sleep(150);
  }
  assert.deepEqual(new Set(order).size, 3, "three different pins");
  assert.equal(await pipCard().getAttribute("data-page"), order[0], "wraps around");
  await pipCard().locator('[data-testid="agent-chat-pip-prev"]').click();
  await waitUntil(async () => (await pipCard().getAttribute("data-page")) === order[2], { msg: "previous" });
});

async function showPin(id) {
  for (let i = 0; i < 4 && (await pipCard().getAttribute("data-page")) !== id; i++) {
    await pipCard().locator('[data-testid="agent-chat-pip-next"]').click();
    await sleep(150);
  }
  assert.equal(await pipCard().getAttribute("data-page"), id);
  await settled(pipCard());
}

test("expand: an interactive panel; answer a form in it; Esc shrinks; a user pin stays", async () => {
  await showPin(ids.ask2);
  await settled(pipCard());
  const small = await pipCard().boundingBox();
  await expand();
  const big = await pipCard().boundingBox();
  assert.ok(big.width > small.width + 100 && big.height > small.height, "grew");
  const w = await wrapBox();
  assert.ok(Math.abs(big.x + big.width - (small.x + small.width)) < 3, `grew from its corner (right edge kept): ${JSON.stringify({ small, big, w })}`);
  assert.ok(big.x >= w.x - 1 && big.y >= w.y - 1 && big.y + big.height <= w.y + w.height + 1, "inside the chat, not fullscreen");
  for (const t of ["agent-chat-pip-shrink", "agent-chat-pip-popout", "agent-chat-pip-full", "agent-chat-pip-jump", "agent-chat-pip-unpin", "agent-chat-pip-allchats"])
    assert.equal(await pipCard().locator(`[data-testid="${t}"]`).count(), 1, t);
  await shot("pip-20-expanded.png", reader());
  const f = await pipFrame();
  await f.locator('input[value="tabs"]').check();
  await f.locator("#send").click();
  await waitUntil(async () => readJson(path.join(renders(), `${ids.ask2}.answer.json`))?.status === "submitted", { msg: "submitted from the panel" });
  await waitUntil(async () => (await pipCard().getAttribute("data-status")) === "answered", { msg: "answered" });
  assert.equal(await pipCard().locator('[data-testid="agent-chat-pip-status"].qf-ac__pipdot--answered').count(), 1, "a check");
  await sleep(500);
  await shot("pip-21-expanded-answered.png", reader());
  await pipCard().locator('[data-testid="agent-chat-pip-head"]').click({ position: { x: 60, y: 10 } });
  await s.press("Escape");
  await waitUntil(async () => (await pipCard().getAttribute("data-big")) === null, { msg: "shrunk" });
  await sleep(3500);
  assert.ok(pinIds().includes(ids.ask2), "the user's pin stays after the answer");
  // All chats: stored with the pin.
  await expand();
  await pipCard().locator('[data-testid="agent-chat-pip-allchats"]').click();
  await waitUntil(async () => readJson(pinsPath()).pins.find((p) => p.id === ids.ask2)?.allChats === true, { msg: "allChats saved" });
  await pipCard().locator('[data-testid="agent-chat-pip-shrink"]').click();
  await waitUntil(async () => (await pipCard().getAttribute("data-big")) === null, { msg: "shrunk" });
  // Esc pressed inside the page shrinks it too.
  await expand();
  await (await pipFrame()).locator("p").first().click();
  await s.press("Escape");
  await waitUntil(async () => (await pipCard().getAttribute("data-big")) === null, { msg: "shrunk by Esc in the page" });
});

test("an agent's pin unpins itself once its page is answered", async () => {
  await showPin(ids.ask);
  assert.equal(await pipCard().getAttribute("data-agent-pin"), "1");
  await expand();
  const f = await pipFrame();
  await f.locator('input[value="sidebar"]').check();
  await f.locator("#send").click();
  await waitUntil(async () => readJson(path.join(renders(), `${ids.ask}.answer.json`))?.status === "submitted", { msg: "submitted" });
  await waitUntil(async () => !pinIds().includes(ids.ask), { timeout: 15_000, msg: "the agent's pin gone" });
  await waitUntil(async () => (await pipCards().count()) === 1 && (await pipCard().getAttribute("data-big")) === null, { msg: "the next pin, small" });
  assert.equal(await pipCard().locator('[data-testid="agent-chat-pip-count"]').innerText(), `${(await pipCard().getAttribute("data-page")) === ids.ask2 ? 1 : 2}/2`);
});

test("collapse to a pill and restore; Alt+P toggles", async () => {
  await pipCard().locator('[data-testid="agent-chat-pip-collapse"]').click();
  await pill().waitFor({ state: "visible", timeout: 5_000 });
  assert.equal(await pipCards().count(), 0);
  assert.match(await pill().innerText(), /2 pinned/);
  await sleep(400);
  await shot("pip-30-pill.png", reader());
  await pill().click();
  await pipCard().waitFor({ state: "visible", timeout: 5_000 });
  await pipCard().focus();
  await s.press("Alt+p");
  await pill().waitFor({ state: "visible", timeout: 5_000 });
  // Alt+P from inside the chat's scroller too.
  await s.page.locator('[data-testid="agent-chat-scroll"]').focus();
  await s.press("Alt+p");
  await pipCard().waitFor({ state: "visible", timeout: 5_000 });
});

test("a pinned page that starts waiting for an answer comes forward and pulses", async () => {
  // Show the dashboard, then an agent waits for the (answered once, now changed) theme question.
  await showPin(ids.dash);
  fs.rmSync(path.join(renders(), `${ids.ask2}.answer.json`), { force: true });
  const child = spawn(s.exe, ["show", "answer", ids.ask2, "--wait", "60", "--json"], { cwd: project, env: cliEnv(s) });
  try {
    await waitUntil(async () => (await pipCard().getAttribute("data-page")) === ids.ask2, { timeout: 20_000, msg: "switched to the waiting page" });
    await waitUntil(async () => (await pipCard().getAttribute("data-status")) === "waiting", { msg: "waiting" });
    assert.match(await pipCard().getAttribute("class"), /qf-ac__pip--pulse/, "pulses");
    await sleep(300);
    await shot("pip-40-waiting.png", reader());
    // Collapsed, the pill says so.
    await s.page.locator('[data-testid="agent-chat-scroll"]').focus();
    await s.press("Alt+p");
    await waitUntil(async () => (await pill().getAttribute("data-status")) === "waiting", { msg: "the pill's dot" });
    await shot("pip-41-pill-waiting.png", reader());
    await s.press("Alt+p");
    await pipCard().waitFor({ state: "visible" });
  } finally {
    child.kill();
  }
  await waitUntil(async () => (await pipCard().getAttribute("data-status")) !== "waiting", { timeout: 20_000, msg: "the wait ended" });
});

test("settings: two pinned pages at once stack in the corner", async () => {
  assert.equal(await setChatSetting("pipCount", "2"), true);
  await waitUntil(async () => (await pipCards().count()) === 2, { msg: "two cards" });
  await sleep(500);
  const [a, b] = [await pipCard(0).boundingBox(), await pipCard(1).boundingBox()];
  assert.ok(!overlaps(a, b), "stacked, not overlapping");
  assert.ok(b.y + b.height <= a.y + 1, "the second above the first (bottom corner)");
  assert.ok(Math.abs(a.x + a.width - (b.x + b.width)) < 2, "same corner");
  assert.equal(await pipCard(0).locator('[data-testid="agent-chat-pip-count"]').count(), 0, "no count: every pin shows");
  await shot("pip-50-stacked.png", reader());
  assert.equal(await setChatSetting("pipCount", "1"), true);
  await waitUntil(async () => (await pipCards().count()) === 1, { msg: "one card" });
});

test("prefs per chat: corner, size and pin survive a project switch; a narrow chat starts as a pill", async () => {
  await dragTo(0.1, 0.1);
  await assertCorner("tl");
  await pipCard().focus();
  await s.press("-");
  await waitUntil(async () => (await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-size")) === "s", { msg: "small" });
  const current = await pipCard().getAttribute("data-page");
  await sleep(700); // prefs are written 400 ms after the last change
  await switchProject(projectB);
  await switchProject(project);
  await openSession();
  await pipCard().waitFor({ state: "visible", timeout: 30_000 });
  await assertCorner("tl");
  assert.equal(await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-size"), "s");
  assert.equal(await pipCard().getAttribute("data-page"), current);
  // A narrow window: a chat seen for the first time starts collapsed.
  await s.page.setViewportSize({ width: 470, height: 860 });
  await sleep(600);
  await openSession(SESSION_NARROW);
  await pill().waitFor({ state: "visible", timeout: 30_000 });
  assert.equal(await pipCards().count(), 0);
  await sleep(400);
  await shot("pip-60-narrow-pill.png", reader());
  await pill().click();
  await pipCard().waitFor({ state: "visible" });
  await sleep(600);
  await shot("pip-61-narrow-open.png", reader());
  const w = await wrapBox();
  const b = await pipCard().boundingBox();
  assert.ok(b.x >= w.x - 1 && b.x + b.width <= w.x + w.width + 1, "fits the narrow chat");
  await s.page.setViewportSize({ width: 1400, height: 900 });
  await openSession();
  await pipCard().waitFor({ state: "visible", timeout: 30_000 });
});

test("expanded at large: the panel and the size come back after a project switch, without a flash", async () => {
  await pipCard().focus();
  for (let i = 0; i < 3 && (await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-size")) !== "l"; i++) {
    await s.press("+");
    await sleep(200);
  }
  await waitUntil(async () => (await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-size")) === "l", { msg: "large" });
  await expand();
  const page = await pipCard().getAttribute("data-page");
  const before = await pipCard().boundingBox();
  await sleep(700); // prefs are written 400 ms after the last change
  await switchProject(projectB);
  await switchProject(project);
  await openSession();
  await pipCard().waitFor({ state: "visible", timeout: 30_000 });
  // It appears in place: no slide or grow animation while it restores.
  const anim = await pipCard().evaluate((el) => ({ restoring: el.closest('[data-testid="agent-chat-pip"]')?.getAttribute("data-restoring"), animation: getComputedStyle(el).animationName, transition: getComputedStyle(el).transitionDuration }));
  if (anim.restoring === "1") assert.deepEqual([anim.animation, anim.transition.split(",").every((x) => parseFloat(x) === 0)], ["none", true], JSON.stringify(anim));
  await waitUntil(async () => (await pipCard().getAttribute("data-big")) === "1", { msg: "still expanded" });
  assert.equal(await pipCard().getAttribute("data-page"), page, "the same pin");
  assert.equal(await s.page.locator('[data-testid="agent-chat-pip"]').getAttribute("data-size"), "l", "still large");
  await settled(pipCard());
  const after = await pipCard().boundingBox();
  assert.ok(Math.abs(after.width - before.width) < 4 && Math.abs(after.x - before.x) < 4, `same panel: ${JSON.stringify({ before, after })}`);
  await shot("pip-62-restored-expanded.png", reader());
  // Shrink again: that is remembered too.
  await pipCard().locator('[data-testid="agent-chat-pip-shrink"]').click();
  await waitUntil(async () => (await pipCard().getAttribute("data-big")) === null, { msg: "shrunk" });
  await pipCard().focus();
  await s.press("-");
  await sleep(700);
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

test("light and dark: thumbnail, expanded, pill, stacked", { timeout: 5 * 60_000 }, async () => {
  await dragTo(0.9, 0.9);
  await assertCorner("br");
  for (const theme of ["Light", "Dark"]) {
    await setTheme(theme);
    const t = theme.toLowerCase();
    await showPin(ids.dash);
    await sleep(600);
    await shot(`pip-70-${t}-thumb.png`, reader());
    await expand();
    await sleep(700);
    await shot(`pip-71-${t}-expanded.png`, reader());
    await pipCard().locator('[data-testid="agent-chat-pip-shrink"]').click();
    await setChatSetting("pipCount", "2");
    await waitUntil(async () => (await pipCards().count()) === 2, { msg: "two cards" });
    await sleep(700);
    await shot(`pip-72-${t}-stacked.png`, reader());
    await setChatSetting("pipCount", "1");
    await pipCard().locator('[data-testid="agent-chat-pip-collapse"]').click();
    await pill().waitFor({ state: "visible" });
    await sleep(400);
    await shot(`pip-73-${t}-pill.png`, reader());
    await pill().click();
    await pipCard().waitFor({ state: "visible" });
  }
  await shot("pip-74-window.png");
});

test("unpin from the panel; nothing was opened outside the app", async () => {
  await showPin(ids.dash);
  await expand();
  await pipCard().locator('[data-testid="agent-chat-pip-unpin"]').click();
  await waitUntil(async () => !pinIds().includes(ids.dash), { msg: "unpinned" });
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
