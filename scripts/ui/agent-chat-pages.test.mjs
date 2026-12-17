// E2E: the quality system for `quadflow show` pages in Agent Chat (loaded unpacked).
//
//  1. Every page of the standing test set (plugins/agent-chat/test/pages) is shown with the built
//     CLI and rendered in the real chat at a narrow and a wide window, in the dark and the light
//     theme: no element wider than its frame, no sideways scrolling, no script errors or blocked
//     loads in the page (the page bridge records them), no broken component — except the problems
//     test/pages/expect.json accepts for that page — and no uncaught error in the app. A screenshot of
//     every card goes to QF_UI_SHOTS_DIR (default: the run dir) /pages for review. No baselines are
//     committed (116 PNGs would bloat the repo); the assertions are the layout checks.
//  2. The step-by-step flow on a real form: header, progress, Next with required checks, review
//     with Edit, submit, the answered (locked) review.
//  3. Feedback: 👍 / 👎 and a note on a card, kept next to the render and in the app-wide index,
//     listed and copied by `quadflow show feedback`; the agent is never told (nothing in the composer).
//
// Never touches ~/.claude (fake transcript under a temp folder) and never opens the user's
// browser or file manager (the chat's shell calls are stubbed and checked).
//
// Run: node --test scripts/ui/agent-chat-pages.test.mjs   (needs a debug exe: npm run build:dev-exe)

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch, REPO_ROOT } from "./harness.mjs";
import { useFirstPartyPlugins } from "./dev-plugins.mjs";
import { card, revealCard, makeSessionsRoot, openAgentChat, pageFrame, paletteInput, plainDefaultWorkspace, qf, shownId, sleep, storeRenders, waitUntil, writeTranscript } from "./agent-chat-fixture.mjs";

const PLUGIN = path.join(REPO_ROOT, "plugins", "agent-chat");
const PAGES = path.join(PLUGIN, "test", "pages");
const EXPECT = JSON.parse(fs.readFileSync(path.join(PAGES, "expect.json"), "utf8"));
const CHECK = fs.readFileSync(path.join(PLUGIN, "src", "show", "kit", "check.js"), "utf8");
/** Problems that are information, not failures. */
const INFO = new Set(["render-tall"]);

let s;
let project;
let sessionsRoot;
let shots;
const ids = {};

const shot = async (file, locator) => {
  try {
    if (locator) await locator.screenshot({ path: path.join(shots, file) });
    else await s.screenshot(path.join(shots, file));
  } catch {
    /* best effort */
  }
};

before(async () => {
  s = await launch();
  shots = process.env.QF_UI_SHOTS_DIR || path.join(s.runDir, "shots");
  fs.mkdirSync(path.join(shots, "pages"), { recursive: true });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  project = fs.realpathSync.native(s.projectDir);
  sessionsRoot = makeSessionsRoot();
  await useFirstPartyPlugins(s, ["agent-chat"], { beforeReload: plainDefaultWorkspace });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });

  const calls = [];
  const show = (name, src) => {
    fs.copyFileSync(src, path.join(project, `${name}.html`));
    const out = qf(s, ["show", `${name}.html`], project);
    ids[name] = shownId(out);
    calls.push({ command: `quadflow show ${name}.html`, output: out.trim() });
    return out;
  };
  // Feature pages first (the flow tests use them), then the set.
  show("ex-question", path.join(PLUGIN, "docs", "examples", "question.html"));
  for (const f of fs.readdirSync(PAGES).filter((f) => f.endsWith(".html")).sort()) show(f.slice(0, -5), path.join(PAGES, f));
  writeTranscript(sessionsRoot, project, "33333333-3333-4333-8333-333333333333", calls);

  await openAgentChat(s, sessionsRoot);
  assert.equal(await s.eval(() => {
    const host = document.querySelector('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');
    return !!host;
  }), true);
  await s.page.locator('[data-testid="agent-chat-session"]').first().click();
  await s.page.locator('[data-testid="agent-chat-scroll"]').waitFor({ state: "visible", timeout: 30_000 });
  await revealCard(s, ids["ex-question"]);
});

after(async () => {
  if (s?.pageErrors.length) console.log("page errors:", JSON.stringify(s.pageErrors.slice(0, 10), null, 2));
  if (s) {
    console.log(`artifacts: ${s.runDir}\nscreenshots: ${shots}`);
    await s.close();
  }
  if (sessionsRoot) fs.rmSync(sessionsRoot, { recursive: true, force: true });
});

test("`quadflow show` prints the set's lint warnings (as expect.json says)", () => {
  const out = JSON.parse(qf(s, ["--json", "show", "broken-everything.html"], project));
  assert.deepEqual([...new Set(out.data.warnings.map((w) => w.code))], EXPECT["broken-everything"].lint);
  const clean = JSON.parse(qf(s, ["--json", "show", "docs-split.html"], project));
  assert.deepEqual(clean.data.warnings, []);
});

