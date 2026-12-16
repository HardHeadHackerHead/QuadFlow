# Writing a `quadflow show` page

## Rules

- One self-contained `.html` file (at most 2 MB), e.g. in the system temp folder. A fragment
  (`<div>…</div><style>…</style>`) is fine; it is wrapped in a document. The `<title>` is used
  when `--title` is not given.
- Inline everything: `<style>`, `<script>`, SVG, `data:` images. **No network**: external
  scripts, stylesheets, fonts, images and `fetch` are blocked. No chart libraries: use the
  components below, or SVG / HTML+CSS and a little vanilla JS.
- Width is fluid (the chat column, ~400–1000 px): use `%`, `flex`, `grid`, `viewBox` SVGs. Never
  size with `vh` / `100%` height; the frame grows to the content's height (up to 1600 px, then
  it scrolls). The user can open it fullscreen.
- Links do not navigate. Forms do not go anywhere: a submit becomes the page's answer.
- Give it a `<title>` (and `<meta name="description" content="…">`): a page that does not start
  with a heading gets a header from them (or from its first paragraph). Off:
  `<meta name="qf-header" content="off">`.
- Done for you: images, canvases and SVG shrink to the column; a table wider than the column
  scrolls in its own box; long words wrap.
- `quadflow show --json` gives `{"ok":true,"data":{"id","title","file","source","bytes","warnings"}}`.

## Checks and snapshots

`quadflow show` checks the page and prints warnings (`--json`: `warnings: [{code, message, hint}]`);
the page is shown anyway. Fix them and show it again — once, not in a loop. Codes: `no-title`,
`fixed-width` (over ~600px), `viewport-units` (vw / vh), `fixed-background` / `no-theme-colors`
(use the --qf-* variables), `external-resource` / `local-resource` / `network-call` /
`nested-frame` (blocked), `script-syntax`, `field-no-name` (left out of the answer),
`choice-no-label` / `choice-duplicate`, `many-questions` (steps off), `unknown-element`,
`bad-json`, `kit-no-data`, `question-no-options`, `large-page`.

`quadflow show snapshot <file.html | id> [--width 720] [--theme dark|light] [--out x.png] [--full]`
renders the page exactly as the chat does (same frame, theme and components; headless Edge or
Chrome, no window) and prints the PNG's path — look at it — plus problems found while rendering:
`render-overflow` / `render-too-wide` (wider than the frame), `render-kit-error`,
`render-broken-image`, `render-error` (a script failed), `render-blocked` (a load the page policy
stopped), `render-tall` (over the 1600px the chat
shows at once). Snapshot a complex page before showing it; check a narrow column with `--width 480`.

## Forms and answers

A plain `<form>` needs no script: its named fields are the answer (checkbox groups and
multi-selects become arrays, one checkbox true/false), saved as a draft while the user types and
sent by Submit; the chat adds Skip. **Forms are styled for you** (theme-matched, light and dark;
your own CSS wins). Radio / checkbox groups get a look by their content: a few short labels → a
segmented bar (radio) or pills (checkbox); options with a `<small>` description → cards (one per
row when the text is long); long labels, inline `<code>` or more than six → a list. Force one with `data-qf-choices="cards|pills|segmented|list"` on the group.
`required` fields are marked and checked before the answer is sent; the submit row stays in view.
Opt out with `<meta name="qf-style" content="none">` (page) or `class="qf-plain"` (part).

Options can show what they mean: an element with `data-qf-preview` inside an option's label goes
into one preview area under the group, which shows the option pointed at or picked
(`data-qf-preview="inline"` on the group keeps each preview in its card).

