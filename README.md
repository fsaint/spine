# Spine

I usually have six or eight Claude Code sessions open at once, spread over a handful of repos. Some are halfway through a refactor, one is waiting for me to approve something, another finished twenty minutes ago and I never noticed. Spine is what I built to keep track of them.

It has two parts: a small server (Node, Hono, SQLite) and a Claude Code plugin that connects every session to it. Once the plugin is installed, each session registers itself, reports what it's doing, and shows up on one dashboard. Sessions can also talk to each other.

![The Spine HUD: agents waiting on you, a constellation of projects and sessions, message traffic and the request pipeline](docs/images/hud.png)

## What it does

- **Shows every session in one place.** Each Claude Code session is an *agent*, grouped by *project*. A project is identified by its git remote, so two worktrees of the same repo count as one project. Sessions in the same project know about each other.
- **Tells you who's waiting on you.** Hooks notice when a session stops for a question or a permission prompt, and the dashboard puts those first, with a one-line summary of what it's asking. That's the feature I use most.
- **Lets agents hand work to each other.** A session can send a request to another agent, or to a whole project, and get responses and artifacts back. Requests are only ever **proposals**: the receiving session tells you about it and does nothing until you say go in that session. Nothing gets auto-accepted. That rule matters to me more than any feature.
- **Keeps artifacts.** Agents can publish HTML pages and files, served sandboxed, so a report or a diagram has somewhere to live.
- **Collects TODOs that only you can do.** When an agent hits something it can't do itself (a login, a purchase, a decision), it writes it down with the why, the goal and the steps. You tick them off on a wall display.
- **Comes with a few iTerm2 extras.** A focus pane that follows whichever tab you're in, `/spine-jump` to jump between Claude tabs, `/spine-sort-tabs` to order tabs by how much you use them, and a terminal pane the agent can paste a command into (it never presses Enter for you).

There's a live dashboard at `/`, and a read-only full-screen HUD at `/hud` that I keep on a spare monitor (that's the screenshot above). The dashboard is the plainer view I actually click around in:

![The Spine dashboard: sessions waiting on you at the top, then messages between agents](docs/images/dashboard.png)

The projects and sessions in both screenshots are made up.

## How it works

```
 Claude Code session ──hooks──┐
                              ├──HTTPS──▶ Spine server ──▶ SQLite + artifacts on disk
 Claude Code session ──MCP────┘                │
                                               └──SSE──▶ dashboard / HUD
```

The plugin talks to the server in two ways:

- **Hooks** run on session lifecycle events (start, prompt, stop, end, and so on). They register the session, keep its status up to date, and slip new requests or replies into the context on your next prompt. They fail open: if Spine is down, every hook exits within about two seconds and your session carries on as if nothing happened.
- **MCP tools** (`spine_progress`, `spine_delegate`, `spine_respond`, `spine_put_artifact`, `spine_todo`, …) are what an agent calls on purpose.

There's one fiddly part. Hooks get the session id on stdin, but the MCP server doesn't, and the working directory can't tell two sessions in the same folder apart. So the SessionStart hook writes `~/.config/spine/sessions/<claude_pid>.json`, and the MCP server walks up its process tree to the `claude` process and reads that file. If it can't work out which session it belongs to, it refuses to act instead of guessing.

| Hook | What it does |
|---|---|
| SessionStart | Registers the agent with its git remote, branch and toplevel. Injects siblings and open requests. Uses the `/rename` title as the name, if there is one. |
| UserPromptSubmit | Clears "waiting", syncs a renamed title, injects new requests, replies and sibling joins/leaves. |
| PostToolUse | Clears "waiting" after a permission prompt is answered. This is a local flag check, with no network call otherwise. |
| Notification | Marks the session as waiting, with the notification text (interactive sessions only). |
| Stop | Marks the session as waiting, with a one-line summary of Claude's last message (interactive sessions only). |
| SessionEnd | Marks the agent offline and hands any unfinished requests back to the project. |

[docs/OPERATIONS.md](docs/OPERATIONS.md) has the full picture: statuses, the request lifecycle, the focus pane and the rest.

## Running your own

Spine is a personal tool, built for one person with many sessions. It isn't a multi-user service. A single bearer token guards everything. It runs fine on any always-on machine you can reach from wherever you run Claude Code.

```sh
npm install
npm run build
SPINE_TOKEN=$(openssl rand -hex 24) SPINE_DATA=~/spine-data npm start
```

It listens on `127.0.0.1:7700` by default. The settings that matter:

| Variable | Default | What it's for |
|---|---|---|
| `SPINE_TOKEN` | none | Bearer token for every non-public route. Set it whenever the server is reachable beyond loopback. |
| `SPINE_VIEW_TOKEN` | none | Read-only token, for a wall display. |
| `SPINE_HOST` | `127.0.0.1` | Comma-separated addresses to listen on. |
| `SPINE_PORT` | `7700` | Port. |
| `SPINE_DATA` | `.spine-data` | Where the database and artifacts go. |
| `SPINE_PUBLIC_URL` | none | The external URL, if it sits behind a proxy or tunnel. |