/** Wait until a card's frame has its height and its page settled; run the layout check in it. */
async function checkCard(name) {
  const id = ids[name];
  const c = await revealCard(s, id);
  const f = await pageFrame(s, id);
  await waitUntil(async () => (await c.locator(".qf-ac__htmlloading").count()) === 0, { msg: `${name} shown` });
  let last = -1;
  await waitUntil(async () => {
    const h = await f.evaluate(() => document.documentElement.scrollHeight);
    const same = h === last;
    last = h;
    return same;
  }, { interval: 200, msg: `${name} settles` });
  return f.evaluate(`(${CHECK})`);
}

async function setTheme(label) {
  // The palette runs the highlighted row: wait until it is "Open Settings" (other providers may
  // still be filling the list), from the host document rather than a page's frame.
  await s.eval(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await waitUntil(async () => {
    if (!(await paletteInput(s).isVisible().catch(() => false))) await s.press("Control+k");
    if ((await paletteInput(s).inputValue().catch(() => "")) !== "Open Settings") await paletteInput(s).fill("Open Settings");
    await sleep(250);
    return s.page.evaluate(() => [...document.querySelectorAll("div.cursor-pointer")].some((r) => r.className.includes("border-vibe-primary") && r.textContent.trim().startsWith("Open Settings")));
  }, { timeout: 20_000, interval: 300, msg: "'Open Settings' selected" });
  await s.press("Enter");
  await paletteInput(s).waitFor({ state: "hidden", timeout: 10_000 });
  const modal = s.page.locator(".max-w-2xl", { has: s.page.locator('h2:has-text("Settings")') });
  await modal.waitFor({ timeout: 10_000 });
  await modal.locator(`button:has-text("${label}")`).first().click();
  await waitUntil(async () => (await s.eval(() => document.documentElement.dataset.theme ?? "dark")) === label.toLowerCase(), { msg: `${label} theme` });
  await s.press("Escape");
  await sleep(600);
}

test("every page of the set renders in the chat without overflow or errors (narrow / wide, dark / light)", { timeout: 15 * 60_000 }, async () => {
  const names = Object.keys(EXPECT).filter((k) => !k.startsWith("$"));
  const failures = [];
  for (const theme of ["Dark", "Light"]) {
    if (theme === "Light") await setTheme("Light");
    for (const [label, width] of [["narrow", 620], ["wide", 1440]]) {
      await s.page.setViewportSize({ width, height: 1000 });
      await sleep(800);
      for (const name of names) {
        // The check also reports the page's own script errors and blocked loads (the page bridge
        // records them: qf.errors), so nothing has to be matched up in the app's shared console.
        const r = await checkCard(name);
        const allowed = new Set(EXPECT[name].render);
        const bad = r.problems.filter((p) => !INFO.has(p.code) && !allowed.has(p.code));
        if (bad.length) failures.push(`${name} ${label} ${theme}: ${bad.map((p) => `${p.code} ${p.message}`).join("; ")}`);
        await shot(path.join("pages", `${name}-${theme.toLowerCase()}-${label}.png`), await revealCard(s, ids[name]));
      }
    }
  }
  await s.page.setViewportSize({ width: 1280, height: 900 });
  await setTheme("Dark");
  assert.deepEqual(failures, []);
  // Errors inside a page's frame are the page's own (the check above reports them); the app has none.
  assert.deepEqual(s.pageErrors.filter((e) => !/render-frame\.html/.test(e.stack ?? "")).map((e) => e.message), [], "no uncaught errors in the app");
});

/**
 * Wait until the card's page stops moving. A step change scrolls the chat smoothly to the step
 * (the page's `reveal`), and Playwright's click inside an iframe does not wait for the iframe
 * itself to stop moving: a click sent mid-scroll lands outside the page (the root cause of the
 * old intermittent "Review ›" failure).
 */
async function still(c) {
  const frame = c.locator("iframe").first();
  let last = null;
  await waitUntil(async () => {
    const b = await frame.boundingBox();
    const k = b && `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)},${Math.round(b.height)}`;
    const same = k !== null && k === last;
    last = k;
    return same;
  }, { interval: 120, timeout: 10_000, msg: "the page stopped moving" });
}

test("step by step: header, progress, required Next, review with Edit, submit, answered review", async () => {
  const id = ids["ex-question"];
  const c = await revealCard(s, id);
  const f = await pageFrame(s, id);
  assert.equal(await f.locator(".qf-page-head .qf-page-title").innerText(), "Pick a look for the dashboard");
  assert.match(await f.locator(".qf-steps-count").innerText(), /Step 1 of 4/i);
  await shot("steps-01-first.png", c);
  // Required: Next does not move on without a pick.
  await still(c);
  await f.locator(".qf-steps-next").click();
  await waitUntil(() => f.locator(".qf-err").first().isVisible(), { msg: "required error" }).catch(async (e) => {
    await shot("steps-01-required-missing.png", c);
    throw new Error(`${e.message}: ${JSON.stringify(await f.evaluate(() => ({ step: document.querySelector("form").dataset.qfStep, errs: document.querySelectorAll(".qf-err").length, hidden: document.querySelector("qf-question[name=style] input[type=hidden]")?.outerHTML ?? null, answer: window.qf.answer })))}`);
  });
  assert.match(await f.locator(".qf-steps-count").innerText(), /Step 1 of 4/i);
  // Hover previews, pick previews.
  await f.locator("qf-question[name=style] .qf-q-opt").nth(2).hover();
  await waitUntil(async () => /High contrast/.test(await f.locator(".qf-q-preview-cap").innerText()), { msg: "hover preview" });
  await still(c);
  await f.locator("qf-question[name=style] .qf-q-opt").nth(1).click();
  await s.page.mouse.move(5, 5);
  await waitUntil(async () => /Your pick · Neutral/.test(await f.locator(".qf-q-preview-cap").innerText()), { msg: "picked preview" });
  await shot("steps-02-preview.png", c);
  await still(c);
  await f.locator(".qf-steps-next").click();
  // Keyboard: arrows move between options, Space picks (multi).
  await f.locator("qf-question[name=widgets] .qf-q-opt").first().focus();
  await f.page().keyboard.press("Space");
  await f.page().keyboard.press("ArrowRight");
  await f.page().keyboard.press("ArrowRight");
  await f.page().keyboard.press("Space");
  await waitUntil(async () => (await f.locator("qf-question[name=widgets] .qf-q-on").count()) === 2, { msg: "two widgets" });
  await shot("steps-03-tiles.png", c);
  await still(c);
  await f.locator(".qf-steps-next").click();
  await still(c);
  await f.locator("qf-question[name=density] .qf-q-pt").nth(3).click();
  await still(c);
  await f.locator(".qf-steps-next").click();
  await f.locator("qf-question[name=notes] textarea").fill("Use the brand font");
  await still(c);
  await f.locator(".qf-steps-next").click();
  await waitUntil(async () => (await f.locator("form").getAttribute("data-qf-step")) === "review", { msg: "the review" }).catch(async (e) => {
    await shot("steps-04-review-missing.png", c);
    throw new Error(`${e.message} (step ${await f.locator("form").getAttribute("data-qf-step")}, ${await f.locator(".qf-err").allInnerTexts()})`);
  });
  const review = await f.locator(".qf-review").innerText();
  assert.match(review, /Neutral/);
  assert.match(review, /Revenue/);
  assert.match(review, /4 of 5/);
  await shot("steps-04-review.png", c);
  // Edit goes back to that step; "Back to review" returns.
  await still(c);
  await f.locator(".qf-review-edit").first().click();
  assert.match(await f.locator(".qf-steps-next").innerText(), /Back to review/);
  await still(c);
  await f.locator("qf-question[name=style] .qf-q-opt").nth(0).click();
  await still(c);
  await f.locator(".qf-steps-next").click();
  assert.match(await f.locator(".qf-review").innerText(), /Accent/);
  await still(c);
  await f.locator('.qf-actions button[type="submit"], .qf-actions button:not([type])').last().click();
  await waitUntil(async () => (await c.getAttribute("data-answer")) === "submitted", { msg: "answered" });
  const v = JSON.parse(qf(s, ["show", "answer", id, "--json"], project));
  assert.deepEqual(v.data.data, { style: "accent", widgets: ["revenue", "errors"], density: 4, notes: "Use the brand font" });
  await waitUntil(async () => /Your answers/.test(await f.locator(".qf-review").innerText()), { msg: "read-only review" });
  assert.equal(await f.locator(".qf-review-edit").count(), 0, "no Edit links once answered");
  await shot("steps-05-answered.png", c);
  // Fullscreen: a second copy of the page, answered, shows the same review.
  await c.locator('button[title="Fullscreen"]').click();
  const overlay = s.page.locator(".qf-ac__htmloverlay");
  await overlay.waitFor({ state: "visible", timeout: 10_000 });
  const of = await waitUntil(async () => {
    const h = await overlay.locator("iframe").first().elementHandle();
    const fr = h && (await h.contentFrame());
    return fr && (await fr.evaluate(() => !!window.qf).catch(() => false)) ? fr : null;
  }, { msg: "the fullscreen page" });
  await waitUntil(async () => /Your answers/.test(await of.locator(".qf-review").innerText()), { msg: "the review in fullscreen" });
  const full = await of.locator(".qf-review").innerText();
  assert.match(full, /Accent/, "the review names the option, not its value");
  assert.match(full, /4 of 5/);
  await sleep(500); // the overlay fades in
  await shot("steps-06-fullscreen.png");
  await overlay.locator('button[title="Close (Esc)"]').click();
  await overlay.waitFor({ state: "hidden", timeout: 10_000 });
});

test("feedback: 👎 and a note, kept by QuadFlow, listed and copied by `show feedback`; the agent is not told", async () => {
  const id = ids["dashboard-fixed-grid"];
  const c = await revealCard(s, id);
  await c.hover();
  await c.locator('[data-testid="show-feedback-down"]').click();
  const note = c.locator('[data-testid="show-feedback-note"] textarea');
  await note.waitFor({ state: "visible", timeout: 10_000 });
  await note.fill("The tiles run off the side at this width.");
  await shot("feedback-01-note.png", c);
  await c.locator('[data-testid="show-feedback-save"]').click();
  await waitUntil(async () => (await c.locator('[data-testid="show-feedback"]').getAttribute("data-rating")) === "down", { msg: "rated" });
  await shot("feedback-02-rated.png", c);

  const local = path.join(storeRenders(s), `${id}.feedback.json`);
  const entry = await waitUntil(async () => (fs.existsSync(local) ? JSON.parse(fs.readFileSync(local, "utf8")) : null), { msg: "feedback next to the render" });
  assert.equal(entry.note, "The tiles run off the side at this width.");
  assert.deepEqual([entry.rating, entry.title, entry.agent.providerId, entry.agent.sessionId], ["down", "Build health", "claude-code", "33333333-3333-4333-8333-333333333333"]);

  // A 👍 on another page, from the same project.
  const other = await revealCard(s, ids["docs-split"]);
  await other.hover();
  await other.locator('[data-testid="show-feedback-up"]').click();
  await waitUntil(async () => (await other.locator('[data-testid="show-feedback"]').getAttribute("data-rating")) === "up", { msg: "rated up" });
  await other.locator('[data-testid="show-feedback-note"] button', { hasText: "Close" }).click();

  const list = await waitUntil(async () => {
    const v = JSON.parse(qf(s, ["--json", "show", "feedback"], project));
    return v.data.feedback.length === 2 ? v.data : null;
  }, { msg: "two entries listed" });
  assert.deepEqual(list.feedback.map((e) => e.rating).sort(), ["down", "up"]);
  const human = qf(s, ["show", "feedback", "--bad"], project);
  fs.writeFileSync(path.join(shots, "feedback-03-cli.txt"), human);
  assert.match(human, /👎 bad {3}.*Build health/);
  assert.match(human, /note: The tiles run off the side at this width\./);
  assert.doesNotMatch(human, /Show docs in CLAUDE\.md/, "--bad lists only bad pages");
  const all = JSON.parse(qf(s, ["--json", "show", "feedback", "--all"], project));
  assert.equal(all.data.total, 2);

  const dest = path.join(s.runDir, "copied");
  const copied = JSON.parse(qf(s, ["--json", "show", "feedback", "copy", id, dest], project));
  assert.ok(fs.readFileSync(copied.data.html, "utf8").includes("repeat(4, 260px)"), "the page itself");
  assert.equal(JSON.parse(fs.readFileSync(copied.data.feedback, "utf8")).note, "The tiles run off the side at this width.");

  // Never sent to the agent: no message box text, no terminal input; nothing was opened outside.
  const opened = await s.eval(() => {
    const host = document.querySelector('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');
    const key = Object.keys(host).find((k) => k.startsWith("__reactFiber$"));
    const queue = [host[key]];
    for (let n = 0; queue.length && n < 20000; n++) {
      const f = queue.shift();
      const c = f?.memoizedProps?.ctx;
      if (c?.shell?.__opened) return c.shell.__opened;
      if (f?.child) queue.push(f.child);
      if (f?.sibling && n > 0) queue.push(f.sibling);
    }
    return null;
  });
  assert.deepEqual(opened, [], "the shell stubs are in place and nothing was opened");
  // Removing the rating removes it everywhere.
  await revealCard(s, id);
  await c.hover();
  await c.locator('[data-testid="show-feedback-down"]').click();
  await waitUntil(async () => !fs.existsSync(local), { msg: "feedback removed" });
  const after = JSON.parse(qf(s, ["--json", "show", "feedback"], project));
  assert.equal(after.data.feedback.length, 1);
});
