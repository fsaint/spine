# Tab usage and `/spine-sort-tabs` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Count how long each iTerm2 split is the front tab, store it in Spine, show it on the dashboard, and sort the iTerm2 tabs by it on demand.

**Architecture:**
- The focus pane already probes the front tab. It now also records 10-second buckets (bucket, agent, iTerm2 session id) and posts them to `POST /usage` about once a minute.
- The server keeps one row per bucket (`INSERT OR IGNORE`, so N panes count once) and ranks with `GET /usage?days=N`.
- `/spine-sort-tabs` lists the tabs through the iTerm2 Python API, ranks them with a pure function, and applies the new order with `Window.async_set_tabs`.

**Tech Stack:**
- TypeScript, Hono, better-sqlite3, zod and vitest on the server;
- the Claude Code hooks module API (`$`) and `claude-code/testing` for the plugin;
- the `iterm2` Python package for the sort.

**Spec:** `docs/superpowers/specs/2026-11-28-tab-usage-sort-design.md`

## Global Constraints

- **Measure:** time in front only. A bucket is 10 s. A tab's rank inside its project follows the iTerm2 split id (`term_id`), not the Claude session.
- **Windows:** rank over 7 days by default; `days` runs 1 to 30. Prune buckets older than 30 days.
- **Ingest limits:**
  - `POST /usage` takes at most 500 buckets per call;
  - it drops unknown agents, buckets more than 1 h in the future, and buckets more than 30 days in the past.
- **Idle guard:** no bucket while HID idle time is over 120 s.
- **Plugin side:**
  - flush about every 60 s;
  - keep at most 30 minutes of unsent buckets (180);
  - never block a turn; fail quiet.
- **The sort:**
  - it runs only on `/spine-sort-tabs`, never automatically, and never moves tabs between windows;
  - it skips a window whose tab set changed between list and apply;
  - it installs nothing. On a missing `iterm2` package, say `python3 -m pip install --user iterm2`. On a refused connection, say to turn on iTerm2 **Settings → General → Magic → Enable Python API**.
- **Repo rules:**
  - a test for every store and route change;
  - new routes go behind auth (after the middleware in `app.ts`);
  - bump `plugin/.claude-plugin/plugin.json` `version`;
  - commit the rebuilt `plugin/dist/`;
  - document the routes in `docs/API.md`.
- **Deviation from the spec (builder's call):** the Python script is embedded as a string in `plugin/hooks/sorttabs.ts` and run with `python3 -c`, instead of a separate `sort_tabs.py` file. The hooks module has no reliable way to find its own directory, and this keeps it in the zip.

## Review Focus

1. **Spine down or no config while flushing:** buckets stay buffered, capped at 180, oldest dropped. Nothing throws into `poll()`. (Task 3 test `flush keeps buckets when the post fails, capped`.)
2. **A bucket for an agent the server never saw** (for example, a session that registered while offline): the server drops it, and the client still clears it on a 2xx, so it isn't resent forever. (Task 1 test `drops unknown agents and out-of-range buckets`; Task 3 test `flush clears on success`.)
3. **The order is already correct, or every tab in a window is unknown:** don't call `async_set_tabs` for that window. The report counts only the windows that changed. (Task 4 test `rankTabs keeps the order when nothing ranks`; the apply payload omits windows whose order didn't change.)
4. **A tab with splits in two projects:** it joins the project with more 7-day seconds, and its own seconds are the sum over its splits. (Task 4 test `a split tab joins its busiest project and sums its splits`.)
5. **Focus switches inside one 10 s bucket, or two panes report the same bucket:** the first report wins, and the count is never doubled. (Task 1 test `same bucket from two reporters counts once`.)

---

### Task 1: Store and routes for focus buckets

**Files:**
- Modify: `packages/server/src/db.ts` (append a migration to the migrations array after the `paused_at` one)
- Modify: `packages/shared/src/types.ts` (schemas and types)
- Modify: `packages/server/src/store.ts` (methods on `Store`)
- Modify: `packages/server/src/app.ts` (two routes after `/agents/:id`, behind auth)
- Modify: `packages/server/src/main.ts` (prune inside `sweep`)
- Modify: `packages/shared/src/client.ts` (two methods)
- Modify: `docs/API.md`
- Test: `packages/server/test/api.test.ts` (new `describe('usage')`)

