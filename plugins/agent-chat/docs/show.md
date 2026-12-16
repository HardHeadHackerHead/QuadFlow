# Show pages in Agent Chat

The user reads this session in QuadFlow's Agent Chat. When a picture explains better than text,
show an HTML page inline in the chat:

```bash
quadflow show report.html --title "Bundle size by package"
```

It prints `Shown in Agent Chat: <title> (<id>)` and the path of a copy (later edits to the file
do not change the chat). Exit code 0 means the user sees it. Add `--json` for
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
  scripts, stylesheets, fonts, images and `fetch` are blocked. No chart libraries — draw with SVG
  or HTML/CSS and a little vanilla JS (hover details, toggles, sorting).
- Width is fluid (the chat column, ~400–1000 px): use `%`, `flex`, `grid`, `viewBox` SVGs. Never
  size with `vh` / `100%` height; the frame grows to the content's height (up to 1600 px, then
  it scrolls). The user can open it fullscreen.
- Links do not navigate. Forms do not submit (handle them in JS).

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
