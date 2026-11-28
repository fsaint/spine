# Tab usage and `/spine-sort-tabs`: design

## Why

Felipe keeps many iTerm2 tabs open, one Claude Code session per tab, across several projects. He wants Spine to know which tabs he actually spends time in. Once a day, as part of his daily tidying, he wants one command that reorders the tabs: the tabs of each project sit together, the most-used project is on the left, and the least-used is on the right.

## Goals

- Measure **time in front**: how long each Claude session's iTerm2 tab was the focused tab.
- Send that time to the Spine server, so it is kept per session and per project, survives restarts, and is visible from the dashboard.
- A `/spine-sort-tabs` command that reorders the iTerm2 tabs by the last 7 days of that time.

## Non-goals

- Counting prompts, tokens or any other measure of use.
- Sorting tabs automatically or on a schedule. It runs only when Felipe calls it.
- Terminals other than iTerm2.
- Moving tabs between windows.

## Anti-goals

- Measuring time that Felipe wasn't there, or counting the same seconds twice because several sessions each run a focus pane.
- Slowing a session down. Like every hook path, this fails quiet and never blocks a turn.
- A sort that closes, splits or loses a tab, or that leaves the window half sorted on error.

## Constraints

- Every Claude session opens its own focus pane (`plugin/hooks/focus.tsx`, `session.start`), so with N sessions running, N panes probe the front tab. Counting must be idempotent across reporters.
- The focus pane only knows the front tab while iTerm2 is frontmost (`probe()` returns "iTerm2 not frontmost" otherwise). Time while another app is in front counts for nobody, which is correct.
- iTerm2's AppleScript can't move tabs. Its Python API can (`Window.async_set_tabs`). It needs **Settings → General → Magic → Enable Python API** turned on once, and the `iterm2` Python package.
- Public routes stay free of secrets. The new routes sit behind the auth middleware.
- Project rules (see `CLAUDE.md`): add a test for every store or route change, bump the plugin version, commit the rebuilt `plugin/dist/`.

## Approaches

1. **Local counts.** The focus pane keeps seconds in `~/.config/spine/usage.json`, and the sort reads that file. No server change, but each Mac has its own history and the dashboard never sees it.
2. **Counts on the Spine server.** The focus pane measures and reports, the server stores and ranks, and the sort asks the server. **Felipe picked this one**: he wants the tracking in Spine, kept across restarts and machines, and shown on the dashboard.
3. **A standing iTerm2 Python script that tracks focus.** It counts even with no focus pane open, but it is one more process to install and keep alive, and the focus pane already polls. Dropped.

Measure: Felipe picked **time in front** over prompts sent, because it also counts the tabs he reads without typing in. Window: 7 days, so one busy day doesn't flip the order (my proposal; he didn't object).

## Design

### Measuring (focus pane)

- At each `poll()` that resolves a target agent with iTerm2 frontmost, record the current **10-second bucket**: `floor(now / 10s)`, credited to that agent's id **and to the iTerm2 session (split) in front**, by its unique id (AppleScript `id of current session of current window`, the same id the Python API calls `session_id`). `probe()` keeps the previous `targetId` when iTerm2 isn't frontmost, so check its note, not just whether there's a target.
- Count even when the pane isn't placed. Today `poll()` returns early in that case; split it so the measurement runs and only the drawing is skipped.
- **Idle guard (my call):** skip the bucket when the Mac's HID idle time (`ioreg -c IOHIDSystem`, `HIDIdleTime`) is over 120 s, so a tab left in front while Felipe is away earns nothing. Check this at most once per bucket, not on every 400 ms poll.
- Buffer the buckets in memory and flush them about every 60 s with `POST /usage`. On a failed flush, keep up to the last ~30 minutes of buckets and retry on the next flush; drop older ones. A reload of the plugin may lose up to a minute, which is fine.

### Server

- New table:
  ```sql
  CREATE TABLE focus_buckets (
    bucket     INTEGER PRIMARY KEY,   -- unix seconds / 10
    agent_id   TEXT NOT NULL REFERENCES agents(id),
    project_id TEXT NOT NULL REFERENCES projects(id),
    term_id    TEXT                   -- iTerm2 session unique id; null if unknown
  );
  CREATE INDEX focus_buckets_agent ON focus_buckets(agent_id);
  CREATE INDEX focus_buckets_term ON focus_buckets(term_id);
  ```
  Only one tab is in front at a time, so `bucket` is the key. Inserts use `INSERT OR IGNORE`, so N panes reporting the same 10 seconds count it once. If two reporters disagree about a bucket, the first one wins. `project_id` is copied from the agent when the row is written, so a project's history survives its sessions ending.