**Interfaces:**
- Produces (shared):
  ```ts
  export const UsageBucketSchema = z.object({ bucket: z.number().int(), agent_id: z.string().min(1), term_id: z.string().min(1).max(100).nullish() })
  export const PostUsageSchema = z.object({ buckets: z.array(UsageBucketSchema).max(500) })
  export type UsageBucket = z.infer<typeof UsageBucketSchema>
  export type Usage = {
    days: number
    projects: { project_id: string; name: string; seconds: number }[]
    agents: { agent_id: string; project_id: string; seconds: number }[]
    terms: { term_id: string; seconds: number }[]
  }
  export const BUCKET_SECONDS = 10
  ```
- Produces (store): `recordFocus(buckets: UsageBucket[], nowMs = Date.now()): number` (rows inserted), `usage(days = 7, nowMs = Date.now()): Usage`, `pruneFocus(keepDays = 30, nowMs = Date.now()): number`.
- Produces (HTTP): `POST /usage` → `{ accepted: number }`; `GET /usage?days=N` → `Usage`, with 400 when `days` is not an integer from 1 to 30.
- Produces (client): `postUsage(buckets: UsageBucket[]): Promise<{ accepted: number }>`, `usage(days?: number): Promise<Usage>`.

- [ ] **Step 1: Write the failing tests** in `describe('usage')`, using the existing `agent()` helper. Let `B = Math.floor(Date.now() / 10_000)`.
  - `same bucket from two reporters counts once`: post `{bucket:B, agent_id:'a1', term_id:'T1'}` from client a1, then the same bucket with `agent_id:'a2'` from a2. Expect `usage(7)` to show a1 = 10 s, a2 absent, and `terms` `[{term_id:'T1', seconds:10}]`.
  - `drops unknown agents and out-of-range buckets`: post `[{B,'ghost'}, {B+361,'a1'}, {B-30*8640-1,'a1'}, {B,'a1'}]`. Expect `accepted` 1.
  - `aggregates by project, agent and term over days`:
    - a1 (spine) gets 3 buckets in T1; a2 (helm, `remote 'git@github.com:fsaint/helm.git'`) gets 1; one a1 bucket is 8 days old.
    - `usage(7)` gives projects `[spine 20, helm 10]`, with spine first.
    - `usage(30)` gives spine 30.
  - `project and term time survive a new session in the same split`: a1 posts 2 buckets in T1 and ends (`DELETE /agents/self`). a3 registers on the same cwd and posts 1 bucket in T1. Expect project 30, term T1 30, a1 20, a3 10.
  - `prunes buckets older than 30 days`: insert one bucket 31 days old directly with `store.recordFocus(…, nowMs - 31d)`, so it passes the guard relative to that `nowMs`. Then `store.pruneFocus(30)` returns 1.
  - `rejects bad days`: `GET /usage?days=0` and `?days=31` both give 400.
  - `the view token cannot post usage`: `POST /usage` with `VIEW` is rejected, matching the existing view-token tests.

- [ ] **Step 2: Run them to make sure they fail**
  Run: `npm test -- -t usage`
  Expected: FAIL, because `postUsage` is not a function.

- [ ] **Step 3: Implement**
  - **Migration:** the `focus_buckets` table and both indexes, exactly as in the spec (`bucket INTEGER PRIMARY KEY, agent_id, project_id, term_id`).
  - **`recordFocus`:** one transaction. For each bucket, look up `agents.project_id`, skip unknown agents, apply the guards (`bucket*10_000` within `[nowMs-30d, nowMs+1h]`), then `INSERT OR IGNORE`. Return the sum of `changes`. It emits no event (this is not activity, so it must not un-pause a project).
  - **`usage`:** three `GROUP BY` queries with `bucket >= floor((nowMs - days*86400_000)/10_000)`, ordered by count descending, then seconds = count × 10. Join `projects.name`. Leave null `term_id`s out of `terms`.
  - **Routes:** `POST /usage` uses `parse(c, PostUsageSchema)` and `store.recordFocus`. Write it however the other write routes refuse the view token.
  - **Sweep:** `main.ts` calls `store.pruneFocus(30)` in `sweep`.
  - **`docs/API.md`:** add both routes in the file's existing style.

