# CLAUDE.md

Spine is a coordination backend for Claude Code agents (server + Claude Code plugin). See the [README](README.md) for the overview.

## Documentation

Every markdown file in this repo is linked here and from the README. Add new docs to both lists.

- [README.md](README.md): overview, layout, develop, deploy, install
- [docs/OPERATIONS.md](docs/OPERATIONS.md): how Spine works, configuration, deploying, shipping plugin changes, backups, token rotation, troubleshooting
- [docs/API.md](docs/API.md): HTTP API reference
- [docs/superpowers/specs/2026-11-28-tab-usage-sort-design.md](docs/superpowers/specs/2026-11-28-tab-usage-sort-design.md): design for tab usage tracking and `/spine-sort-tabs`
- [docs/superpowers/plans/2026-11-28-tab-usage-sort.md](docs/superpowers/plans/2026-11-28-tab-usage-sort.md): implementation plan for tab usage and `/spine-sort-tabs`
- [docs/superpowers/specs/2026-12-16-task-board-design.md](docs/superpowers/specs/2026-12-16-task-board-design.md): design for the task board, a Kanban card for every piece of agent work
- [docs/superpowers/plans/2026-12-16-task-board.md](docs/superpowers/plans/2026-12-16-task-board.md): implementation plan for the task board
- [plugin/skills/spine/SKILL.md](plugin/skills/spine/SKILL.md): the skill agents follow when using Spine (proposals-only rule)
- [plugin/commands/status.md](plugin/commands/status.md), [plugin/commands/inbox.md](plugin/commands/inbox.md), [plugin/commands/send.md](plugin/commands/send.md), [plugin/commands/pause.md](plugin/commands/pause.md): the `/spine:*` commands

## Working in this repo

- `npm test` runs the API tests against in-memory SQLite. Add a test for any store or route change.
- `npm run typecheck` runs `tsc` over all packages.
- `npm run build` bundles `plugin/dist/hook.js`, `plugin/dist/mcp.js` and `packages/server/dist/main.js`, and zips the plugin. **Commit the rebuilt `plugin/dist/`**: installs from a checkout use it directly.
- `./deploy/deploy.sh` deploys to `studio` and is idempotent. See [docs/OPERATIONS.md](docs/OPERATIONS.md#deploying).
- Plugin changes: bump `version` in `plugin/.claude-plugin/plugin.json` before deploying.

## Code map

- `packages/shared`: types and zod schemas, `normalizeRemote`/`projectKey`, `SpineClient`, and session resolution (`resolveSessionId`, pid files, cursors, waiting flag).
- `packages/server/src/store.ts`: all business rules: registration, target resolution, request visibility and claiming, release on end, inbox deltas, artifacts, and the event log.
- `packages/server/src/app.ts`: Hono routes. Public plugin routes are registered **before** the auth middleware.
- `packages/hooks/src/hook.ts`: one entry point per hook event. It must fail open and always exit 0.
- `packages/mcp/src/server.ts`: the `spine_*` tools; a thin wrapper over `SpineClient`.
- `plugin/hooks/focus.tsx`: the focus pane, a Claude Code hooks module (not bundled). Test with `claude plugin test plugin`.
- `plugin/hooks/jump.ts`: `/spine-jump` and the pane's Sessions list: the Claude sessions in iTerm2 tabs, and the jump to one.
- `plugin/hooks/terminal.ts`: the terminal pane, registered from `focus.tsx`. An iTerm2 split the agent pastes one command line into; it must never press Enter.

## Rules

- Hooks must never block a session. Keep them fast, keep the network calls on short timeouts, and exit 0 on any error.
- Inbound requests are proposals. Don't add any path that lets an agent act on a request without the user's go in that session. That includes auto-accepting, or hook output phrased as instructions.
- Never commit the token or the view token. They live only in `~/spine-data/token` and `~/spine-data/view-token` on studio, and the token in `~/.config/spine/config.json` on clients.
- Keep the public routes (`/health`, `/install*`, `/plugin/*`, `/login`) free of secrets.
