// Pane header modes and pixel minimum sizes (manifest `pane`, API 1.15), with the Music plugin's
// Visualizer (`header: "overlay"`, `minSize: [160, 40]`) next to a terminal.
//
//   node --test scripts/ui/pane-header.test.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { launch, HARNESS_TMP } from "./harness.mjs";
import { ensureFirstPartyPlugin, ensurePluginBuilt } from "./devplugins.mjs";

const PLUGIN = "music";
let s;

const shot = (name) => s.page.screenshot({ path: path.join(HARNESS_TMP, `${name}.png`) }).catch(() => undefined);
const paletteInput = () => s.page.locator('input[placeholder="Type a command or search..."]');

async function runFromPalette(title) {
  for (let i = 0; i < 30 && !(await paletteInput().isVisible()); i++) {
    await s.press("Control+k");
    await new Promise((r) => setTimeout(r, 1000));
  }
  await paletteInput().fill(title);
  const item = s.page.locator("div.cursor-pointer", { hasText: title }).first();
  await item.waitFor({ state: "visible", timeout: 60_000 });
  await item.click();
  await paletteInput().waitFor({ state: "hidden", timeout: 10_000 });
}

const vizWindow = () => s.page.locator(".tool-mosaic-window", { has: s.page.locator(`[data-plugin-id="${PLUGIN}"][data-plugin-tile="visualizer"]`) }).first();
const toolbarOf = (win) => win.locator(".mosaic-window-toolbar").first();

before(async () => {
  ensurePluginBuilt(PLUGIN);
  s = await launch();
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  await ensureFirstPartyPlugin(s, PLUGIN);
  await s.waitFor('button[title^="Terminal"]', { timeout: 60_000 });
  await s.page.locator('button[title^="Terminal"]').first().click()
  await s.page.locator("[data-terminal-id]").first().waitFor({ timeout: 30_000 });
  await runFromPalette("Music: Open Visualizer");
  await vizWindow().waitFor({ state: "visible", timeout: 30_000 });
});

after(async () => {
  await shot("pane-header-final");
  if (s) await s.close();
});

test("overlay header: hidden, shown while the top edge is hovered", async () => {
  const win = vizWindow();
  assert.match((await win.getAttribute("class")) ?? "", /header-overlay/);
  const bar = toolbarOf(win);
  const box = await win.boundingBox();
  await s.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await bar.evaluate((el) => getComputedStyle(el).opacity), "0");
  await shot("pane-header-hidden");
  await s.page.mouse.move(box.x + box.width / 2, box.y + 3);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await bar.evaluate((el) => getComputedStyle(el).opacity), "1");
  await shot("pane-header-hover");
});

test("right-click menu: 'Always show' brings the bar back, persisted per pane", async () => {
  const win = vizWindow();
  const box = await win.boundingBox();
  await s.page.mouse.move(box.x + 60, box.y + 3);
  await new Promise((r) => setTimeout(r, 300));
  await toolbarOf(win).click({ button: "right", position: { x: 60, y: 10 } });
  await s.page.getByRole("menuitemradio", { name: /Always show/ }).first().click();
  await new Promise((r) => setTimeout(r, 300));
  assert.doesNotMatch((await win.getAttribute("class")) ?? "", /header-overlay/);
  await shot("pane-header-always");
  // back to the plugin's default
  await toolbarOf(win).click({ button: "right", position: { x: 60, y: 10 } });
  await s.page.getByRole("menuitemradio", { name: /Show on hover/ }).first().click();
  await new Promise((r) => setTimeout(r, 300));
  assert.match((await win.getAttribute("class")) ?? "", /header-overlay/);
});

