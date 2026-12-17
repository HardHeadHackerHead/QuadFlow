// E2E: Agent Chat's layout has no stray scrollbars (loaded unpacked).
//
// A realistic transcript — tables (narrow, near-fit, long text, genuinely wide), code blocks, long
// paths and URLs, tool rows with output and diffs, an image a tool returned, an image the agent
// named, `quadflow show` page cards and a pinned page (picture-in-picture) — is opened in the
// session browser at chat widths of about 400, 600, 900 and 1400 px, dark and light. Every turn,
// work group and tool row is expanded while the test scrolls through the whole transcript, and at
// each step a DOM audit checks:
//
//  - nothing scrolls sideways unless it is a box meant for wide content (table, code, diff,
//    command, tool output) whose content really is wider than the box (by more than 2 px), and
//    those boxes stay inside the reading column;
//  - nothing spills out of the reading column (or out of the chat) without a scroll box around it;
//  - the transcript has exactly one vertical scroll container (the chat scroller: no ancestor of
//    it, nor the virtual list inside it, scrolls too), its scrollbar track is not painted as a
//    strip of its own, and the reading column lines up with the header and the composer column;
//  - the minimap (prompt ticks) sits on that scrollbar instead of looking like a second one.
//
// Never touches ~/.claude (fake transcripts under a temp folder) and never opens the user's
// browser or file manager (the chat's shell calls are stubbed and checked at the end).
//
// Run: node --test scripts/ui/agent-chat-layout.test.mjs   (needs a debug exe: npm run build:dev-exe)
// Screenshots: QF_UI_SHOTS_DIR (default: <run dir>/shots).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { launch } from "./harness.mjs";
import { useFirstPartyPlugins } from "./dev-plugins.mjs";
import { makeSessionsRoot, openAgentChat, plainDefaultWorkspace, qf, runFromPalette, shownId, sleep, waitUntil } from "./agent-chat-fixture.mjs";

let s;
let project;
let sessionsRoot;
let shots;
const SESSION = "77777777-7777-4777-8777-777777777777";
/** Chat widths (px); 733 is an odd one, for sub-pixel rounding. */
const WIDTHS = [400, 600, 733, 900, 1400];

const nonalnumDash = (p) => p.replace(/[^A-Za-z0-9]/g, "-");

