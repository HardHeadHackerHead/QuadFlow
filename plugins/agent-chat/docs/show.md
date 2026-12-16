# Show pages in Agent Chat

The user reads this session in QuadFlow's Agent Chat. When a picture explains better than text,
show an HTML page inline in the chat:

```bash
quadflow show report.html --title "Bundle size by package"
```

It prints `Shown in Agent Chat: <title> (<id>)`, the path of a copy (later edits to the file
do not change the chat) and `Id: <id>`. Exit code 0 means the user sees it. Add `--json` for
`{"ok":true,"data":{"id","title","file","source","bytes"}}`.

**Use it for** charts, diagrams (architecture, flows, timelines), comparisons and tables of
numbers, and UI mockups you draw yourself. **Not for** plain text answers, code, or anything
Markdown already shows well. Do not restate the page in your reply: a sentence about what it shows
(or what to look at) is enough.

**Not just to display an image.** To show a screenshot or other image file as it is, put its path
on its own line in your reply (`out/shot.png`) or write `![](out/shot.png)` — Agent Chat shows it
inline, with a full-size view on click. Images inside a page are fine when the page adds something
around them: before/after side by side, annotations or callouts, a mockup built around a screenshot.

## Writing the page

- One self-contained `.html` file (at most 2 MB), e.g. in the system temp folder. A fragment
  (`<div>…</div><style>…</style>`) is fine; it is wrapped in a document.
- Inline everything: `<style>`, `<script>`, SVG, `data:` images. **No network**: external
  scripts, stylesheets, fonts, images and `fetch` are blocked. No chart libraries: use the
  [components](#components) (charts, tables, …) or draw with SVG / HTML+CSS and a little vanilla JS.
- Width is fluid (the chat column, ~400–1000 px): use `%`, `flex`, `grid`, `viewBox` SVGs. Never
  size with `vh` / `100%` height; the frame grows to the content's height (up to 1600 px, then
  it scrolls). The user can open it fullscreen.
- Links do not navigate. Forms do not go anywhere: a submit becomes the page's answer (below).

## Asking through a page

A page can also ask: choose between options (layouts, mockups side by side), rank or reorder,
fill several fields, mark up a mockup. A plain yes/no or one short question → ask in chat instead.
The answer is only saved; you read it yourself — nothing is sent to you:

```bash
quadflow show ask.html            # note the <id>
quadflow show answer <id> --wait 300
```

Run the wait with your shell tool's timeout a little above it (Claude Code Bash: `timeout`
310000). Exit 0 = answered (JSON of the answer, or "skipped"); exit 3 = no answer yet. If it
times out, **do not wait again**: end your turn telling the user to answer the page and say when.
When they say they answered (or changed it), read it with `quadflow show answer <id>` (no wait).
Only read answers this way. `--json` gives `{"ok":true,"data":{"answered","status","data",…}}`;
`--draft` also shows unsubmitted input.

A plain `<form>` needs no script: its named fields are the answer (checkbox groups and
multi-selects become arrays, one checkbox true/false), saved as a draft while the user types and
sent by Submit; a Skip button is added by the chat. **Forms are styled for you** (theme-matched
fields and buttons, light and dark; your own CSS wins): write plain HTML. Radio / checkbox groups
get a look by their content — a few short labels: a segmented bar (radio) or pills (checkbox);
options with a `<small>` description: cards; more than six: a list — or force one with
`data-qf-choices="cards|pills|segmented|list"` on the group. `required` fields are marked and
checked before the answer is sent. The submit row stays in view. Opt out with
`<meta name="qf-style" content="none">` (page) or `class="qf-plain"` (part).

```html
<title>Pick a layout</title>
<form>
  <fieldset><legend>Layout</legend>
    <label><input type="radio" name="layout" value="a" required> Sidebar <small>Nav on the left</small></label>
    <label><input type="radio" name="layout" value="b"> Tabs <small>Nav on top</small></label>
  </fieldset>
  <label>Notes <textarea name="notes"></textarea></label>
  <button>Submit</button>
</form>
```

With script, use `qf`: `qf.save(data)` = draft (turns the automatic capture off),
`qf.submit(data)` (checks `required` fields first; `{validate: false}` skips that),
`qf.skip()`, `qf.validate()` (all Promises except validate). `qf.answer` = saved
`{status, revision, data}` or null; the `qf:answer` event fires when it is restored.

## Components

Ready-made, themed, accessible elements: data as JSON in a child
`<script type="application/json">` (or `el.data = …`), options as attributes. Give an input
element `name="…"` (and `required`) inside your `<form>`: its value is part of the answer.