test("dragging a pane: the snap target holds still while hovered, and the drop lands there", async () => {
  const term = s.page.locator(".terminal-mosaic-window").first();
  const tb = await term.locator(".mosaic-window-toolbar").first().boundingBox();
  const viz = await vizWindow().boundingBox();
  await s.page.mouse.move(tb.x + 120, tb.y + tb.height / 2);
  await s.page.mouse.down();
  // past the drag threshold, then over the lower edge of the visualizer
  const tx = viz.x + viz.width / 2;
  const ty = viz.y + viz.height * 0.88;
  for (let i = 1; i <= 15; i++) await s.page.mouse.move(tb.x + 120 + ((tx - tb.x - 120) * i) / 15, tb.y + tb.height / 2 + ((ty - tb.y - tb.height / 2) * i) / 15);
  // jiggle a little for ~1.5s: the "Insert Below" target must not flicker away
  const label = s.page.getByText("Insert Below", { exact: true });
  let seen = 0;
  for (let i = 0; i < 15; i++) {
    await s.page.mouse.move(tx + (i % 2 ? 6 : -6), ty + (i % 3) * 3);
    await new Promise((r) => setTimeout(r, 100));
    if (await label.isVisible().catch(() => false)) seen++;
  }
  await shot("pane-drag-hover");
  await s.page.mouse.up();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(seen, 15, `target visible in ${seen}/15 samples`);
  const t2 = await s.page.locator(".terminal-mosaic-window").first().boundingBox();
  const v2 = await vizWindow().boundingBox();
  assert.ok(t2.y > v2.y + 20, `terminal (y ${t2.y}) should be below the visualizer (y ${v2.y})`);
  await shot("pane-drag-dropped");
});

test("min size: the visualizer can be dragged far below 20% of its split", async () => {
  const win = vizWindow();
  const before = await win.boundingBox();
  const split = s.page.locator(".mosaic-split").first();
  const sb = await split.boundingBox();
  const vertical = sb.width > sb.height; // a horizontal bar = column split
  const cx = sb.x + sb.width / 2;
  const cy = sb.y + sb.height / 2;
  await s.page.mouse.move(cx, cy);
  await s.page.mouse.down();
  const toward = (vertical ? before.y < cy : before.x < cx) ? -1 : 1;
  for (let i = 1; i <= 20; i++) {
    await s.page.mouse.move(vertical ? cx : cx + toward * i * 100, vertical ? cy + toward * i * 100 : cy);
  }
  await s.page.mouse.up();
  await new Promise((r) => setTimeout(r, 400));
  const after = await win.boundingBox();
  const root = await s.page.locator(".mosaic-layout").first().boundingBox();
  const size = vertical ? after.height : after.width;
  const total = vertical ? root.height : root.width;
  await shot("pane-header-min");
  assert.ok(size < total * 0.15, `visualizer ${size}px of ${total}px`);
  assert.ok(size >= (vertical ? 40 : 160) - 8, `visualizer ${size}px is below its minimum`);
});

const termWindow = () => s.page.locator(".terminal-mosaic-window").first();
const classOf = async (loc) => (await loc.getAttribute("class")) ?? "";

test("terminal: right-click the header → 'Show on hover' hides it, 'Always show' brings it back", async () => {
  const bar = termWindow().locator(".mosaic-window-toolbar").first();
  await bar.click({ button: "right", position: { x: 80, y: 10 } });
  await s.page.getByRole("menuitemradio", { name: /Show on hover/ }).first().click();
  await new Promise((r) => setTimeout(r, 300));
  assert.match(await classOf(termWindow()), /header-overlay/);
  await shot("pane-header-terminal-hidden");
  const box = await termWindow().boundingBox();
  await s.page.mouse.move(box.x + 80, box.y + 3);
  await new Promise((r) => setTimeout(r, 400));
  await bar.click({ button: "right", position: { x: 80, y: 10 } });
  await s.page.getByRole("menuitemradio", { name: /Always show/ }).first().click();
  await new Promise((r) => setTimeout(r, 300));
  assert.doesNotMatch(await classOf(termWindow()), /header-overlay/);
});