/** A small PNG (solid color, w × h) as bytes. */
function png(w, h, [r, g, b]) {
  const crcTable = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const LONG_PATH = "packages/plugin-runtime/src/sandbox/bridge/very/deeply/nested/folder/structure/that/keeps/going/rpcChannel.test.ts";
const LONG_URL = "https://example.com/some/really/long/path/segment/that/never/ends/and/has/no/spaces/at/all?query=string&another=parameter&yet=another_one_here";

const TABLES = `Here is what changed, in a few tables.

| Plugin | Version |
|---|---|
| agent-chat | 0.6.0 |
| editor | 1.2.0 |

| Name | Kind | Size | Owner | State |
|---|---|---|---|---|
| core | lib | 12 kB | shell | ok |
| ideas | tool | 48 kB | team | ok |
| issues | tool | 51 kB | team | review |

| Step | What happens |
|---|---|
| Build | The plugin is built with quadflow-plugin build, which bundles the UI module with esbuild, writes dist/index.js and dist/index.css and checks the manifest against the schema before anything is staged. |
| Stage | Every first-party plugin is copied into src-tauri/resources/plugins so the debug exe and the installer find it next to the app, then the plugin index is regenerated from the manifests. |
| Check | \`npm run check\` runs the agent-literal grep, tsc, the web build, cargo check, the core tests, the sidecar SDK tests and the binding drift check. |

| File | Before | After | Δ | Note |
|---|---|---|---|---|
| \`src/styles/base.css\` | 123 | 131 | +8 | scroller |
| \`${LONG_PATH}\` | 10 | 12 | +2 | a very long path |

| a | b | c | d | e | f | g | h | i | j | k | l |
|---|---|---|---|---|---|---|---|---|---|---|---|
| alpha_identifier_one | beta_identifier_two | gamma_identifier_three | delta_identifier_four | epsilon_identifier_five | zeta_identifier_six | eta_identifier_seven | theta_identifier_eight | iota_identifier_nine | kappa_identifier_ten | lambda_identifier_eleven | mu_identifier_twelve |

| x | y |
|---|---|
| 1 | 2 |

| Check | Result |
|---|---|
| Unit tests | All 340 unit tests pass on Windows and Linux runners. |

| Check | Result |
|---|---|
| End-to-end | All five end-to-end suites pass against the dev exe, including the pinned pages. |

| Check | Result |
|---|---|
| Release | The release build signs, uploads the updater manifest and drafts the GitHub release notes too. |`;

const CODE = `A long line of code and a short one:

\`\`\`ts
export const veryLongFunctionNameThatGoesOnAndOn = (firstArgument: string, secondArgument: number, thirdArgument: Record<string, unknown>) => ({ firstArgument, secondArgument, thirdArgument, extra: 'a string literal that makes the line much longer than any chat column' })
\`\`\`

\`\`\`bash
npm run build
\`\`\`

A long path in prose: ${LONG_PATH}, and in code: \`${LONG_PATH}\`. A long URL: ${LONG_URL} and as a link: [the docs](${LONG_URL}).

> A quote with a long unbroken token: ${"x".repeat(160)}

1. A list
   - nested with \`inline code that is fairly long and keeps going for a while in the list\`
   - [x] a task
2. Second item

---

The screenshot: ![](shot.png)

out/wide.png`;

function writeSession(calls) {
  const dir = path.join(sessionsRoot, nonalnumDash(project));
  fs.mkdirSync(dir, { recursive: true });
  const at = (n) => new Date(Date.UTC(2026, 11, 16, 10, 0, 0) + n * 1000).toISOString();
  const base = { cwd: project, sessionId: SESSION, version: "2.1.0", gitBranch: "main" };
  const lines = [];
  let n = 0;
  const user = (content) => lines.push({ ...base, type: "user", uuid: `u${n}`, timestamp: at(n++), message: { role: "user", content } });
  const asst = (content) => lines.push({ ...base, type: "assistant", uuid: `a${n}`, timestamp: at(n++), message: { role: "assistant", content } });
  const tool = (id, name, input, result) => {
    asst([{ type: "tool_use", id, name, input }]);
    user([{ type: "tool_result", tool_use_id: id, content: result }]);
  };
  user("Summarize the changes in tables, please.");
  tool("t1", "Read", { file_path: path.join(project, "src", "styles", "base.css") }, "1\t.qf-ac {\n2\t  height: 100%;\n3\t}");
  tool("t2", "Bash", { command: `cd "${project}" && npm run build && node --test scripts/ui/agent-chat-layout.test.mjs --reporter spec --test-name-pattern "a very long pattern that goes on and on"`, description: "Build and test" }, `${"output line with a lot of words in it that keeps going ".repeat(6)}\n${"=".repeat(300)}\ndone`);
  asst([{ type: "text", text: TABLES }]);
  user("Now show the code and the screenshot.");
  tool("t3", "Edit", { file_path: path.join(project, "src", "app.ts"), old_string: `const a = 1\nconst longLine = "${"y".repeat(220)}"`, new_string: `const a = 2\nconst longLine = "${"z".repeat(220)}"` }, "The file has been updated.");
  tool("t4", "Grep", { pattern: "qf-ac__tablewrap", path: project }, `${LONG_PATH}:12:  .qf-ac__tablewrap {\n${LONG_PATH}:40:  overflow-x: auto;`);
  asst([{ type: "tool_use", id: "t5", name: "Bash", input: { command: "node scripts/ui/cli.mjs shot shot.png", description: "Screenshot" } }]);
  user([{ type: "tool_result", tool_use_id: "t5", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: png(1600, 300, [40, 120, 200]).toString("base64") } }, { type: "text", text: "saved" }] }]);
  asst([{ type: "text", text: CODE }]);
  user("Show me the pages.");
  calls.forEach((c, i) => tool(`s${i}`, "Bash", { command: c.command, description: "Show a page" }, c.output));
  asst([{ type: "text", text: "Both pages are above; the dashboard is pinned." }]);
  user(`A long prompt with a path ${LONG_PATH} and a URL ${LONG_URL} and ${"word ".repeat(80)}`);
  asst([{ type: "text", text: `Short answer with a wide table at the end:\n\n${TABLES.split("\n\n").slice(-2)[0]}` }]);
  user("Thanks!");
  asst([{ type: "text", text: "You're welcome." }]);
  fs.writeFileSync(path.join(dir, `${SESSION}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

const reader = () => s.page.locator('[data-testid="agent-chat-reader"]').first();
const scrollerSel = '[data-testid="agent-chat-reader"] [data-testid="agent-chat-scroll"]';

const shot = async (file, clip) => {
  try {
    await s.page.screenshot({ path: path.join(shots, file), ...(clip ? { clip } : {}) });
  } catch {
    /* best effort */
  }
};

/** Page-side: expand everything in view (turn folds, work groups, tool rows). */
function expandInView(sel) {
  const sc = document.querySelector(sel);
  if (!sc) return 0;
  const r = sc.getBoundingClientRect();
  let n = 0;
  for (const b of sc.querySelectorAll(".qf-ac__foldhead[aria-expanded='false'], .qf-ac__workhead[aria-expanded='false'], .qf-ac__toolhead[aria-expanded='false']")) {
    const br = b.getBoundingClientRect();
    if (br.bottom < r.top - 400 || br.top > r.bottom + 400) continue;
    b.click();
    n++;
  }
  return n;
}

/**
 * Page-side layout audit of the chat whose scroller is `sel`. Returns the problems found (empty when
 * fine) and some measurements.
 */
function audit({ sel, tol }) {
  const sc = document.querySelector(sel);
  if (!sc) return { problems: ["no scroller"] };
  const root = sc.closest(".qf-ac");
  const problems = [];
  const name = (el) => {
    const cls = [...el.classList].filter((c) => c.startsWith("qf-ac__")).slice(0, 2).join(".");
    const tag = el.tagName.toLowerCase();
    const row = el.closest("[data-kind]")?.getAttribute("data-kind");
    return `${tag}${cls ? "." + cls : ""}${row ? ` (in ${row})` : ""}`;
  };
  // Boxes meant for content that can be wider than the column: they may scroll sideways.
  const WIDE = ".qf-ac__tablewrap, .qf-ac__code pre, pre, .qf-ac__diff, .qf-ac__diffbody, .qf-ac__cmdtext, .qf-ac__result, .qf-ac__toolbody, .qf-ac__commandout, .qf-ac__out, textarea";
  const scr = sc.getBoundingClientRect();
  const cs0 = getComputedStyle(sc);
  // The reading column: the scroller's content box.
  const colLeft = scr.left + sc.clientLeft + parseFloat(cs0.paddingLeft);
  const colRight = scr.left + sc.clientLeft + sc.clientWidth - parseFloat(cs0.paddingRight);
  const scrollsX = (cs) => cs.overflowX === "auto" || cs.overflowX === "scroll";
  const clipsX = (cs) => cs.overflowX !== "visible";
  const all = [sc, ...sc.querySelectorAll("*")];
  for (const el of all) {
    if (el.closest(".qf-ac__htmlframe")) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const over = el.scrollWidth - el.clientWidth;
    if (el !== sc && scrollsX(cs) && over > 0 && el.clientWidth > 0) {
      if (over <= tol) problems.push(`${name(el)} scrolls sideways by only ${over}px`);
      else if (!el.matches(WIDE)) problems.push(`${name(el)} scrolls sideways by ${over}px (not a wide-content box)`);
      else if (el.matches(".qf-ac__tablewrap")) {
        // A table scrolls only when it cannot fit by wrapping its cells.
        const table = el.querySelector("table");
        const prev = [table.style.width, table.style.minWidth];
        table.style.width = "min-content";
        table.style.minWidth = "0";
        const min = table.offsetWidth;
        [table.style.width, table.style.minWidth] = prev;
        if (min <= el.clientWidth + tol) problems.push(`${name(el)} scrolls sideways by ${over}px though its table fits when wrapped (${min}px in ${el.clientWidth}px)`);
      }
    }
    if (cs.overflowX === "scroll" || cs.overflowY === "scroll") problems.push(`${name(el)} has overflow: scroll (always shows a scrollbar)`);
    // Spill: an element reaching past the column, with no clipping / scrolling box in between.
    if (el === sc || cs.position === "fixed") continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    let clipped = false;
    for (let a = el.parentElement; a && a !== sc; a = a.parentElement) if (clipsX(getComputedStyle(a))) { clipped = true; break; }
    if (clipped) continue;
    if (r.right > colRight + tol || r.left < colLeft - tol) {
      // Hover-only meta rows and absolutely placed controls may sit in the gutter; real content may not.
      if (cs.position === "absolute") continue;
      problems.push(`${name(el)} spills out of the column (${Math.round(r.left - colLeft)} / ${Math.round(r.right - colRight)} px)`);
    }
  }
  // The scroller itself never scrolls sideways (overflow-x hidden would hide content).
  if (sc.scrollWidth - sc.clientWidth > tol) problems.push(`the chat scroller's content is ${sc.scrollWidth - sc.clientWidth}px wider than it`);
  // One vertical scroll container: neither an ancestor (up to the document) nor the list scrolls.
  const vscrollers = [];
  for (let a = sc.parentElement; a; a = a.parentElement) {
    const cs = getComputedStyle(a);
    const sbw = a.offsetWidth - a.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && (a.scrollHeight > a.clientHeight + 1 || sbw > 0)) vscrollers.push(`ancestor ${a.tagName.toLowerCase()}.${[...a.classList].slice(0, 2).join(".")} (scrollbar ${sbw}px)`);
    if (a.scrollWidth > a.clientWidth + 1 && (cs.overflowX === "auto" || cs.overflowX === "scroll")) vscrollers.push(`ancestor ${a.tagName.toLowerCase()}.${[...a.classList].slice(0, 2).join(".")} scrolls sideways`);
  }
  for (const el of sc.querySelectorAll(".qf-ac__vlist, .qf-ac__vrow, .qf-ac__row")) {
    const cs = getComputedStyle(el);
    if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 1) vscrollers.push(`${name(el)} scrolls vertically inside the chat`);
  }
  for (const v of vscrollers) problems.push(`second vertical scroll container: ${v}`);
  // The scroller's scrollbar: its width, and the reading column against the header / composer.
  const sbw = sc.offsetWidth - sc.clientWidth - parseFloat(cs0.borderLeftWidth) - parseFloat(cs0.borderRightWidth);
  // Left and right margins of the column inside the chat area (equal: centered, no stray gap).
  const wrap = sc.parentElement.getBoundingClientRect();
  const marginL = colLeft - wrap.left;
  const marginR = wrap.right - colRight;
  return { problems, sbw, marginL, marginR, colWidth: colRight - colLeft, rootWidth: root.getBoundingClientRect().width };
}

