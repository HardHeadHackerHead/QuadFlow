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
- `quadflow show --json` gives `{"ok":true,"data":{"id","title","file","source","bytes"}}`.

## Forms and answers

A plain `<form>` needs no script: its named fields are the answer (checkbox groups and
multi-selects become arrays, one checkbox true/false), saved as a draft while the user types and
sent by Submit; the chat adds Skip. **Forms are styled for you** (theme-matched, light and dark;
your own CSS wins). Radio / checkbox groups get a look by their content: a few short labels → a
segmented bar (radio) or pills (checkbox); options with a `<small>` description → cards (one per
row when the text is long); long labels, inline `<code>` or more than six → a list. Force one with `data-qf-choices="cards|pills|segmented|list"` on the group.
`required` fields are marked and checked before the answer is sent; the submit row stays in view.
Opt out with `<meta name="qf-style" content="none">` (page) or `class="qf-plain"` (part).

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

- `form`: questions with automatic choice styles and required fields
- `options`: compare approaches and pick one (`qf-options`, `qf-rank`)
- `dashboard`: headline numbers and charts (`qf-stats`, `qf-bar-chart`, `qf-line-chart`, `qf-table`)