test("Settings → Pane Header Bars → On hover applies to every pane without its own choice", async () => {
  const modal = s.page.locator(".max-w-2xl", { has: s.page.locator('h2:has-text("Settings")') });
  await runFromPalette("Open Settings");
  await modal.waitFor({ timeout: 10_000 });
  await modal.getByRole("radio", { name: /On hover/ }).click();
  await s.press("Escape");
  await modal.waitFor({ state: "hidden", timeout: 5_000 });
  await new Promise((r) => setTimeout(r, 300));
  assert.match(await classOf(termWindow()), /header-overlay/);
  assert.match(await classOf(vizWindow()), /header-overlay/);
  await s.page.mouse.move(5, 5);
  await new Promise((r) => setTimeout(r, 400));
  await shot("pane-header-all-hidden");
  // back to the default
  await runFromPalette("Open Settings");
  await modal.waitFor({ timeout: 10_000 });
  await modal.getByRole("radio", { name: /^Always/ }).click();
  await s.press("Escape");
  await new Promise((r) => setTimeout(r, 300));
  assert.doesNotMatch(await classOf(termWindow()), /header-overlay/);
});

test("'All Visualizer panes' changes every pane of that kind; 'Default' goes back to the plugin's", async () => {
  const win = vizWindow();
  const box = await win.boundingBox();
  await s.page.mouse.move(box.x + 60, box.y + 3);
  await new Promise((r) => setTimeout(r, 400));
  await toolbarOf(win).click({ button: "right", position: { x: 60, y: 10 } });
  const menu = s.page.getByRole("menu", { name: "Header bar" });
  await menu.getByText("All Visualizer panes", { exact: true }).waitFor();
  await menu.getByRole("menuitemradio", { name: /Always show/ }).nth(1).click();
  await new Promise((r) => setTimeout(r, 300));
  assert.doesNotMatch(await classOf(vizWindow()), /header-overlay/);
  await shot("pane-header-kind-always");
  await toolbarOf(vizWindow()).click({ button: "right", position: { x: 60, y: 10 } });
  await shot("pane-header-kind-menu2");
  await s.page.getByRole("menuitemradio", { name: /^Default/ }).click();
  await new Promise((r) => setTimeout(r, 300));
  assert.match(await classOf(vizWindow()), /header-overlay/);
});

test("the header menu of a squashed pane draws above the pane below it", async () => {
  const win = vizWindow();
  const box = await win.boundingBox();
  assert.ok(box.height < 80, `visualizer should be short here (${box.height}px)`);
  await s.page.mouse.move(box.x + 60, box.y + 3);
  await new Promise((r) => setTimeout(r, 400));
  await toolbarOf(win).click({ button: "right", position: { x: 60, y: 10 } });
  const menu = s.page.getByRole("menu", { name: "Header bar" });
  await menu.waitFor();
  const mb = await menu.boundingBox();
  assert.ok(mb.y + mb.height > box.y + box.height + 40, "the menu reaches over the pane below");
  // the topmost element at a point of the menu that lies over the terminal is the menu itself
  const onTop = await s.page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[role="menu"]'), [mb.x + mb.width / 2, mb.y + mb.height - 12]);
  await shot("pane-header-menu-on-top");
  assert.ok(onTop, "menu is covered by another pane");
  await s.press("Escape");
  await s.page.mouse.click(5, 5);
});

test("a hidden header slides in when the mouse comes near the top (not only at the very edge)", async () => {
  const term = termWindow();
  const bar = term.locator(".mosaic-window-toolbar").first();
  await bar.click({ button: "right", position: { x: 80, y: 10 } });
  await s.page.getByRole("menuitemradio", { name: /Show on hover/ }).first().click();
  await new Promise((r) => setTimeout(r, 300));
  const box = await term.boundingBox();
  const opacity = () => bar.evaluate((el) => getComputedStyle(el).opacity);
  await s.page.mouse.move(box.x + box.width / 2, box.y + 150);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await opacity(), "0");
  await s.page.mouse.move(box.x + box.width / 2, box.y + 32);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await opacity(), "1", "shown 32px below the top edge");
  await s.page.mouse.move(box.x + box.width / 2, box.y + 150);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await opacity(), "0", "hidden again further down");
});