- Known limit: buckets have no host column, so two Macs in use at the same moment would collide on a bucket. Felipe works at one machine at a time, so I'll accept that for now.
- `POST /usage` with body `{ "buckets": [{ "bucket": 178000000, "agent_id": "…", "term_id": "…" }] }`, up to 500 per call. It ignores unknown agent ids and buckets more than 1 hour in the future or more than 30 days in the past, and returns `{ "accepted": n }`.
- `GET /usage?days=7` (1 to 30, default 7) returns `{ "projects": [{ "project_id", "name", "seconds" }], "agents": [{ "agent_id", "project_id", "seconds" }], "terms": [{ "term_id", "seconds" }] }`, each sorted by seconds descending, with seconds = rows × 10.
- Pruning: delete buckets older than 30 days in the existing 15-minute `sweepStale` pass (`packages/server/src/main.ts`).
- Document both routes in `docs/API.md`.

### Dashboard

- A small **"Most used, last 7 days"** section listing the projects by time (`3h 20m`). Under each project, its live sessions by time. It reads `GET /usage`, or the same data folded into `/api/snapshot`, whichever is simpler.

### `/spine-sort-tabs`

- Registered by the plugin with `$.command.register` next to `/spine-focus`, so it runs without a model turn.
- Steps:
  1. **List.** Run `python3 plugin/hooks/sort_tabs.py list`. It prints JSON with each window's tabs in their current order, each tab's id, and the unique id and tty of every iTerm2 session (split) in the tab.
  2. **Map.** Map each tty to its Claude session the same way `probe()` does (tty → `claude` process via `ps` → session file). Reuse that code rather than copying it. A tab with splits maps to every Claude session in it.
  3. **Rank.** Fetch `GET /usage?days=7` for seconds, and `/api/snapshot` for each session's project. `/usage` lists only agents with time, and a session with no recent time must still join its project's group, not the unknown tabs. A tab's project is its session's project; a tab with sessions in several projects takes the project with the most seconds. Order each window like this:
     - project groups by the project's 7-day seconds, descending;
     - inside a group, tabs by the summed seconds of their splits' iTerm2 ids, descending. This follows the tab, not the Claude session: restarting `claude` or running `/clear` in a tab keeps its time (Felipe's choice);
     - ties keep their current relative order (a stable sort);
     - tabs with no Claude session, or whose session Spine doesn't know, at the far right in their current order.
  4. **Apply.** Pipe the new order per window as JSON to `python3 plugin/hooks/sort_tabs.py apply`, which calls `async_set_tabs` once per window. The tab set it applies must equal the window's current set, or it skips that window (tabs opened or closed between list and apply).
- Report one line in the pane or transcript: `Sorted 14 tabs in 2 windows` or the reason it couldn't.
- **Setup errors.** When the `iterm2` package is missing, or the Python API is off, say exactly what to do: create Spine's venv with `python3 -m venv ~/.config/spine/venv && ~/.config/spine/venv/bin/pip install iterm2` (Homebrew's Python refuses `pip install --user`, PEP 668), then enable the Python API in iTerm2 settings. Don't install anything automatically.
- `sort_tabs.py` ships in the plugin zip and is never imported by the bundles.

### Testing

- Store and route tests, in vitest against in-memory SQLite:
  - idempotent bucket inserts;
  - unknown agents are dropped;
  - the time-range guards;
  - `days` aggregation by project and by agent;
  - project time survives an agent ending;
  - term time survives a new agent in the same split;
  - pruning.
- Plugin tests (`claude plugin test plugin`):
  - buckets are recorded only with a target and iTerm2 frontmost;
  - the idle guard;
  - flush and retry;
  - the ranking function, as a pure function from (tabs, usage) to order, with project groups, splits, unknown tabs and ties;
  - the command's error messages.
- `sort_tabs.py`: keep it small and test it by hand against a real iTerm2.

## Left to the builder

- Exact flush interval, buffer cap and idle threshold (within the ranges above).
- Whether the dashboard reads `/usage` or `/api/snapshot`.
- How `sort_tabs.py` finds a Python with `iterm2` (plain `python3` first; iTerm2's bundled runtime is optional).
- The dashboard section's exact look, matching the existing dashboard style.