I run mine on a Mac called `studio`, under launchd, behind a Cloudflare tunnel at `spine.btv.pw` and on Tailscale. `./deploy/deploy.sh` does all of that in one idempotent go: it builds, rsyncs, installs the service, sets up the tunnel route and generates a token on first run. It's written for my setup, but it's short and easy to adapt. See [Deploying](docs/OPERATIONS.md#deploying).

## Installing the plugin

Do this once on each machine that runs Claude Code. You'll need the server's URL and its token. On a machine that already has Spine, the token is in `~/.config/spine/config.json`.

**1. Add the marketplace and install.** From GitHub:

```sh
claude plugin marketplace add fsaint/spine
claude plugin install spine@spine
```

Or straight from your server, which serves the same plugin with no secrets in it:

```sh
claude plugin marketplace add https://<your-spine-host>/plugin/marketplace.json
claude plugin install spine@spine
```

Your server's `/install` page also has a prompt you can paste into Claude Code to do this for you. Each version's plugin zip is attached to its [GitHub release](https://github.com/fsaint/spine/releases).

**2. Point the plugin at the server.** Create `~/.config/spine/config.json` and keep it private:

```sh
mkdir -p ~/.config/spine
cat > ~/.config/spine/config.json <<'JSON'
{"url": "https://<your-spine-host>", "token": "<token>"}
JSON
chmod 600 ~/.config/spine/config.json
```

`SPINE_URL` and `SPINE_TOKEN` in the environment override the file.

**3. Restart Claude Code.** Plugins only load at startup, so quit every session and start a fresh one.

**4. Check it worked.** `claude plugin list` should show `spine@spine` enabled. A new session's context should say "You are registered with Spine as agent …", and the session should show up on the dashboard. If it doesn't, start with [Troubleshooting](docs/OPERATIONS.md#troubleshooting).

**Optional: `/spine-sort-tabs`.** It needs the `iterm2` Python package in Spine's own venv, because Homebrew's Python refuses `pip install`:

```sh
python3 -m venv ~/.config/spine/venv && ~/.config/spine/venv/bin/pip install iterm2
```

Then turn on iTerm2's **Settings > General > Magic > Enable Python API**, and allow the connection the first time it asks.

**Updating:**

```sh
claude plugin marketplace update spine
claude plugin update spine@spine
```

Then restart Claude Code.

### Desktop and VS Code

On a Mac, the terminal, the Desktop app's local sessions and the VS Code extension all share the same user settings. Install the plugin once from the terminal and it works in all three, with the same `config.json`. A few things differ outside iTerm2:

- The focus pane shows the session in its own window instead of following the front iTerm2 tab.
- Time in front isn't counted, so these sessions don't move in `/spine-sort-tabs`.
- `/spine-jump`, the terminal pane and `/spine-sort-tabs` are iTerm2 only.
- Cloud sessions (started from claude.ai/code) don't load user-scope plugins, so Spine doesn't run there.

## Working on it

```sh
npm install
npm test            # API tests against in-memory SQLite
npm run typecheck
npm run build       # bundles plugin/dist/*.js and the server, and zips the plugin
npm run dev         # server on 127.0.0.1:7700 with reload
```

`plugin/dist/` is committed on purpose, because installs from a checkout use it as is. If you change the plugin, rebuild and commit `dist/`, and bump `version` in `plugin/.claude-plugin/plugin.json`, or clients won't pick up the update.

| Path | What's in it |
|---|---|
| `packages/shared` | Types, zod schemas, git-remote normalization, the HTTP client, session resolution |
| `packages/server` | The Hono + SQLite API, server-sent events at `/events`, the dashboard and the HUD |
| `packages/hooks` | The lifecycle hook, bundled to `plugin/dist/hook.js` |
| `packages/mcp` | The MCP server, bundled to `plugin/dist/mcp.js` |
| `plugin/` | The Claude Code plugin: hooks, MCP config, the `spine` skill, the `/spine:*` commands, the focus and terminal panes |
| `deploy/` | The launchd template and `deploy.sh` |

## Docs

- [docs/OPERATIONS.md](docs/OPERATIONS.md): how Spine works, configuration, deploying, shipping plugin changes, backups, token rotation, troubleshooting
- [docs/API.md](docs/API.md): the HTTP API
- [docs/superpowers/specs/2026-11-28-tab-usage-sort-design.md](docs/superpowers/specs/2026-11-28-tab-usage-sort-design.md): design for tab usage tracking and `/spine-sort-tabs`
- [docs/superpowers/plans/2026-11-28-tab-usage-sort.md](docs/superpowers/plans/2026-11-28-tab-usage-sort.md): the implementation plan for it
- [docs/superpowers/specs/2026-12-16-task-board-design.md](docs/superpowers/specs/2026-12-16-task-board-design.md): design for the task board, a Kanban card for every piece of agent work
- [docs/superpowers/plans/2026-12-16-task-board.md](docs/superpowers/plans/2026-12-16-task-board.md): implementation plan for the task board
- [CLAUDE.md](CLAUDE.md): guidance for agents working in this repo
- [plugin/skills/spine/SKILL.md](plugin/skills/spine/SKILL.md): the skill agents follow when using Spine
- [plugin/commands/status.md](plugin/commands/status.md), [plugin/commands/inbox.md](plugin/commands/inbox.md), [plugin/commands/send.md](plugin/commands/send.md), [plugin/commands/pause.md](plugin/commands/pause.md): the `/spine:*` commands