**Step by step.** A form with three or more questions asks them one at a time: a progress bar,
Back / Next (Next checks the step's required fields; Enter works too), and a last step that lists
every answer with Edit links, then Submit. A question is a fieldset, a `<qf-question>`, a named kit
input, a label with its field, or a block of named fields; a heading or paragraph right before a
question belongs to it, a form that starts with an `<h1>`/`<h2>` keeps that intro on every step.
Short one-line fields (text, number, date, select…) in a row share a step. Mark the steps yourself
with `data-qf-step` on sections; turn it off with `<form data-qf-steps="off">` (forced on with
`data-qf-steps="on"`). Drafts and answers work as before; an answered page shows the review.

With script, use `qf`: `qf.save(data)` = draft (turns the automatic capture off),
`qf.submit(data)` (checks `required` fields first; `{validate: false}` skips that), `qf.skip()`,
`qf.validate()` (all Promises except validate). `qf.answer` = saved `{status, revision, data}`
or null; the `qf:answer` event fires when it is restored.

`quadflow show answer <id> [--wait <s>] [--draft] [--json]`: `--json` gives
`{"ok":true,"data":{"answered","status","data",…}}`; `--draft` also shows unsubmitted input.

## Components

Themed, accessible elements: data as JSON in a child `<script type="application/json">` (or
`el.data = …`), options as attributes. Give an input element `name="…"` (and `required`) inside
your `<form>`: its value is part of the answer.

| Element | Use | Data / attributes |
|---|---|---|
| `qf-bar-chart` | compare amounts | `{"a": 1, …}` or `{"labels": […], "series": [{"name", "values"}]}`; `stacked`, `horizontal`, `unit`, `prefix`, `title`, `subtitle` |
| `qf-line-chart` | change over time | same data; `area`, `zero`, `unit` |
| `qf-donut` | parts of one whole (≤ 8) | `{"label": value}`; `unit`, `center`, `center-label` |
| `qf-stats` > `qf-stat` | headline numbers | `label value delta="+8%" good="up\|down" vs trend="1,3,2"` |
| `qf-sparkline` | inline trend | `values="1,3,2"` |
| `qf-table` | rows to scan / pick | `{"columns": [{"key","label"}], "rows": [{…}]}`; `filter`, `selectable` (`single`): answer = row ids |
| `qf-question` | one question: options with icon, description, preview | see below; `name`, `title`, `desc`, `type="choice\|multi\|text\|scale"`, `required` |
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

### `qf-question`

One question, the building block for asking. `type`: `choice` (one; the default with options),
`multi` (several), `text` (`multiline`, `placeholder`, `maxlength`) or `scale` (`min` 1, `max` 5,
`labels="Low|High"` for the ends or one per point). Options are `<qf-option value title desc icon
recommended>` children (or `<option>`, or JSON `{"options": [{"value", "title", "desc", "icon",
"preview"}]}`); `icon` is an emoji or inline `<svg>`. What is inside a `<qf-option>` is its
**preview** (HTML: what it looks like): the question shows one preview area that follows the option
pointed at or picked; `preview="inline"` shows each option's preview in its card. Value: the
option's `value`, an array (multi), the text, or a number (scale).

```html
<form>
  <qf-question name="style" title="Which header style?" required>
    <qf-option value="accent" title="Accent" desc="Brand color bar" icon="🎨"><div class="mock accent">…</div></qf-option>
    <qf-option value="neutral" title="Neutral" desc="Quiet surface" icon="◻️" recommended><div class="mock neutral">…</div></qf-option>
  </qf-question>
  <qf-question name="density" type="scale" min="1" max="5" labels="Roomy|Compact" title="How dense?"></qf-question>
  <qf-question name="notes" type="text" multiline title="Anything else?"></qf-question>
  <button>Submit</button>
</form>
```

## Theme

The page is styled like the chat in light and dark. For your own CSS use these variables (on
`:root`) instead of fixed colors; `<html data-theme="dark|light">` tells you the mode, and the
values update live.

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

## Examples

`quadflow show kit <name>` prints a complete page to copy and adapt:

- `question`: `qf-question` with icons and live previews, asked step by step
- `steps`: a plain HTML form asked step by step, with option previews (`data-qf-preview`)
- `form`: questions with automatic choice styles and required fields
- `options`: compare approaches and pick one (`qf-options`, `qf-rank`)
- `dashboard`: headline numbers and charts (`qf-stats`, `qf-bar-chart`, `qf-line-chart`, `qf-table`)
