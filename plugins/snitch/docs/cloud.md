# Snitch: Cloud hardening

[Snitch](https://snitchplugin.com) skills that audit and harden a cloud account: `/snitch-aws`,
`/snitch-azure`, `/snitch-cloudflare`, `/snitch-digitalocean`, `/snitch-flyio`,
`/snitch-railway`, `/snitch-vercel` (and `/snitch-router` to pick one). They are by Snitch (MIT
with Commons Clause), downloaded from its GitHub repository; they are not part of QuadFlow.

- They use the provider's CLI and the user's own credentials. Read-only checks first; run a
  mutating step (`fix`, `panic`, …) only after the user has seen the findings and agreed to that
  exact change.
- Report before fixing, and never print secrets or tokens into reports or the terminal.
- QuadFlow leaves out `snitch-cloudflare`'s `.mcp.json`: no MCP servers are added. If the user wants
  Cloudflare's MCP servers, they add them themselves.
