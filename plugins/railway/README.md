# Railway

Your [Railway](https://railway.com) projects in a QuadFlow tile. Optional plugin: install it from
Settings → Plugins.

## Features

- **Projects overview**: every project in every workspace, with each service's live status
  (online, building, failed, crashed, sleeping). Search covers project and service names.
- **Project view**: services per environment (status, last deploy, source, domain, cron,
  sleep), volumes with usage, environment switcher, link to the Railway dashboard.
- **Service view**
  - **Deployments**: deploy the latest commit, restart, redeploy, roll back, cancel, remove.
    Refreshes itself while a build runs.
  - **Logs**: deploy, build and HTTP logs per deployment, followed live (polled every 3 s),
    with Railway's filter syntax (`@level:error`, `@httpStatus:500`) and copy.
  - **Variables**: masked until clicked; add, edit, delete, paste a `.env`; references like
    `${{ Postgres.DATABASE_URL }}` stay references. "Redeploy on change" can be turned off.
  - **Domains**: Railway domains (generate, remove) and custom domains with the DNS records to
    create and their status.
  - **Metrics**: CPU, memory and network over 1 h – 7 d, plus HTTP error rate and p95 latency
    of the latest deployment.
  - **Settings**: builder, commands, healthcheck, region, replicas, restart policy (read only).
- **Link a QuadFlow project to its Railway project**: suggested from the folder name, or chosen
  in the project view. The link is stored per QuadFlow project.
- **Watching**: the linked project (or all projects, or none) is checked every 60 s. A failed or
  crashed deploy shows a toast, a badge on the project in the sidebar, a red dot on the
  toolbar widget and a badge on the Railway tile.
- **Costs**: billed so far this period (per workspace) and an estimate per project from Railway's
  usage estimate × list prices; sort the list by cost.
- **Old failures**: a failure older than 7 days (setting) or dismissed stops counting as failing until
  the service deploys again.
- **Deploy finished**: deploys started from QuadFlow (tile or palette) are followed until they are
  live or fail, then you get a notice.
- **Cron and databases**: cron schedule, next run, last result and **Run now**; copy a database's
  internal or public connection URL; volume usage.
- **Fix with agent**: on a failed deployment, starts your default coding agent in the current
  project with the build (or crash) logs and asks it to fix the cause. It does not push or
  redeploy.
- **Command palette**: "Railway: <project>", "<service> logs", "Deploy <service>", and the
  commands Open, Open This Project's Services, Show Failing Deploy, Fix Failing Deploy with an
  Agent, Open Dashboard in Browser, Refresh.

## Setup

Create a token at <https://railway.com/account/tokens> (leave the workspace empty for an account
token that sees all your workspaces; a workspace token sees one) and paste it into the tile. It is
kept in the OS keychain and only sent to `backboard.railway.com`.

## API usage

Railway allows a fixed number of API requests per hour (see the Account page in the tile for what
is left). What the plugin asks for:

| When | Requests |
| --- | --- |
| Background, nothing linked | none (the project list once at start) |
| Background, a project linked | 1 per check (default every 60 s) |
| Background, watching all projects | 1 per project, at most every 5 minutes |
| Opening the project list | 1 per project, only if older than 5 minutes; costs at most every 30 minutes |
| Project / service screens | 1–2 when opened; every 5–8 s only while something is deploying |
| Following logs | 1 every 5 s while visible, stops after 10 minutes |
| A deploy you started | 1 every 10 s until it finishes |

Every interval stretches ×3 when less than 20 % of the hourly budget is left and ×10 under 5 %;
after a rate-limit answer nothing is sent until Railway's reset time.

## Settings

| Setting | Default | |
| --- | --- | --- |
| Watch deploys | `linked` | `linked`, `all` or `off` |
| Check every (seconds) | 60 | 15 – 3600 |
| Tell me when a deploy fails | on | toast on a new failed / crashed deployment |
| Forget failures after (days) | 7 | 0 = never |

## Permissions

| Permission | Why |
| --- | --- |
| `network:backboard.railway.com` | Railway's GraphQL API |
| `secrets` | the token, in the OS keychain |
| `shell:open-external` | open the Railway dashboard, token page and domains |
| `clipboard:write` | copy logs, variable values and DNS records |
| `agents:launch` | "Fix with agent" |

## Development

```bash
npm run build          # UI module → dist/
npm test               # model tests
npm run check:schema   # validates every query in src/queries.ts against Railway's live schema (no token needed)
```

Creating and deleting projects, services and databases is left to agents (the Railway MCP server
and the `use-railway` skill do it well).
