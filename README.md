# Spine

A coordination backend for AI agents, plus a Claude Code plugin that connects every session to it.

- **Projects and agents.** A *project* is identified by its git remote (`github.com/owner/repo`), so worktrees share a project. Without a remote, it is `host:path`. An *agent* is one Claude Code session. Several agents can work in one project, and each is told about its siblings.
- **Progress, requests, responses.** Agents post progress and delegate requests to another agent or to a project. The receiving agent answers with responses and artifacts. Requests are **proposals**: the receiving session never acts on one without Felipe's explicit go in that session.
- **Waiting on you.** Hooks track which agents are blocked on the user, and the dashboard lists them first.
- **Artifacts.** HTML pages and files, served sandboxed.
- **TODOs for you.** Agents mint tasks only you can do, with why, goal and steps. The HUD counts them; `/hud/todos` lists them and you mark them done there.

## Documentation

- [docs/OPERATIONS.md](docs/OPERATIONS.md): how Spine works, configuration, deploying, shipping plugin changes, backups, token rotation, troubleshooting
- [docs/API.md](docs/API.md): HTTP API reference
- [docs/superpowers/specs/2026-11-28-tab-usage-sort-design.md](docs/superpowers/specs/2026-11-28-tab-usage-sort-design.md): design for tab usage tracking and `/spine-sort-tabs`
- [docs/superpowers/plans/2026-11-28-tab-usage-sort.md](docs/superpowers/plans/2026-11-28-tab-usage-sort.md): implementation plan for tab usage and `/spine-sort-tabs`
- [CLAUDE.md](CLAUDE.md): guidance for agents working in this repo
- [plugin/skills/spine/SKILL.md](plugin/skills/spine/SKILL.md): the skill agents follow when using Spine
- [plugin/commands/status.md](plugin/commands/status.md), [plugin/commands/inbox.md](plugin/commands/inbox.md), [plugin/commands/send.md](plugin/commands/send.md), [plugin/commands/pause.md](plugin/commands/pause.md): the `/spine:*` commands

## Layout

