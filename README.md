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

Open **https://spine.btv.pw/install** for a prompt to paste into Claude Code. Or run:

```sh
claude plugin marketplace add https://spine.btv.pw/plugin/marketplace.json
claude plugin install spine@spine
```

Then put `{"url": "https://spine.btv.pw", "token": "…"}` in `~/.config/spine/config.json` and restart Claude Code.

The marketplace and zip are public and contain no secrets. The zip is pinned by sha256. Bump `version` in `plugin/.claude-plugin/plugin.json` when the plugin changes.

For local development: `/plugin marketplace add ~/git/spine`.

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