- [ ] **Step 4: Run the tests and typecheck**
  Run: `npm test && npm run typecheck`
  Expected: all pass.

- [ ] **Step 5: Commit**
  `git add packages docs/API.md && git commit -m "Server: store focus buckets; POST/GET /usage"`

### Task 2: Dashboard "Most used, last 7 days"

**Files:**
- Modify: `packages/server/src/store.ts` (`snapshot()` gains `usage: this.usage(7)`)
- Modify: `packages/server/src/dashboard.ts` (a section in the right column under "Projects & agents", rendered in `render()`)
- Test: `packages/server/test/api.test.ts`

**Interfaces:**
- Consumes: `Store.usage(days): Usage` (Task 1).
- Produces: `/api/snapshot` field `usage: Usage`.

- [ ] **Step 1: Write the failing test** `snapshot carries 7-day usage`. After a1 posts 2 buckets, expect `(await client().raw('GET','/api/snapshot')).json()` to have `.usage.projects[0]` equal to `{ name: 'spine', seconds: 20 }` (use `toMatchObject`).
- [ ] **Step 2: Run it.** `npm test -- -t "7-day usage"` should FAIL.
- [ ] **Step 3: Implement.**
  - Add the `usage` field.
  - In the dashboard, add `<section><h2>Most used, last 7 days</h2><div id="usage"></div></section>`.
  - List each project as `name · 3h 20m`. Under it, list its live agents that have time, labelled by `session_name`, with their durations.
  - Show "No focus time yet." when the list is empty.
  - Format durations as `Xh Ym`, or `Ym` under 1 h.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Then `npm run dev` and open `http://127.0.0.1:7700`. Expected: the section renders, showing the empty state.
- [ ] **Step 5: Commit** `git commit -am "Dashboard: most used projects, last 7 days"`

### Task 3: Measure time in front in the focus pane

**Files:**
- Create: `plugin/hooks/usage.ts`
- Create: `plugin/hooks/usage.test.ts`
- Modify: `plugin/types/index.d.ts` (`FocusCache` gains `termId: string | null`)
- Modify: `plugin/hooks/focus.tsx` (`probe()`, `poll()`)
- Modify: `plugin/hooks/focus.test.tsx` (the `World` osascript mock returns the id too)

**Interfaces:**
- Produces (`usage.ts`):
  ```ts
  export const BUCKET_MS = 10_000, IDLE_MS = 120_000, FLUSH_MS = 60_000, KEEP = 180
  export type Bucket = { bucket: number; agent_id: string; term_id: string | null }
  export function bucketOf(nowMs: number): number                 // Math.floor(nowMs / BUCKET_MS)
  export function parseIdleMs(ioreg: string): number | null       // "HIDIdleTime" = <ns> → ms
  export class Meter {
    /** Adds a bucket unless it's the one last added. Returns whether it was new. */
    add(b: Bucket): boolean
    /** Removes and returns everything buffered. */
    take(): Bucket[]
    /** Puts unsent buckets back in front, then trims to the newest KEEP. */
    restore(b: Bucket[]): void
    size(): number
  }
  export async function measure($: $, f: FocusCache, nowMs: number, meter: Meter): Promise<void>
  export async function flush($: $, cfg: { url: string; token: string } | null, meter: Meter): Promise<void>
  ```
- Consumes: `FocusCache.termId` (this task), `POST /usage` (Task 1).