| Element | Use | Data / attributes |
|---|---|---|
| `qf-bar-chart` | compare amounts | `{"a": 1, …}` or `{"labels": […], "series": [{"name", "values"}]}`; `stacked`, `horizontal`, `unit`, `prefix`, `title`, `subtitle` |
| `qf-line-chart` | change over time | same data; `area`, `zero`, `unit` |
| `qf-donut` | parts of one whole (≤ 8) | `{"label": value}`; `unit`, `center`, `center-label` |
| `qf-stats` > `qf-stat` | headline numbers | `label value delta="+8%" good="up\|down" vs trend="1,3,2"` |
| `qf-sparkline` | inline trend | `values="1,3,2"` |
| `qf-table` | rows to scan / pick | `{"columns": [{"key","label"}], "rows": [{…}]}`; `filter`, `selectable` (`single`): answer = row ids |
| `qf-options` | choose between approaches | `{"options": [{"id","title","summary","pros","cons","facts","recommended"}]}`; `multiple`: answer = id(s) |
| `qf-rank` | order by priority | `[{"id","label","desc"}]`: answer = ids in order |
| `qf-kanban` | sort items into groups | `{"columns": [{"id","title","cards": [{"id","title","desc","tag"}]}]}`: answer = `{column: [ids]}` |
| `qf-slider` / `qf-rating` / `qf-tags` | a number / stars / labels | `min max step value unit label` / `max labels="Bad\|…\|Great"` / `value="a,b" suggestions="…"` |
| `qf-compare` | before / after | children `data-before` / `data-after` (or `before`/`after` image URLs) |
| `qf-timeline` | milestones, roadmap | `[{"date","title","desc","status": "done\|now\|next\|risk"}]` |
| `qf-tabs`, `<details>` | long pages | children with `data-tab="Label"`; `<details><summary>` is styled |
| `qf-callout` | a note that must not be missed | `type="info\|tip\|success\|warn\|danger" heading` |
| `qf-code`, `qf-diff` | code to copy, a change | text (escape `<`), `lang`, `lines` / `{"before","after"}`, `filename` |

```html
<qf-bar-chart title="Bundle size" unit="KB"><script type="application/json">{"core": 412, "ui": 188}</script></qf-bar-chart>
<form><qf-rank name="order"><script type="application/json">["Speed", "Docs", "Tests"]</script></qf-rank><button>Submit</button></form>
```

## Theme contract

The page is styled like the chat in light and dark. Use these CSS variables (set on `:root`)
instead of fixed colors; `<html data-theme="dark|light">` tells you which mode is on, and the
values update live when the user switches.

| Variable | Use |
|---|---|
| `--qf-bg`, `--qf-surface` | page background, cards / panels |
| `--qf-text`, `--qf-muted` | text, secondary text and axis labels |
| `--qf-border` | lines, gridlines, table rules |
| `--qf-accent` | highlights, the one series that matters |
| `--qf-series-1` … `--qf-series-8` | categorical colors for series (in this order) |
| `--qf-good`, `--qf-bad`, `--qf-warn` | status / deltas |
| `--qf-font`, `--qf-mono` | the chat's fonts |

Defaults (overridable): body padding 16px, 14px text in `--qf-font`, tables with `--qf-border`
rules.

## Example

```html
<title>Requests per day</title>
<style>
  .bars { display: flex; gap: 6px; align-items: end; height: 160px }
  .bar { flex: 1; background: var(--qf-series-1); border-radius: 4px 4px 0 0 }
  .bar:hover { background: var(--qf-accent) }
  .labels { display: flex; gap: 6px; color: var(--qf-muted); font-size: 12px }
  .labels span { flex: 1; text-align: center }
</style>
<div class="bars" id="b"></div>
<div class="labels" id="l"></div>
<p id="tip" style="color: var(--qf-muted)">Hover a bar.</p>
<script>
  const data = { Mon: 120, Tue: 180, Wed: 90, Thu: 210, Fri: 160 }
  const max = Math.max(...Object.values(data))
  for (const [day, n] of Object.entries(data)) {
    const bar = Object.assign(document.createElement('div'), { className: 'bar' })
    bar.style.height = (n / max) * 100 + '%'
    bar.onmouseenter = () => (tip.textContent = `${day}: ${n} requests`)
    b.append(bar)
    l.append(Object.assign(document.createElement('span'), { textContent: day }))
  }
</script>
```

Then `quadflow show requests.html` (the `<title>` is used when `--title` is not given).
