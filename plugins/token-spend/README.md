# Token Spend

See how many tokens your coding agents used each month and what that would cost at list prices.

*Bundled with QuadFlow. Needs the [reckon](https://github.com/bobisme/reckon) CLI; the Output view also needs [git-reckon](https://github.com/bobisme/git-reckon).*

Token Spend is a GUI for **reckon**, a small Rust CLI by bobisme that reads the
session logs Claude Code, Codex CLI, Gemini CLI, Antigravity, Pi and OpenCode write to disk (plus
your OpenRouter activity, when a key is configured) and prices every model at its LiteLLM list
price. Where [Usage Monitor](../usage-monitor/README.md) shows how much of your subscription's
rate-limit windows you have used, Token Spend shows the tokens behind it and what they would cost
if you paid per token.

## Features

- Stat tiles for the selected month (or all months): cost at list prices, total tokens
  (input / output), cache read / write and reasoning tokens.
- A cost-per-month bar chart of the last 12 months; click a bar to select that month.
- A breakdown by **source** (agent), **model** or **project**, most expensive first, with each
  row's share of the total. Hover a row for its exact token counts.
- Filters for month and source, saved with the tile.
- OpenRouter balance, when reckon reports one; reckon's own warnings (for example models it has
  no price for) in a collapsible section.
- An **Output** view (switch at the top of the tile) that sets the cost against the work it bought:
  commits and changed lines per month and project, counted by git-reckon across every QuadFlow
  project, with **cost per 1,000 changed lines** and **cost per commit**. It covers every month
  back to your oldest agent spend (at least 6, at most 36), with a month-by-month chart, a trend
  column per project and, on click, a project's own months. In the current month it shows the pace
  toward the month's end. **Mine / Everyone** switches whose commits count. Agent spend is matched
  to the git repository it happened in (agent worktrees inside a repository count for it); spend
  in folders that are not one of your git projects is shown separately. Projects that are not git
  repositories are listed as skipped.
- A toolbar **mini widget** with this month's cost, tokens or both; its tooltip lists the cost per
  source.
- A background refresh (every 12 hours by default) that also runs while no tile is open. Opening
  the flyout and the refresh button always read fresh numbers.

All data stays on your machine: reckon only reads local logs, and its only network calls are a
weekly download of the public LiteLLM price list (turn on **Offline pricing** to skip it) and,
if you configured a key, the OpenRouter API.

## Install reckon

Install it from crates.io with Rust's cargo (version 0.1.1 or later builds on Windows and names
projects by their real folder):

```bash
cargo install reckon-cli
```

It must be on your `PATH` (cargo puts it in `~/.cargo/bin`). The tile shows this command, with a
copy button, while reckon is missing. The first run indexes your logs and can take a minute or
two; later runs take about a second.

## Install git-reckon (Output view)

```bash
cargo install --git https://github.com/bobisme/git-reckon
```

The Output view shows this command while git-reckon is missing. History is saved in the plugin's
storage, one entry per project per month: a closed month is read once and never again, the current
month is read on each refresh (about a second for 70 projects), and a project added later is read
only for the months it lacks. The first read walks back through your history, newest month first,
saving as it goes. **Saved history → Read all history again** starts over. On Windows, project
paths read correctly once [bobisme/git-reckon#1](https://github.com/bobisme/git-reckon/pull/1) is
merged; the plugin itself works either way.

## Usage

Token Spend is pinned to the toolbar as its mini widget; click it to open the flyout, or open it
in a pane from the Tools menu (one instance at a time). It runs
`reckon --json --by source,model,project` once and does every filter and grouping in the tile, so
switching views is instant. Press refresh to read again.

## Settings

| Setting | Default | |
| --- | --- | --- |
| Background refresh (minutes) | 720 (12 h) | Re-run reckon at this interval; 0 = only on open / refresh. |
| Offline pricing | off | Pass `--offline`: use cached / bundled prices, never download the price list. |
| Month time zone | `local` | `local`, `utc` or an IANA name; passed as `--tz`. |
| Mini widget shows | Cost | Cost, tokens, or both. |
| Output: count every author | off | Off: only your commits (each repository's git `user.email`, which includes agents committing as you). |
| Output: file types to leave out | none | Extensions whose changed lines are not counted, such as `lock`, `svg` or `min.js`. |

## Permissions

- `shell:exec:reckon` — run the reckon CLI.
- `shell:exec:git-reckon` — run the git-reckon CLI (Output view).
- `shell:open-external` — open reckon's GitHub page.
- `clipboard:write` — copy the install command.

## Notes

- Costs are *unsubsidized* list prices, not what your subscription charges.
- Project names come from reckon, which decodes them from the agents' log folder names; for
  Claude Code a dash in a folder name may show as a path separator. Hover a row for the full key.
