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
- **Launch buttons** start a skill in an agent next to the tile: Ask the router, Security scan, UX
  review, Accessibility audit, … — only for the groups that are on. The toolbar widget has the
  router and the security scan.
- **Reports**: lists the reports Snitch wrote in the project (`SECURITY_AUDIT_REPORT.md`,
  `UX_REVIEW.md`, `SEO_AUDIT_REPORT.md`, `BLUEPRINT.md`, `snitchfindings/**`, SARIF exports) and
  shows the Markdown ones. It does not parse Snitch's report format.
- **Send findings to Issues**: our own skill `snitch-to-issues` (part of this plugin) files each
  finding of the reports that has no issue yet with `quadflow issues create` (label `snitch`). It is
  available when the Audits group and the Issues context module are both on.
- **Updates**: the plugin pins a known Snitch commit. When the tile opens (at most once a day) it asks
  GitHub whether Snitch has a newer commit and offers "Update"; updating moves the pin (a plugin
  setting) and re-syncs: unchanged Snitch skills are updated, ones you edited are kept. Settings →
  Snitch shows the pin, checks on demand and can go back to the plugin's pin.

`snitch-cloudflare`'s `.mcp.json` (Cloudflare's MCP servers) is never installed; add those servers
yourself if you want them.

## How it works

The manifest declares the skills as an `agentSkillSources` entry (plugin API 1.9): the GitHub
repository, the pinned commit, the folder of each skill, the `exclude` glob for the MCP config and
the context module(s) each skill needs. QuadFlow core downloads
`codeload.github.com/naieum/snitchmarketplace/zip/<commit>` only when a group is turned on, checks
the archive (the pinned commit, no paths outside the folder, no links, size limits), caches it under
the app data folder and writes the skills like any other plugin skills
(`docs/architecture/plugin-system.md` §9.3).

Permissions: `network:codeload.github.com` (download the skills), `network:api.github.com` (update
check), `agents:launch` (launch buttons), `fs:read:project` (list and read reports),
`shell:open-external` (links).

## Develop

```bash
npm run build      # dist/
npm test           # model + manifest invariants (no Snitch files in this folder)
```