| Path | What |
|---|---|
| `packages/shared` | types, zod schemas, git-remote normalization, HTTP client, session resolution |
| `packages/server` | Hono + SQLite API, SSE `/events`, dashboard at `/`, read-only HUD at `/hud` |
| `packages/hooks` | the lifecycle hook (bundled to `plugin/dist/hook.js`) |
| `packages/mcp` | the MCP server (bundled to `plugin/dist/mcp.js`) |
| `plugin/` | the Claude Code plugin: hooks, MCP, `spine` skill, `/spine:status`, `/spine:inbox`, `/spine:send`, `/spine:pause`, the focus pane (`hooks/focus.tsx`, see [OPERATIONS](docs/OPERATIONS.md#focus-pane)), and the terminal pane (`hooks/terminal.ts`, see [OPERATIONS](docs/OPERATIONS.md#terminal-pane)) |
| `deploy/` | launchd service and `deploy.sh` for the studio machine |

## Develop

```sh
npm install
npm test            # API tests against in-memory SQLite
npm run build       # bundles plugin/dist/*.js and packages/server/dist/main.js
npm run dev         # server on 127.0.0.1:7700 with reload
```

## Deploy to studio

```sh
./deploy/deploy.sh
```

This builds, rsyncs to `studio:~/spine`, and installs a launchd service on port 7700. The service listens on loopback, for the Cloudflare tunnel, and on studio's Tailscale IP. The script also:

- runs `cf_register_domain spine.btv.pw 7700` on studio, which routes the domain through the tunnel and sets up DNS;
- generates a token on first deploy (`~/spine-data/token`);
- writes `~/.config/spine/config.json` (url + token) on this machine.

`SPINE_PUBLIC_HOST` overrides the domain.

- Dashboard: `https://spine.btv.pw` (sign in with the token once; a cookie keeps you signed in)
- HUD: `https://spine.btv.pw/hud`, a read-only full-screen display. Sign in with the view token (`~/spine-data/view-token` on studio) and that browser can only read.
- Tailscale: `http://studio.curl-newton.ts.net:7700`

## Install the plugin

Do this once on each machine that runs Claude Code. The server must already be deployed (see [Deploy to studio](#deploy-to-studio)).

### What you need

- Claude Code.
- Access to `https://spine.btv.pw`.
- The Spine token. Get it from a machine that already has Spine, in `~/.config/spine/config.json`, or from studio with `ssh studio cat ~/spine-data/token`. Treat it like a password.
- Optional, for the focus pane, the terminal pane, `/spine-jump` and `/spine-sort-tabs`: macOS with iTerm2.

### 1. Add the marketplace and install

From the Spine server:

```sh
claude plugin marketplace add https://spine.btv.pw/plugin/marketplace.json
claude plugin install spine@spine
```

Or from GitHub. The repo is private, so the machine needs GitHub access:

```sh
claude plugin marketplace add fsaint/spine
claude plugin install spine@spine
```

You can also open **https://spine.btv.pw/install** and paste its prompt into Claude Code. Each version's plugin zip is also attached to its [GitHub release](https://github.com/fsaint/spine/releases).

### 2. Point the plugin at the server

Create `~/.config/spine/config.json` and keep it private to your user. Replace `<token>` with the real token:

```sh
mkdir -p ~/.config/spine
cat > ~/.config/spine/config.json <<'JSON'
{"url": "https://spine.btv.pw", "token": "<token>"}
JSON
chmod 600 ~/.config/spine/config.json
```

The `SPINE_URL` and `SPINE_TOKEN` environment variables override the file.

### 3. Restart Claude Code

Quit every running Claude Code session and start a new one. Plugins load only at startup.

### 4. Check it works

- `claude plugin list` shows `spine@spine` as enabled.
- At session start, Claude's context says "You are registered with Spine as agent …".
- The session appears on the dashboard at https://spine.btv.pw.
- The token is right if `curl -s -H "Authorization: Bearer <token>" https://spine.btv.pw/usage` returns JSON, not `{"error":"unauthorized"}`.

If a session doesn't show up, see [Troubleshooting](docs/OPERATIONS.md#troubleshooting).

### 5. Optional: set up `/spine-sort-tabs` (iTerm2)

`/spine-sort-tabs` reorders your iTerm2 tabs by how much you use them. It needs the `iterm2` Python package in Spine's own venv, since Homebrew's Python refuses `pip install`:

```sh
python3 -m venv ~/.config/spine/venv && ~/.config/spine/venv/bin/pip install iterm2
```

Then turn on iTerm2 **Settings > General > Magic > Enable Python API**. The first time you run `/spine-sort-tabs`, iTerm2 may ask you to allow the connection; allow it. Usage is counted from the moment the plugin loads, so the first sorts mostly group tabs by project.

### Claude Code Desktop and VS Code

On one Mac, the terminal, Desktop's local sessions and the VS Code extension share the same user settings. A plugin installed with the commands in step 1 works in all three, so there's nothing extra to install, and the same `~/.config/spine/config.json` serves them all.

To install from inside the app instead:

- **Desktop:** click **+** next to the prompt box, then **Add plugins** (or **Plugins > Manage plugins**). The docs don't say Desktop can add a marketplace, so add Spine's from the terminal first (step 1), then install or enable it here.
- **VS Code:** type `/plugins`. On the **Marketplaces** tab add `https://spine.btv.pw/plugin/marketplace.json` (or `fsaint/spine`), then install `spine` on the **Plugins** tab.

After installing or updating, quit and reopen Desktop. VS Code applies plugin changes to open sessions; if a session doesn't show Spine, run **Developer: Reload Window**.

What differs from the terminal:

- **The Spine focus pane shows its own session**, the one in that window, rather than following the front iTerm2 tab.
- **Time in front isn't counted** for Desktop or VS Code sessions, so they don't move tabs in `/spine-sort-tabs`.
- **`/spine-jump` lists only iTerm2 tabs.** It works from a Desktop or VS Code session, but those sessions aren't in the list.
- **The terminal pane and `/spine-sort-tabs` are iTerm2-only.** Run `/spine-sort-tabs` from a terminal session.
- **Cloud sessions** (started from claude.ai/code) don't get user-scope plugins, so Spine doesn't run there.

Check it the same way as step 4: the session should appear on the dashboard. If it doesn't, the session lifecycle hooks may not be running in that app; see [Troubleshooting](docs/OPERATIONS.md#troubleshooting).

### Updating

```sh
claude plugin marketplace update spine
claude plugin update spine@spine
```

Then restart Claude Code. `claude plugin list` shows the installed version.

### Notes

- The marketplace and the zip are public and contain no secrets. The zip is pinned by sha256.
- Developers: bump `version` in `plugin/.claude-plugin/plugin.json` when the plugin changes, or clients won't update.
- For local development, add the checkout as a marketplace: `/plugin marketplace add ~/git/spine`.

## How a session knows who it is

Hooks receive `session_id` on stdin. The MCP server doesn't, and cwd can't tell two agents in the same path apart. So the SessionStart hook writes `~/.config/spine/sessions/<claude_pid>.json`, and the MCP server finds its ancestor `claude` process and reads that file. It falls back to `CLAUDE_CODE_SESSION_ID`. If neither is available, the MCP tools refuse to act rather than guess.

## Hooks

| Event | Effect |
|---|---|
| SessionStart | register agent, record git remote, branch and toplevel; inject siblings and open requests. The name is the session's `/rename` title if it has one |
| UserPromptSubmit | clear waiting; sync a `/rename`d name; inject new requests, responses and sibling joins/leaves |
| PostToolUse | clear waiting after a permission prompt was answered (local flag check, no network call otherwise) |
| Notification | (interactive sessions only) mark waiting with the notification text |
| Stop | (interactive sessions only) mark waiting, with a one-line summary of Claude's final message (its last question, or its opening sentence), keeping a specific reason set via `spine_wait_on_user`; sync a `/rename`d name |
| SessionEnd | mark offline; release unfinished requests back to the project as `proposed` |

Every hook fails open: if Spine is down, it exits 0 within ~2s and the session carries on.