- [ ] **Step 1: Write the failing tests** in `usage.test.ts`:
  - `bucketOf` and `parseIdleMs`: `parseIdleMs('|   "HIDIdleTime" = 5000000000')` returns `5000`. Garbage returns `null`.
  - `Meter.add` dedupes the same bucket. `restore` keeps the newest 180 out of 200.
  - `measure`:
    - it records only when `f.targetId` is set and `f.note === null`;
    - it skips when `ioreg` reports idle over 120 s;
    - it runs `ioreg` at most once per bucket (count the `sh` calls in the mock).
  - `flush clears on success`: a mocked `$.http.fetch` returns 200, and `meter.size()` goes to 0. The body is `{"buckets":[…]}`, and it carries the `authorization: Bearer` header.
  - `flush keeps buckets when the post fails, capped`: a fetch that throws, or a 500, leaves them buffered. With a `null` config, nothing is sent and they stay buffered.
  - In `focus.test.tsx`: `counts with the pane not placed`. With `placed: false`, run the clock past 10 s, then assert a bucket was recorded (spy via `/usage` after a flush), and nothing was drawn.

- [ ] **Step 2: Run them to make sure they fail**
  Run: `claude plugin test plugin`
  Expected: the new tests FAIL, because there's no `./usage` module.

- [ ] **Step 3: Implement**
  - **`probe()`:** make a single osascript call, `tell application "iTerm2" to tell current session of current window to return (tty & " " & id)`. Parse `^/dev/(ttys\d+) (\S+)$` and set `termId` from the second group. Every `done(…)` path sets `termId`: null except on a successful parse, while "iTerm2 not frontmost" keeps `prev.termId`. Update the `World` mock in `focus.test.tsx` to answer this script.
  - **`poll()`:** move the read, probe and write of `focus.json` above the `if (!pane?.isPlaced) return`. Then call `measure($, f, now, meter)`, and `flush` every `FLUSH_MS` (track `lastFlush`; run it with `void` and `.catch`, so the poll never waits on the network). Drawing stays below the early return.
  - **`measure`:** reads idle with `sh($, ['ioreg', '-c', 'IOHIDSystem', '-d', '4'])`. Export or reuse focus.tsx's `sh`; if that would make an import cycle, take a `run(argv) => Promise<string|null>` parameter instead.

- [ ] **Step 4: Run** `claude plugin test plugin` and `npm run typecheck`. Expected: all pass, the older focus tests included.

- [ ] **Step 5: Commit** `git add plugin && git commit -m "Focus pane: count time in front per iTerm2 split; send it to Spine"`

### Task 4: `/spine-sort-tabs`

**Files:**
- Create: `plugin/hooks/sorttabs.ts`
- Create: `plugin/hooks/sorttabs.test.ts`
- Create: `plugin/hooks/tty.ts` (move `sessionOf` and the tty → claude-pid → session lookup out of `probe()`, so both use it)
- Modify: `plugin/hooks/focus.tsx` (`probe()` uses `tty.ts`; `register` calls `registerSortTabs(on)`; `session.start` registers the command)

**Interfaces:**
- Produces (`tty.ts`): `export async function sessionOnTty($: $, home: string, tty: string): Promise<string | null>`, where `tty` is `ttys003` without `/dev/`.
- Produces (`sorttabs.ts`):
  ```ts
  export type ListedTab = { tabId: string; splits: { id: string; tty: string }[] }
  export type ListedWindow = { windowId: string; tabs: ListedTab[] }
  /** New tab order for one window; returns null when it equals the current order. */
  export function rankTabs(win: ListedWindow, agentsOfTab: Record<string, string[]>, projectOf: Record<string, string>, usage: Usage): string[] | null
  export const SORT_PY: string
  export function registerSortTabs(on: On): void
  ```
- Consumes: `GET /usage?days=7` and `/api/snapshot` `directory` (Task 1); `sessionOnTty`.

- [ ] **Step 1: Write the failing tests** in `sorttabs.test.ts`, as pure `rankTabs` cases.
  - **Test data:** usage has projects `spine 600` and `helm 300`, and terms `S1 400`, `S2 100`, `H1 300`.
  - `groups by project, busiest first, then by split time`: tabs `[H1, S2, X(no agent), S1]` give `[S1, S2, H1, X]`.
  - `a split tab joins its busiest project and sums its splits`: a tab with splits S2 and H1 is in spine, and its seconds are 400.
  - `ties and unknown tabs keep their current order`.
  - `a session with no time still joins its project`: an agent whose project is spine but whose term has no usage goes last within spine, not with the unknown tabs.
  - `rankTabs keeps the order when nothing ranks`: returns `null`.
  - Command tests with `claude-code/testing`, mocking `sh`/`process` for `python3`:
    - exit 2 gives a reply containing `python3 -m pip install --user iterm2`;
    - exit 3 gives a reply containing `Enable Python API`;
    - a missing config gives `Spine isn't configured`;
    - a success gives `Sorted 4 tabs in 1 window`.

