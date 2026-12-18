# Host API guide

Everything a plugin does goes through `ctx`, the `PluginContext` QuadFlow passes to `activate()`,
to command handlers and to every tile (`props.ctx`, or `usePluginContext()` anywhere below a tile).
The types live in `@quadflow/plugin-api`; the complete generated reference is built with
`npm run docs:api` (TypeDoc, output in `docs/plugins/api/`). The normative spec is
[plugin-system.md §6](../architecture/plugin-system.md#6-host-api--quadflowplugin-api).

## The module

```tsx
import { definePlugin, type TileProps } from '@quadflow/plugin-api'

export default definePlugin({
  async activate(ctx) {            // once per load: on first tile/command, or at startup (activation: onStartup)
    ctx.log.info('ready')
  },
  deactivate() {},                 // before a reload / disable
  tiles: { main: MainTile },       // key = contributes.tiles[].id
  commands: { refresh: (ctx, args) => {} },          // key = contributes.commands[].id
  settingsPages: { advanced: AdvancedPage },          // contributes.settingsPages[] with custom: true
  miniWidgets: { main: MiniWidget },                  // toolbar items with miniWidget: true
  paletteProviders: { search: { search: async (q, ctx) => [] } },
  // contributes.titleGenerators[] (API 1.3): terminal titles; asked before the agent's
  // sessionTitle hook and the chat API. Resolve null to pass.
  titleGenerators: { local: { generate: async ({ text, minWords, maxWords }, ctx) => null } },
  agentProvider: { usage: async (ctx) => null },     // see agent-providers.md
})
```

A tile receives `TileProps`: `ctx`, `instance { id, title, state }`, `config { id, name, settings }`
(the tool config's settings, edited through `configSchema`), `mode` (`pane` | `flyout`), `visible`,
and `setTitle`, `setState` (persisted with the tile instance — use it for anything that must
survive reloads and restarts), `setAttention` (tile glow) and `close`.

## Errors and feature detection

Every rejected call rejects with `HostError` (`code`: `permission_denied`, `not_found`,
`invalid_input`, `unsupported`, …; `err.permission` names the missing permission). Not every host
implements everything — sandboxed plugins have no `native.*` and no `terminals.attach` — so check
first: `ctx.api.has('agents.launch')`.

```ts
try {
  await ctx.clipboard.readText()
} catch (e) {
  if (e instanceof HostError && e.code === 'permission_denied') ctx.log.warn('needs', e.permission)
}
```

## By area

Permissions: see [permissions.md](permissions.md). "—" means no permission needed.

| Area | Methods | Permission |
|---|---|---|
| `ctx.plugin`, `ctx.api`, `ctx.log` | id/version/isolation, `api.has()`, `log.debug/info/warn/error` | — |
| `ctx.project` | `current()`, `list()`, `onDidChange(cb)` | — |
| `ctx.workspace` | `current()`, `onDidChange(cb)` | — |
| `ctx.data.<domain>` | ideas, issues, plans, discovery, scripts, ship, chat, missions — the same operations as the `quadflow` CLI (`list`, `get`, `create`, `update`, …); every method takes an optional trailing `{ projectRoot }` | `data:<domain>:read` / `:write` |
| `ctx.terminals` | `spawn` (`shell` name or absolute `shellPath`, `environmentId`, `initCommands`, `placement`), `list` (each with its `agent` binding since 1.5), `write`, `resize`, `kill`, `onData`, `onExit`, `readBuffer`, `attach` (trusted) | `terminal:spawn` (own) / `terminal:io` (any) |
| `ctx.agents` | `providers`, `detect`, `models`, `launch` (a terminal it creates is the caller's own, like a spawned one), `onSessionLinked`, `sessionFile` (1.5: the transcript file of a session), `launchedWith` (1.13: the running agents started with your `contributes.agentLaunch` settings) | `agents:read` / `agents:launch` / `agents:settings` |
| `ctx.agentContext` | 1.9: `state()`, `setModule(id, on, { allProjects })`, `syncSkills()` — the plugin's **own** context modules (switches), skills and outside skill sources ([manifest-reference](manifest-reference.md#agentskillsource)); 1.10: `setSkill(id, on, { allProjects })` — one of its skills off (or on again) within modules that are on | — (own modules and skills only) |
| `ctx.events` | `on(topic)` host topics (`project.changed`, `theme.changed`, `terminal.created`, …), `emit(topic)` / `onPlugin(id, topic)` plugin bus | — |
| `ctx.storage` | `get/set/delete/keys`, scope `global` or `project` (1 MiB per value, 50 MiB per plugin) | — |
| `ctx.settings` | `get` (sync), `getAll`, `set`, `onDidChange` — values of `contributes.settings`, validated against its schema | — |
| `ctx.secrets` | `get/set/delete` in the OS keychain, namespaced to the plugin | `secrets` |
| `ctx.notifications` | `toast` (1.14: rich toasts, see below), `dismissToast` (1.14), `system` (OS notification), `attention(instanceId, on)`; 1.11: `projectAttention(id, item \| null, { projectRoot })` / `projectAttentionList()` — a per-project "waiting for you" item: sidebar badge, and a toast with **Go there** when that project is not open (also from a CLI-mode sidecar) | `notifications` for `system` |
| `ctx.fs` | `readText/readBytes/writeText/writeBytes/list/stat/remove/mkdir/watch`, `readRange`/`tail` (1.5: incremental reads of append-only files) in a scope: `project`, `pluginData`, `projectPluginData`, `projectPluginLocal`, `home`, `absolute`; 1.11: a trailing `{ projectRoot }` picks the project of the project scopes (default the active one) | `fs:read|write:project|home|any`; plugin scopes need none |
| `ctx.shell` | `exec`, `spawn` (program by name, argv, no shell), `openExternal`, `revealInFileManager` | `shell:exec:<program>`, `shell:open-external` |
| `ctx.http` | `fetch(url, init)` (runs in Rust; redirects returned, not followed) | `network:<host>` / `network:*` |
| `ctx.clipboard` | `readText`, `writeText`, `writeImage` | `clipboard:read` / `clipboard:write` |
| `ctx.sidecar` | `request`, `notify`, `onNotification`, `status`, `onStatus`, `restart`, `logs` — the plugin's own sidecar ([sidecars.md](sidecars.md)) | — |
| `ctx.commands` | `register(id, handler)`, `execute('<plugin>/<cmd>' \| 'core/<cmd>', args)` | — |
| `ctx.ui` | `openTile` (with initial `state`), `closeTile`, `focusTile`, `onTileClosed` (1.2), `showTerminalView` (1.5), `onFileDrop` (1.5: files dragged from the OS onto your tiles), `decorate` (1.13: a badge in any tile's header), `confirm`, `prompt`, `pickFile`, `theme`, `onThemeChange` | — |
| `ctx.overlay` | `isAnyOpen`, `onChange`, `register` (overlays not built with `@quadflow/ui`) | — |
| `ctx.native` (trusted only) | `mainWindowHandle`, `tileGeometry`, `onTileGeometry`, `createChildWebview` (`anchor` selector, 1.2), `captureRegion` | `native:windows|webview|screen-capture` |

## Examples

Read issues of the current project and open a tile:

```ts
const { items } = await ctx.data.issues.list({ statuses: ['todo', 'in_progress'] }) // needs data:issues:read
const id = await ctx.ui.openTile('details', { state: { issue: items[0]?.id }, placement: 'split-active' })
```

React to settings and theme:

```tsx
useEffect(() => ctx.settings.onDidChange((key, value) => key === 'greeting' && setGreeting(String(value))), [ctx])
const theme = ctx.ui.theme() // { mode, colors, terminal, scalars }
```

Store per-project state:

```ts
await ctx.storage.set('lastRun', Date.now(), 'project')
```

Run a program (needs `"shell:exec:git"` in `permissions`):

```ts
const { code, stdout } = await ctx.shell.exec({ program: 'git', args: ['status', '--porcelain'] })
```

## Terminal views and agent sessions (API 1.5)

A plugin can add a view to terminal tiles (`contributes.terminalViews`): the tile's toolbar then
offers *Terminal*, the view, and *Side by side*. A view renders one of the plugin's tiles; the
terminal it belongs to is in `instance.state.terminal` (`terminalViewContext(instance)`), the rest of
`instance.state` is the view's own, saved with the terminal.

```jsonc
"contributes": {
  "tiles": [{ "id": "chat", "title": "Chat", "modes": ["pane"] }],
  "terminalViews": [{ "id": "chat", "title": "Chat", "tile": "chat", "icon": "assets/chat.svg" }]
}
```

To follow the agent session running in the terminal, look up its transcript and read it
incrementally — only the new lines on every change:

```ts
const term = terminalViewContext(props.instance)            // { id, cwd, title, agent, resumePending? } | null
const file = await ctx.agents.sessionFile({ providerId: term.agent.providerId, sessionId: term.agent.sessionId, cwd: term.cwd })
let r = await ctx.fs.tail(file.homePath, 'home', { maxBytes: 512 * 1024, lines: true }) // recent history first
const off = ctx.fs.watch(file.homePath, 'home', async () => {
  const next = await ctx.fs.readRange(file.homePath, 'home', { offset: r.nextOffset, lines: true })
  if (next.truncated) { /* rewritten: start over */ } else { r = next /* parse next.text */ }
})
```

`readRange` with `lines: true` returns only complete lines (a line the agent is still writing waits
for the next read) and a single long line whole; `tail` starts at a line start. Both need the same
permission as `readText` for the scope. `ctx.ui.showTerminalView({ terminalId, viewId, layout })`
opens a view from code (e.g. a command).

After an app restart a restored agent terminal does not run its agent until it is resumed. Meanwhile
the host covers the tile, your view included, with its Resume card. A view that would rather offer
that itself (e.g. a Resume button where its composer goes) sets `"handlesResume": true` on its
`terminalViews` entry (API 1.7): `term.resumePending` is then `true` while the agent waits, and the
view resumes it in the same terminal, keeping the binding's settings:

```ts
await ctx.agents.launch({
  providerId: term.agent.providerId, terminalId: term.id, placement: 'terminal', cwd: term.cwd,
  resumeSessionId: term.agent.sessionId, model: term.agent.model, effort: term.agent.effort,
  approvalMode: term.agent.approvalMode,
})
```

## A project waits for the user (API 1.11)

When something in a project needs the user — say a CLI command of yours waits for their answer —
set an attention item for that project. The shell shows a badge on the project in the sidebar
while it is live and, if the user is in another project, a toast with **Go there** (switch to the
project, then run `action.command` with `action.args`). `{project}` in the title becomes the
project's name. The item ends when you clear it, when it expires (`expiresInMs`, default 15 min,
at most 24 h) or when the process `pid` exits — so a killed command leaves no badge behind. No
permission; a plugin sees and changes only its own items.

```ts
// From a CLI-mode sidecar (the CLI's project is the default):
await host.call('notifications.projectAttention', {
  id: 'job-42',
  item: { title: 'Build in {project} needs your OK', action: { command: 'my-plugin/show-job', args: { id: 42 } }, expiresInMs: 300_000, pid: process.pid },
})
// …and when done:
await host.call('notifications.projectAttention', { id: 'job-42', item: null })
// From the UI: ctx.notifications.projectAttention(id, item | null, { projectRoot }), projectAttentionList()
```

The fs methods take a trailing `{ projectRoot }` (1.11) for the project scopes, so a tile that
belongs to one project can still read and write its own `projectPluginLocal` folder there while the
user switched to another (`watch(path, scope, { projectRoot }, cb)`). Earlier hosts ignore it and
use the active project.

## Files dropped from the OS (API 1.5)

Files and folders dragged from Explorer, Finder or the desktop onto one of your tiles (or terminal
views) arrive through `ctx.ui.onFileDrop`. Only the plugin whose tile is under the cursor gets the
events, and its tiles are highlighted as drop targets only while it listens. On `drop` the paths
are readable with the `'absolute'` fs scope for the session, like paths from `ui.pickFile` — no
`fs:read:any` needed. Sandboxed plugins get the same events.

```tsx
import { useFileDrop, type TileProps } from '@quadflow/plugin-api'

function Composer({ ctx, instance }: TileProps) {
  const drop = useFileDrop(instance.id, async (paths) => {
    for (const p of paths) {
      const st = await ctx.fs.stat(p, 'absolute')   // files and folders
      if (st.kind === 'file') attach(p, await ctx.fs.readBytes(p, 'absolute'))
    }
  })
  return <div className={drop.over ? 'ring-2 ring-vibe-primary' : ''}>…</div>
}
```

Without the hook: `ctx.ui.onFileDrop((e) => …)` with `e.kind` `enter` / `over` / `leave` / `drop`,
`e.paths`, `e.instanceId` (compare with your tile's `instance.id`), `e.terminalId` for a terminal
view, and `e.x` / `e.y` (CSS px). Drops on a plain terminal type the paths into it instead.

## Rich toasts (API 1.14)

`ctx.notifications.toast` takes more than a title and a line. Every field below is optional and
older hosts ignore them (feature-detect with `ctx.api.has('notifications.dismissToast')`):

| Field | |
| --- | --- |
| `id` | Same id = the same toast: showing it again updates it in place and restarts its timer (progress, now playing). `dismissToast(id)` closes it. Ids are per plugin. |
| `label` | A small all-caps line above the title ("NOW PLAYING"). |
| `subtitle` | A second line under the title (the `body` follows). |
| `image`, `imageShape` | An image instead of the icon: a `data:image/…` URL, a file in the plugin (`assets/logo.png`), or an `https:` URL on a host the plugin has `network:` permission for (trusted plugins: any `https:` or `blob:` URL). `square` (default) or `round`. |
| `icon` | A `@quadflow/ui` icon instead of the kind's (`music`, `bell`, `play`, `pause`, `skip-next`, …). |
| `accent`, `accent2` | CSS colors (plain colors only) for the stripe, label, buttons and bars; the media variant blends from one to the other. |
| `actions` | Up to 4 buttons, each running one of the plugin's commands with `args`: `{ label, command, args?, icon?, iconOnly?, primary?, keepOpen? }`. |
| `click` | `{ command, args? }` run when the card itself is clicked. |
| `duration` | ms; `0` keeps it until dismissed. Default 4000 (6000 with buttons). Hovering pauses the timer. |
| `progress` | `0…1` draws a progress bar; show the same `id` again to move it. |
| `countdown` | A bar that shrinks over the duration. |
| `dismissible` | `false` hides the close button. |
| `variant` | `media`: a large image on a background in the accent colors, round icon buttons (music, video, photos). |

```ts
ctx.notifications.toast({
  id: 'now-playing',
  variant: 'media',
  label: 'Now playing',
  title: 'Two Nodes Deep',
  subtitle: 'Quad H · 3:36',
  image: coverDataUrl,
  accent: '#f97316',
  accent2: '#3b82f6',
  actions: [{ label: 'Next', command: 'music/next', icon: 'skip-next', primary: true }],
  click: { command: 'music/open-player' },
  duration: 6000,
  countdown: true,
})
```

## Badges on tiles and agent settings (API 1.13)

`ctx.ui.decorate(tileId, decoration, key?)` puts a small badge in the header of any tile: a
terminal or agent (its terminal id), one of your tiles or another plugin's (its instance id).
A badge is a `dot` (`success`, `warning`, `error`, `info`, `muted`, `primary`) and/or a short
`label` (32 characters), a `tooltip`, and optionally one of your own `command`s, run on click with
`{ tileId }`. `null` removes it. It is data only: the shell draws it after the title, at most two
per plugin and tile, and the user can hide one plugin's badges (Settings → Plugins shows them
again). Badges go away when your plugin unloads.

```ts
const agents = await ctx.agents.launchedWith() // needs agents:settings
for (const a of agents) {
  ctx.ui.decorate(a.terminalId, { dot: 'success', label: a.agentName, tooltip: 'Uses my hooks', command: 'open' }, 'agent')
}
```

`contributes.agentLaunch` gives the agents QuadFlow starts settings of yours — Claude Code hooks,
variables — while one of your context modules is on for their project. Nothing is written into
the project; programs your hooks run are copied to a stable folder first, so an agent started
before an update still finds them. A hook must never fail visibly: exit 0, print nothing but a
valid answer, and bound every wait. See plugin-system.md §9.5.

## UI building blocks

`@quadflow/ui` (shared with the host, so it is free to import) has buttons, inputs, selects,
tabs, cards, badges, menus, modals, toasts, markdown, drag-and-drop lists and `FormFromSchema`,
all themed with QuadFlow's tokens. Your own CSS goes into `src/*.css` → `dist/index.css`
(`ui.style`); prefix class names, and use the tokens: `color: rgb(var(--qf-text))`,
`background: rgb(var(--qf-surface))`, `border-color: rgb(var(--qf-border))`. To write Tailwind
classes instead, build with `defineQuadflowPlugin({ root, tailwind: { scope: '.qf-my-plugin' } })`
(the `@quadflow/ui` preset, every rule scoped under that class, no preflight), put
`@tailwind components; @tailwind utilities;` in your CSS and wrap each tile (and portal content
such as modal bodies) in `<div className="qf-my-plugin">` — `plugins/ideas` does this. Menus and modals
you build yourself must call `ctx.overlay.register(id, open)` so native views can hide under them.

## Shared modules

These imports resolve to the host's own instances at runtime and must not be bundled
(`@quadflow/plugin-build` keeps them external and checks every imported name exists):
`react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `zustand`,
`@quadflow/plugin-api`, `@quadflow/ui`. Everything else you import is bundled into your module.