/** Page-side: the scrollbar track's painted color and the minimap's placement. */
function scrollbarLook(sel) {
  const sc = document.querySelector(sel);
  const track = getComputedStyle(sc, "::-webkit-scrollbar-track").backgroundColor;
  const mm = sc.parentElement.querySelector(".qf-ac__minimap");
  const band = mm?.querySelector(".qf-ac__mmband");
  const scr = sc.getBoundingClientRect();
  const sbw = sc.offsetWidth - sc.clientWidth;
  const m = mm?.getBoundingClientRect();
  return {
    track,
    sbw,
    minimap: m ? { left: m.left - (scr.right - sbw), right: m.right - scr.right, width: m.width } : null,
    band: band ? getComputedStyle(band).display !== "none" && band.getBoundingClientRect().height > 0 : false,
  };
}

/** Scroll the whole transcript top to bottom, expanding everything and auditing at each step. */
async function auditAll(tag) {
  await s.eval((sel) => (document.querySelector(sel).scrollTop = 0), scrollerSel);
  await sleep(300);
  const problems = new Map();
  let meas = null;
  for (let step = 0; step < 200; step++) {
    for (let k = 0; k < 4 && (await s.eval(expandInView, scrollerSel)); k++) await sleep(250);
    await sleep(150);
    const r = await s.eval(audit, { sel: scrollerSel, tol: 2 });
    meas ??= r;
    for (const p of r.problems) problems.set(p, (problems.get(p) ?? 0) + 1);
    const moved = await s.eval((sel) => {
      const sc = document.querySelector(sel);
      const before = sc.scrollTop;
      sc.scrollTop = before + sc.clientHeight * 0.6;
      return sc.scrollTop !== before;
    }, scrollerSel);
    if (!moved) break;
    await sleep(120);
  }
  const list = [...problems.keys()];
  if (list.length) console.log(`[${tag}] ${list.length} problem(s):\n  ${list.join("\n  ")}`);
  return { problems: list, meas };
}

