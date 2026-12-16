# Snitch for QuadFlow

Puts [Snitch](https://snitchplugin.com)'s Agent Skills into your QuadFlow projects: evidence-based
audits (security, UX, accessibility, SEO, ads, app stores, voice agents, AI-ready repos), writing
and strategy, film planning, and cloud-account hardening.

**Snitch is not part of QuadFlow.** The Snitch skills are made by Snitch
(https://snitchplugin.com), licensed **MIT with Commons Clause** (free to use, not to sell — see
[its license](https://github.com/naieum/snitchmarketplace/blob/main/LICENSE)), and published in
Snitch's GitHub repository [naieum/snitchmarketplace](https://github.com/naieum/snitchmarketplace).
This plugin, maintained by QuadFlow under AGPL-3.0, contains none of Snitch's files: when you turn a
skill group on, QuadFlow downloads the skill folders from Snitch's repository at a pinned commit on
your machine. Snitch's author keeps the code, the license and the release schedule. The Snitch name
and shield logo are used with the author's permission.

## What it does

- **Four switches, per project** (or for all projects): Audits, Writing & strategy, Film, Cloud
  hardening. Each puts that group's Snitch skills (and a short note in the agent context file) into
  the project's agent skills directory, e.g. `.claude/skills/`, and removes them again when turned
  off. `snitch-router` (ask which skill fits) comes with any group. Nothing is on by default:
  installing the plugin writes nothing anywhere.
- **What is inside each group**: every skill with a one-line description (Snitch's own from the
  installed `SKILL.md` when it can be read, otherwise a short summary of ours) and, on QuadFlow
  with plugin API 1.10, a switch per skill to leave single skills out of a group (for the project,
  or for all projects when the group is on for all projects). On older QuadFlow the per-skill
  switches are simply not shown.
- **Suggestions**: the first time the tile opens in a project with nothing on, a shallow look at
  the project suggests groups and skills — `vercel.json` → Vercel, `fly.toml` → Fly.io,
  `railway.json`/`.toml` → Railway, `wrangler.toml` → Cloudflare, `.aws/`, `cdk.json`, Serverless
  or a Terraform AWS provider → AWS, Azure configs → Azure, `.do/app.yaml` → DigitalOcean, a web
  framework in `package.json` → security, UX and accessibility audits, an Expo / `ios/` /
  `android/` app → app store check, `.fountain` / `.fdx` → film. Dismissed once per project.
- **Run any skill**: every skill the agents have gets a Run button, with an optional "Focus on…"
  (a path or an area, added to the prompt) and a choice of agent. The toolbar widget stays small:
  the router and the security scan.
- **Running audits**: skills started from Snitch are listed as running or finished; a click brings
  their terminal to the front. The toolbar widget shows a small dot while one runs.
- **Reports**: lists the reports Snitch wrote in the project (`SECURITY_AUDIT_REPORT.md`,
  `UX_REVIEW.md`, `SEO_AUDIT_REPORT.md`, `BLUEPRINT.md`, `snitchfindings/**`, SARIF exports), with
  when each was written and how many commits landed since ("3 days ago · 14 commits since", from
  `git`; just the age outside a git repository) and a **Re-run** button for the skill that wrote it
  (the router when that is unclear). A click opens the report on its own screen in the tile (Back
  or Esc returns to the list where you left it), with Re-run, Show in folder and Send findings to
  Issues for that report. Markdown reports are shown as a document with an "On this page" outline
  when the tile is wide; Snitch's report format is not parsed. **SARIF** exports (a standard
  format) are shown as findings with counts by severity (click to filter), a text filter, grouping
  by severity or by file, the rule's help when the export has it, and `file:line`; a click opens
  the file in the Editor. **HTML** reports (`.html` / `.htm`, badge "HTML") are shown with their
  own styling, filling the screen, in a sandboxed frame (scripts only: no access to QuadFlow, no
  forms, popups or navigation) under a policy that loads nothing from the network; their scripts
  get an in-memory storage, `#` links scroll inside the report, and web links (http, https,
  mailto) open in the browser. An HTML report and a Markdown report of the same name in the same
  folder are one entry, with a **Styled | Text** switch (Styled first; the choice is remembered
  in the tile); Send findings to Issues uses the Markdown file. HTML reports over 4 MB are not
  shown in the tile (Show in folder opens them from there).
- **Send findings to Issues** / **Verify fixes**: our own skills (part of this plugin, not
  Snitch's). `snitch-to-issues` files each finding that has no issue yet with
  `quadflow issues create` (label `snitch`); `snitch-verify-fixes` re-checks the open `snitch`
  issues against the code, moves the fixed ones to QA with the evidence as a comment and leaves a
  note on the rest. Both are available when the Audits group and the Issues context module are on;
  the tile shows how many `snitch` issues are open and done.
- **Updates**: the plugin pins a known Snitch commit. When the tile opens (at most once a day) it asks
  GitHub whether Snitch has a newer commit and offers "Update", with the list of Snitch's commits
  since the pin and the skills they changed. Updating moves the pin (a plugin setting) and
  re-syncs: unchanged Snitch skills are updated, ones you edited are kept. Settings → Snitch shows
  the pin and the changes, checks on demand and can go back to the plugin's pin.
- **Git**: the first time a group is turned on in a git project, Snitch asks whether to add the
  downloaded skill folders (`.claude/skills/snitch*/`) to `.gitignore` or to commit them for
  teammates. The answer is kept per project and can be changed in Settings → Snitch.
- **Cloud skills** look for helper files under the user's skills folder (`~/.claude/skills`), so
  they only work fully when the Cloud group is on for all projects; the tile warns when it is on for
  one project and offers to move it.

`snitch-cloudflare`'s `.mcp.json` (Cloudflare's MCP servers) is never installed; add those servers
yourself if you want them.

## How it works

The manifest declares the skills as an `agentSkillSources` entry (plugin API 1.9): the GitHub
repository, the pinned commit, the folder of each skill, the `exclude` glob for the MCP config and
the context module(s) each skill needs. QuadFlow core downloads
`codeload.github.com/naieum/snitchmarketplace/zip/<commit>` only when a group is turned on, checks
the archive (the pinned commit, no paths outside the folder, no links, size limits), caches it under
the app data folder and writes the skills like any other plugin skills
(`docs/architecture/plugin-system.md` §9.3). Per-skill switches use `ctx.agentContext.setSkill`
(plugin API 1.10), feature-detected: the plugin needs API ^1.9.

Permissions:

| Permission | Why |
|---|---|
| `network:codeload.github.com` | download the Snitch skills at the pinned commit |
| `network:api.github.com` | update check and the changelog of an update |
| `agents:launch` | Run buttons |
| `agents:read` | the agent choice next to the Run buttons |
| `fs:read:project` | list and read reports, the installed skills' descriptions, suggestions |
| `fs:write:project` | add or remove the Snitch lines in `.gitignore` (only when you choose) |
| `shell:exec:git` | commits since a report was written (`git rev-list --count`) |
| `data:issues:read` | open / done counts of `snitch` issues |
| `shell:open-external` | links |

## Develop

```bash
npm run build      # dist/
npm test           # model, SARIF, suggestions, runs + manifest invariants (no Snitch files in this folder)
```
