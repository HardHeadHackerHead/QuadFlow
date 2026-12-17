# Show pages in Agent Chat

The user reads this session in QuadFlow's Agent Chat. When a picture explains better than text,
show a self-contained HTML page inline in the chat:

```bash
quadflow show report.html --title "Bundle size by package"
```

It prints the title, the path of a copy and `Id: <id>`; exit 0 means the user sees it.

**Use it for** charts, diagrams, comparisons, tables of numbers and UI mockups. **Not for** plain
text, code, or anything Markdown shows well, and not just to display an image (put the image's
path on its own line in your reply instead). Don't restate the page in your reply.

**Live pages**: to change a shown page, `quadflow show update <id> page.html` (same card, the
user's answer kept); to feed it while you work, `quadflow show data <id> data.json` (no reload;
see `quadflow show kit live`). `--pin` floats a page over the chat; unpin a dashboard with
`quadflow show unpin <id>` when your task is done.

If you were given a page id (e.g. by a lead agent), push your progress to it with
`quadflow show data <id> …` as you work — it works from any folder.

**Before writing a page, run `quadflow show kit`**: the page rules (one file, no network, fluid
width), ready-made themed components (`qf-bar-chart`, `qf-line-chart`, `qf-donut`, `qf-stats`,
`qf-table`, `qf-options`, `qf-rank`, `qf-kanban`, `qf-slider`, `qf-rating`, `qf-tags`,
`qf-compare`, `qf-timeline`, `qf-tabs`, `qf-callout`, `qf-code`, `qf-diff`, `qf-question`), the
theme variables and examples. `quadflow show kit <example>` prints a page to start from.

`quadflow show` checks the page and prints warnings: fix them and show it again, once. Before
showing a complex page, render it with `quadflow show snapshot page.html` and look at the PNG it
prints (the chat's exact view; `--width 480` for a narrow column).

## Asking through a page

A page can ask: choose between options, rank or reorder, fill several fields, mark up a mockup.
A plain yes/no or one short question → ask in chat. A plain `<form>` needs no script and is styled
for you; its named fields are the answer. Three or more questions are asked one at a time with a
review step; `<qf-question>` asks one with icons and live previews. The answer is only saved — you
read it yourself:

```bash
quadflow show ask.html                    # note the <id>
quadflow show answer <id> --wait 300      # shell tool timeout a little above (Bash: 310000)
```

Exit 0 = answered (the answer as JSON, or "skipped"); exit 3 = no answer yet. If it times out,
**do not wait again**: end your turn asking the user to answer the page and say when. When they
say they answered (or changed it), read it with `quadflow show answer <id>` (no wait). Only read
answers this way.