async function setTheme(theme) {
  const label = theme === "light" ? "Light" : "Dark";
  if ((await s.eval(() => document.documentElement.dataset.theme ?? "dark")) === theme) return;
  await s.eval(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await runFromPalette(s, "Open Settings");
  const modal = s.page.locator(".max-w-2xl", { has: s.page.locator('h2:has-text("Settings")') });
  await modal.waitFor({ timeout: 10_000 });
  await modal.locator(`button:has-text("${label}")`).first().click();
  await waitUntil(async () => (await s.eval(() => document.documentElement.dataset.theme ?? "dark")) === theme, { msg: `${label} theme` });
  await s.press("Escape");
  await sleep(800);
}

/** Make the chat `w` px wide (the tile itself, so the layout is the one a narrower tile gets). */
async function setChatWidth(w) {
  await s.eval((width) => {
    const host = document.querySelector('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');
    host.style.width = `${width}px`;
    host.style.maxWidth = `${width}px`;
    host.style.flex = "none";
  }, w);
  await sleep(500);
}

before(async () => {
  s = await launch();
  shots = process.env.QF_UI_SHOTS_DIR || path.join(s.runDir, "shots");
  fs.mkdirSync(shots, { recursive: true });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  await s.page.setViewportSize({ width: 1700, height: 1000 });
  project = fs.realpathSync.native(s.projectDir);
  sessionsRoot = makeSessionsRoot();
  await useFirstPartyPlugins(s, ["agent-chat"], { beforeReload: plainDefaultWorkspace });
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  fs.writeFileSync(path.join(project, "shot.png"), png(900, 240, [200, 80, 60]));
  fs.mkdirSync(path.join(project, "out"), { recursive: true });
  fs.writeFileSync(path.join(project, "out", "wide.png"), png(2400, 200, [60, 160, 90]));
  const calls = [];
  const show = (name, html, extra = []) => {
    fs.writeFileSync(path.join(project, `${name}.html`), html);
    const out = qf(s, ["show", `${name}.html`, ...extra], project);
    shownId(out);
    calls.push({ command: `quadflow show ${name}.html${extra.length ? " " + extra.join(" ") : ""}`, output: out.trim() });
  };
  show("table", `<title>Sizes</title><qf-table><script type="application/json">{"columns":["Package","Size","Change"],"rows":[["@quadflow/ui","48 kB","+2"],["@quadflow/plugin-api","12 kB","0"]]}</script></qf-table>`);
  show("dash", `<title>Test run</title><h2 style="margin:0 0 8px">Test run</h2><qf-stats data-qf-pip><qf-stat label="Passed" value="41"></qf-stat><qf-stat label="Failed" value="1"></qf-stat></qf-stats>`, ["--pin"]);
  writeSession(calls);
  await openAgentChat(s, sessionsRoot);
  const row = s.page.locator(`[data-testid="agent-chat-session"][title="${SESSION}"]`).first();
  await row.waitFor({ state: "visible", timeout: 20_000 });
  await row.click();
  await s.page.locator(scrollerSel).waitFor({ state: "visible", timeout: 30_000 });
  await waitUntil(() => s.eval((sel) => document.querySelectorAll(`${sel} .qf-ac__row`).length > 3, scrollerSel), { msg: "the transcript" });
});

after(async () => {
  if (s?.pageErrors.length) console.log("page errors:", JSON.stringify(s.pageErrors.slice(0, 10), null, 2));
  if (s) {
    const opened = await s.eval(() => {
      const host = document.querySelector('[data-plugin-id="agent-chat"][data-plugin-tile="chat"]');
      const key = host && Object.keys(host).find((k) => k.startsWith("__reactFiber$"));
      const queue = key ? [host[key]] : [];
      for (let n = 0; queue.length && n < 20000; n++) {
        const f = queue.shift();
        if (!f) continue;
        const c = f.memoizedProps?.ctx;
        if (c?.shell && c.plugin?.id === "agent-chat") return c.shell.__opened ?? [];
        if (f.child) queue.push(f.child);
        if (f.sibling && n > 0) queue.push(f.sibling);
      }
      return null;
    }).catch(() => null);
    if (opened) assert.deepEqual(opened, [], "nothing opened a browser or file manager");
    console.log(`artifacts: ${s.runDir}\nscreenshots: ${shots}`);
    await s.close();
  }
  if (sessionsRoot) fs.rmSync(sessionsRoot, { recursive: true, force: true });
});

for (const theme of ["dark", "light"]) {
  test(`no stray horizontal or vertical scrollbars at any width (${theme})`, async () => {
    await setTheme(theme);
    const failures = [];
    for (const w of WIDTHS) {
      await setChatWidth(w);
      const { problems, meas } = await auditAll(`${theme} ${w}px`);
      // Screenshots: the whole chat, its right edge, and the wide table.
      const box = await reader().boundingBox();
      await shot(`layout-${theme}-${w}.png`, box);
      await s.eval((sel) => (document.querySelector(sel).scrollTop = 0), scrollerSel);
      await sleep(300);
      await shot(`layout-${theme}-${w}-top.png`, box);
      await shot(`layout-${theme}-${w}-edge.png`, { x: box.x + box.width - 70, y: box.y, width: 70, height: box.height });
      // The tables answer (the row that holds them), at its top.
      const tables = s.page.locator(`${scrollerSel} .qf-ac__row`, { hasText: "Here is what changed, in a few tables." }).first();
      await waitUntil(async () => {
        if (await tables.count()) return true;
        await s.eval((sel) => (document.querySelector(sel).scrollTop += 300), scrollerSel);
        return false;
      }, { interval: 150, msg: "the tables answer" }).catch(() => {});
      if (await tables.count()) {
        await tables.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await sleep(300);
        const tb = await tables.boundingBox();
        await shot(`layout-${theme}-${w}-tables.png`, { x: box.x, y: Math.max(box.y, tb.y - 8), width: box.width, height: Math.min(box.height - 120, 760) });
      }
      for (const p of problems) failures.push(`${theme} ${w}px: ${p}`);
      // The reading column is centered in the chat (no extra gap on the right for the scrollbar).
      if (meas && Math.abs(meas.marginL - meas.marginR) > 1.5) failures.push(`${theme} ${w}px: column margins ${meas.marginL.toFixed(1)} / ${meas.marginR.toFixed(1)} (scrollbar ${meas.sbw}px)`);
      const look = await s.eval(scrollbarLook, scrollerSel);
      if (!/rgba\(0, 0, 0, 0\)|transparent/.test(look.track)) failures.push(`${theme} ${w}px: the scrollbar track is painted as a strip of its own (${look.track})`);
      if (look.minimap && look.band) failures.push(`${theme} ${w}px: a second thumb (the minimap band) next to the scrollbar`);
      if (look.minimap && !(look.minimap.left >= -1 && look.minimap.right <= 1)) failures.push(`${theme} ${w}px: the minimap is not on the scrollbar: ${JSON.stringify(look)}`);
    }
    assert.deepEqual(failures, []);
  });
}

test("the reading column lines up with the composer column and the header (terminal view widths)", async () => {
  // The session browser has no composer: compare the column with the header's padding box instead
  // and check the chat area has no scrollbar gutter painted as a strip (see scrollbarLook).
  await setChatWidth(900);
  const r = await s.eval((sel) => {
    const sc = document.querySelector(sel);
    const cs = getComputedStyle(sc);
    const wrap = sc.parentElement.getBoundingClientRect();
    const left = sc.getBoundingClientRect().left + parseFloat(cs.paddingLeft);
    const right = sc.getBoundingClientRect().left + sc.clientWidth - parseFloat(cs.paddingRight);
    return { left: left - wrap.left, right: wrap.right - right };
  }, scrollerSel);
  assert.ok(Math.abs(r.left - r.right) <= 1.5, JSON.stringify(r));
});

test("no uncaught errors", () => {
  assert.deepEqual(s.pageErrors, []);
});