- [ ] **Step 2: Run them to make sure they fail.** `claude plugin test plugin` should FAIL, because there's no `./sorttabs` module.

- [ ] **Step 3: Implement**
  - **The ranking:** a tab's project is the project with the most seconds among `projectOf[agent]` for the agents in it. Its seconds are the sum of `terms[split.id]`. Groups go by project seconds descending; tabs inside a group go by seconds descending. Ties use the current index (a stable sort). Tabs with no project go last, in their current order.
  - **The command `spine-sort-tabs`:**
    1. Run `python3 -c SORT_PY list`, and parse the `ListedWindow[]` it prints.
    2. For each split, call `sessionOnTty(home, tty.replace('/dev/', ''))`.
    3. Fetch `/usage?days=7` and `/api/snapshot`, the way focus.tsx's `get()` does, with the config from `loadConfig` (export it or pass it in).
    4. Run `rankTabs` per window.
    5. Pipe `{ [windowId]: tabIds }`, for the changed windows only, as stdin to `python3 -c SORT_PY apply`.
    6. Reply `Sorted N tabs in M window(s)`, or `Tabs already in order`.
  - **`SORT_PY`:** an algorithm the signatures don't settle, so here it is in full:
    ```python
    import sys, json
    try:
        import iterm2
    except ImportError:
        sys.exit(2)
    async def main(conn):
        app = await iterm2.async_get_app(conn)
        if sys.argv[1] == 'list':
            out = []
            for w in app.windows:
                tabs = []
                for t in w.tabs:
                    tabs.append({'tabId': t.tab_id, 'splits': [
                        {'id': s.session_id, 'tty': await s.async_get_variable('tty')} for s in t.sessions]})
                out.append({'windowId': w.window_id, 'tabs': tabs})
            print(json.dumps(out))
        else:
            want = json.load(sys.stdin)
            done = 0
            for w in app.windows:
                order = want.get(w.window_id)
                by = {t.tab_id: t for t in w.tabs}
                if not order or sorted(order) != sorted(by):
                    continue  # absent, or tabs changed since list
                await w.async_set_tabs([by[i] for i in order])
                done += 1
            print(json.dumps({'windows': done}))
    try:
        iterm2.run_until_complete(main)
    except Exception:
        sys.exit(3)
    ```
    Note: the list comprehension with `await` must run inside `async def`, which it does.

- [ ] **Step 4: Run** `claude plugin test plugin && npm run typecheck`. Then try it by hand in a real iTerm2 with three or more tabs across two projects. Run `/spine-sort-tabs` twice: the second run says `Tabs already in order`.

- [ ] **Step 5: Commit** `git add plugin && git commit -m "Add /spine-sort-tabs: group tabs by project, most-used left"`

### Task 5: Docs, version, build

**Files:**
- Modify: `docs/OPERATIONS.md` (a `### Tab usage and sorting` section after `### Wake`: what is measured, the idle guard, where it's stored, `/spine-sort-tabs` and its one-time setup)
- Modify: `plugin/.claude-plugin/plugin.json` (`0.1.23` → `0.1.24`)
- Modify: `plugin/dist/*` (rebuilt)

- [ ] **Step 1:** Write the OPERATIONS.md section and bump the version.
- [ ] **Step 2:** Run `npm test && npm run typecheck && claude plugin test plugin && npm run build`. Expected: all pass. `unzip -l packages/server/dist/spine-plugin.zip | grep -E "usage.ts|sorttabs.ts|tty.ts"` lists all three, and no `*.test.ts`.
- [ ] **Step 3:** `git add -A docs plugin && git commit -m "Tab usage: docs, version 0.1.24, rebuilt plugin"`
