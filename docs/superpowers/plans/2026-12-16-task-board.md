# Task Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Kanban card for every piece of agent work: a `tasks` model and API, `spine_task_*` MCP tools that attach the spec and plan as markdown artifacts, a skill rule, and a `/hud/board` page where cards from all projects slide between To do, In progress and Done.

**Architecture:** A new `tasks` table in the server store, following the TODOs pattern (store methods, Hono routes, `SpineClient` methods, `task.*` events). Spec and plan are artifacts linked by id; the MCP tools read local files, upload them, and link them in one call. The board is an inline HTML page like `todos.ts`, fed by `GET /tasks` and `/events`, animating moves with FLIP and rendering markdown with `marked` + `DOMPurify` from a CDN.

**Tech Stack:** TypeScript, Hono, better-sqlite3, zod, vitest, MCP SDK, plain browser JS.

**Spec:** [docs/superpowers/specs/2026-12-16-task-board-design.md](../specs/2026-12-16-task-board-design.md)

## Global Constraints

- Statuses: `todo` | `in_progress` | `done` | `cancelled`. Cancelled is hidden from `GET /tasks` unless `status=all` or `status=cancelled`.
- Title ≤ 200 chars, trimmed, non-empty. Summary trimmed, non-empty, ≤ 2000 chars.
- A request with no `x-spine-session` header is Felipe: on `PATCH /tasks/:id` he may change only `deployed`; any other field is a 403. `POST /tasks` needs a session (400 without, as other agent-only routes do via `requireAgent`).
- The view token may make `PATCH /tasks/:id` without a session (extend the existing `todoTick` exception in `app.ts`), and nothing else new.
- Only agents in the card's project may update it (403 otherwise).
- `deployed: true` on a card that isn't `done` is a 400. Any status change away from `done` sets `deployed = 0, deployed_by = NULL`.
- Moving to `in_progress` by an agent sets `agent_id` to that agent and that agent's `current_task` to the card title. `done`/`cancelled` leave `current_task` alone.
- Creating or updating a card by an agent calls `this.resume(project_id, agentId)`.
- Events: `task.created` and `task.updated`, payload `{ task_id, title, status, from }` (`from` null on create), project id set.
- Linking an artifact to a card sets `artifacts.task_id = COALESCE(task_id, <card>)`. Unknown artifact id is a 400.
- Client JS in page templates avoids backslashes and `${}` (it lives in a template literal).
- Rendered markdown always goes through `DOMPurify.sanitize` before `innerHTML`.
- Plugin version bump to `0.1.34`; commit rebuilt `plugin/dist/`.

## Review Focus

- **A spec replaced after edits:** `spine_task_update` with `spec_path` again links the new artifact; the board shows the new text, the old artifact still exists with `task_id` set. (Test in Task 1.)
- **Session ended mid-work:** the card stays `in_progress` with its `agent_id`, and the view reports `agent_status: 'offline'`; another agent in the project moving it to `in_progress` takes it over. (Test in Task 1.)
- **Agent from another project or the view token trying to edit text:** 403, card unchanged. (Test in Task 1.)
- **Hostile markdown** (`<img src=x onerror=alert(1)>`, `<script>`) in a spec: rendered inert. (Manual check in Task 3.)
- **Several updates in quick succession** (create, in_progress, done within a second): cards end in the right column with no stuck transforms. (Manual check in Task 3.)

---

### Task 1: Tasks model, API and client

**Files:**
- Modify: `packages/shared/src/types.ts` (schemas and types next to the TODO ones)
- Modify: `packages/shared/src/client.ts` (methods next to `createTodo`)
- Modify: `packages/server/src/db.ts` (append one migration)
- Modify: `packages/server/src/store.ts` (a `// ---------- tasks ----------` section after todos)
- Modify: `packages/server/src/app.ts` (routes after the todos routes; auth exception)
- Test: `packages/server/test/api.test.ts` (new `describe('tasks')`)

**Interfaces:**
- Produces (shared):
  - `TASK_STATUSES = ['todo', 'in_progress', 'done', 'cancelled'] as const`, `type TaskStatus`
  - `CreateTaskSchema = z.object({ title, summary, status: z.enum(TASK_STATUSES).optional(), spec_artifact_id: z.string().nullish(), plan_artifact_id: z.string().nullish() })`
  - `PatchTaskSchema` = all of `title, summary, status, spec_artifact_id, plan_artifact_id` optional, plus `deployed: z.boolean().optional()`
  - `interface Task { id; project_id; title; summary; status: TaskStatus; agent_id: string | null; created_by: string; spec_artifact_id: string | null; plan_artifact_id: string | null; deployed: boolean; deployed_by: string | null; created_at; updated_at; status_changed_at }`
  - `interface TaskView extends Task { project_key: string; project_name: string; project_color: string | null; agent_name: string | null; agent_status: AgentStatus | null }`
  - `SpineClient.createTask(body): Promise<{ task: TaskView }>`, `listTasks(opts: { status?: TaskStatus | 'all'; project?: string } = {}): Promise<{ tasks: TaskView[] }>`, `getTask(id): Promise<{ task: TaskView }>`, `updateTask(id, patch): Promise<{ task: TaskView }>`
- Produces (server): `Store.createTask(agentId: string, body): TaskView`, `getTask(id): TaskView`, `listTasks(opts: { status?: string; project?: string }): TaskView[]` (ordered `status_changed_at DESC`, limit 500), `updateTask(agentId: string | null, id: string, patch): TaskView`.
- Routes: `POST /tasks`, `GET /tasks?status=&project=` (default excludes cancelled), `GET /tasks/:id`, `PATCH /tasks/:id`.

- [ ] **Step 1: Write the failing tests** in `describe('tasks')`, using the file's `agent()`, `client()` and a `view()` helper like the TODO test's:

```ts
it('agents create, move and finish cards; moving sets the agent and current_task', async () => {
  const a = await agent('a1');
  const { artifact: spec } = await a.putArtifact({ name: 'spec.md', mime: 'text/markdown', content: '# Spec' });
  const { task: t } = await a.createTask({ title: 'Task board', summary: 'Kanban for agents', spec_artifact_id: spec.id });
  expect(t).toMatchObject({ status: 'todo', agent_id: 'a1', created_by: 'a1', spec_artifact_id: spec.id, deployed: false,
    project_key: 'github.com/fsaint/spine', agent_status: 'online' });
  expect((await a.getArtifact(spec.id)).artifact).toMatchObject({ task_id: t.id });
  const moved = (await a.updateTask(t.id, { status: 'in_progress' })).task;
  expect(moved.status_changed_at >= t.status_changed_at).toBe(true);
  expect((await a.me()).agent.current_task).toBe('Task board');
  await expect(a.updateTask(t.id, { deployed: true })).rejects.toMatchObject({ status: 400 });
  expect((await a.updateTask(t.id, { status: 'done', deployed: true })).task).toMatchObject({ deployed: true, deployed_by: 'a1' });
  expect((await a.updateTask(t.id, { status: 'in_progress' })).task).toMatchObject({ deployed: false, deployed_by: null });
});

it('relinks a replaced spec and keeps the old artifact', async () => {
  // create with spec v1, patch spec_artifact_id to v2: task shows v2; v1 still has task_id = t.id
  // unknown artifact id on create or patch: 400
});

it('keeps cards when the session ends, and a project sibling takes over', async () => {
  // a1 creates and moves to in_progress; a1.end(); listTasks shows agent_status 'offline', status 'in_progress'
  // a2 (same project) updateTask in_progress → agent_id 'a2'
  // a3 with remote 'git@github.com:fsaint/other.git' → updateTask is 403
});

it('Felipe and the view token can only tick deployed', async () => {
  // view('PATCH', `/tasks/${id}`, '{"deployed":true}') on a done card → 200, deployed_by 'human'
  // same with '{"deployed":false}' → 200
  // view PATCH '{"title":"x"}' → 403; view POST /tasks → 403
  // client(null).createTask(...) → rejected (no session)
});

it('hides cancelled cards by default, filters by project, emits events, lifts a pause', async () => {
  // cancelled card absent from listTasks(), present with { status: 'all' }
  // listTasks({ project: 'github.com/fsaint/spine' }) excludes another project's card
  // store.events (or GET /events?since=) contains task.created and task.updated with { task_id, status, from }
  // a.pauseProject(); a.createTask(...) → project paused_at null
});
```

Fill in the commented tests with assertions exactly as described in each comment.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run packages/server/test/api.test.ts -t tasks`
Expected: FAIL (`createTask is not a function` / type errors).

- [ ] **Step 3: Add the shared types, schemas and client methods** listed under Interfaces. Add `task_id: string | null` to `interface Artifact`.

- [ ] **Step 4: Append the migration** to `MIGRATIONS` in `db.ts`:

```sql
-- Kanban cards: one per piece of agent work, owned by the project.
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL, summary TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo',
  agent_id TEXT REFERENCES agents(id), created_by TEXT NOT NULL REFERENCES agents(id),
  spec_artifact_id TEXT REFERENCES artifacts(id), plan_artifact_id TEXT REFERENCES artifacts(id),
  deployed INTEGER NOT NULL DEFAULT 0, deployed_by TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, status_changed_at TEXT NOT NULL
);
CREATE INDEX tasks_board ON tasks(status, status_changed_at);
CREATE INDEX tasks_project ON tasks(project_id, status_changed_at);
ALTER TABLE artifacts ADD COLUMN task_id TEXT;
```

- [ ] **Step 5: Implement the store methods** in `store.ts`, following `createTodo`/`setTodoStatus`: `shortId('task')`, writes in a `db.transaction`, a `TASK_VIEW_SQL` joining `projects` (key, display_name, color) and `LEFT JOIN agents` (session_name, status), `deployed` mapped to boolean. `updateTask` enforces every rule in Global Constraints; for a status change to `in_progress` by an agent, also `UPDATE agents SET current_task = ?` and `emit('agent.updated', …, { current_task })`. A patch that changes nothing returns the card without an event.

- [ ] **Step 6: Add the routes** in `app.ts` after the todos routes, and widen the auth exception: `const ownerTick = c.req.method === 'PATCH' && /^\/(todos|tasks)\/[^/]+$/.test(c.req.path) && !c.req.header('x-spine-session');` (rename `todoTick`; update its comment).

- [ ] **Step 7: Run the tests and typecheck**

Run: `npm test && npm run typecheck`
Expected: all pass, including the existing TODO view-token test.

- [ ] **Step 8: Commit**

```bash
git add packages/shared packages/server/src packages/server/test
git commit -m "Tasks: Kanban cards for agent work, with spec and plan artifacts, API and client"
```

---

### Task 2: MCP tools

**Files:**
- Modify: `packages/mcp/src/server.ts` (after the TODO tools)

**Interfaces:**
- Consumes: `SpineClient.createTask/updateTask/listTasks/putArtifact` from Task 1.
- Produces: tools `spine_task_create`, `spine_task_update`, `spine_tasks`.

- [ ] **Step 1: Extract `uploadFile(c: SpineClient, path: string): Promise<{ artifact: Artifact; url: string }>`** from the `path` branch of `spine_put_artifact` (same size limit and MIME lookup) and use it there.

- [ ] **Step 2: Add the tools**
  - `spine_task_create`: `{ title, summary, status?: 'todo'|'in_progress', spec_path?, plan_path? }`. Uploads each path with `uploadFile`, then `createTask` with the artifact ids. Returns the card plus `board_url: <spine url>/hud/board?project=<project_key>`. Description: "Create your Kanban card before starting a new piece of work (a feature, a fix, anything with a spec or plan). Check spine_tasks first and reuse an existing card. Attach the spec and plan markdown files by path."
  - `spine_task_update`: `{ id, status?: 'todo'|'in_progress'|'done'|'cancelled', title?, summary?, spec_path?, plan_path?, deployed? }`. Uploads paths, then `updateTask`. Description says: in_progress when implementation starts, done when merged or finished, `deployed: true` only after the deploy ran and was verified; re-pass `spec_path`/`plan_path` after editing those files.
  - `spine_tasks`: `{ status?: TaskStatus | 'all', all_projects?: boolean }`; defaults to this project (`(await c.me()).agent.project_key`).

- [ ] **Step 3: Typecheck and build**

Run: `npm run typecheck && npm run build`
Expected: no errors; `plugin/dist/mcp.js` rebuilt.

- [ ] **Step 4: Smoke test against a local server.** Run `npm run dev` in the background, point a client config at it, and from a session call `spine_task_create` with `spec_path: docs/superpowers/specs/2026-12-16-task-board-design.md`; check `GET /tasks` shows the card with a `spec_artifact_id` whose `/raw` is the file.

- [ ] **Step 5: Commit**

```bash
git add packages/mcp plugin/dist
git commit -m "MCP: spine_task_create, spine_task_update and spine_tasks upload spec and plan files"
```

---

### Task 3: Board page and links

**Files:**
- Create: `packages/server/src/board.ts` (`export const BOARD_HTML`)
- Modify: `packages/server/src/app.ts` (`app.get('/hud/board', (c) => c.html(BOARD_HTML))` beside `/hud/todos`)
- Modify: `packages/server/src/hud.ts` (BOARD chip next to TODOS at line ~218; project names link to the board)
- Modify: `packages/server/src/todos.ts` (BOARD chip in the header)
- Modify: `packages/server/src/dashboard.ts` (Board link in the header at line 72; project `<h3>` at line 168 links to `/hud/board?project=<key>`)
- Test: `packages/server/test/api.test.ts`

**Interfaces:**
- Consumes: `GET /tasks?status=all` minus cancelled (or the default), `PATCH /tasks/:id {deployed}`, `GET /artifacts/:id/raw`, `/events` events `task.created`, `task.updated`, `agent.updated`, `agent.ended`, `agent.registered`.

- [ ] **Step 1: Write the failing test**

```ts
it('serves the board page', async () => {
  const res = await app.request('/hud/board', { headers: { authorization: `Bearer ${TOKEN}`, accept: 'text/html' } });
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain('DOMPurify.sanitize');
  expect(html).toContain('/tasks');
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run packages/server/test/api.test.ts -t "board page"`
Expected: FAIL (401 HTML or 404).

- [ ] **Step 3: Build `BOARD_HTML`** in the style of `todos.ts` (`HUD_CSS`, the `.tq` wrapper, same fonts and header with nav chips back to HUD and TODOS). Behaviour:
  - Load `marked@12` and `dompurify@3` from `https://cdn.jsdelivr.net/npm/...` script tags.
  - Fetch `/tasks`; 401 sends to `/hud` like the TODOs page. Re-fetch on each task or agent event from an `EventSource('/events')` (debounced ~150 ms).
  - Project filter chips (ALL + each project present), color swatch from `project_color` via `COLOR_JS` as the HUD does; selection in `?project=<key>` via `history.replaceState`.
  - Three columns TO DO / IN PROGRESS / DONE with counts; stack below 900 px. Each column sorted `status_changed_at` desc. Done shows 20 then a SHOW ALL toggle.
  - Card (`data-id`): project chip, title, summary, agent name with online/offline dot (`agent_status !== 'offline'`), relative age, SPEC / PLAN buttons when linked; done cards get a DEPLOYED checkbox that PATCHes `{deployed}` with no session header and shows the toast on error.
  - Side panel for SPEC / PLAN: fetch `/artifacts/<id>/raw` as text, `panel.innerHTML = DOMPurify.sanitize(marked.parse(text))`, styled headings, lists, code, tables; close button and Escape.
  - Rendering is keyed: reuse each card's element by `data-id` and move it into its column, so FLIP works.
  - **FLIP:** before render, `first = Map(id → getBoundingClientRect())` and `firstCol = Map(id → status)`. After render, for each card in `first` whose rect moved: set `transform: translate(dx, dy)` with no transition, force layout, then animate to none with `transition: transform 600ms cubic-bezier(.2,.8,.2,1)`; clear inline styles on `transitionend`. A card whose status changed also gets a `landed` class (a glow keyframe in the destination column's color, ~1.2 s). New ids get the existing `arrive` animation. Start each FLIP from the card's current on-screen rect, so a second update mid-animation doesn't jump.

- [ ] **Step 4: Add the route and the links** listed under Files.

- [ ] **Step 5: Run tests and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Check it in a browser.** With `npm run dev` and a few cards created through the API: move a card todo → in_progress → done and watch it slide and glow; fire three updates within a second and check it ends in the right column with no leftover `transform`; put `<img src=x onerror="console.log('xss')">` and a `<script>` in a spec artifact and check the panel renders them inert (nothing in the console); tick and untick deployed; filter by project and reload with `?project=`.

- [ ] **Step 7: Commit**

```bash
git add packages/server/src packages/server/test
git commit -m "Board: /hud/board, cards from every project slide between columns; links from HUD, TODOs and dashboard"
```

---

### Task 4: Skill, docs, version, deploy

**Files:**
- Modify: `plugin/skills/spine/SKILL.md` (new "Task cards" section after "TODOs for Felipe"; add cards to the `description` frontmatter)
- Modify: `docs/API.md` (a `## Tasks` section after `## TODOs`; `task_id` on artifacts)
- Modify: `docs/OPERATIONS.md` (a paragraph on the board and the cards)
- Modify: `CLAUDE.md`, `README.md` (link this spec and plan in the doc lists)
- Modify: `plugin/.claude-plugin/plugin.json` (`"version": "0.1.34"`)

- [ ] **Step 1: Write the skill section** with the four rules from the spec's Skill section verbatim in substance: check `spine_tasks` and reuse, else `spine_task_create` before starting a new piece of work (small questions and lookups excepted); attach the spec and plan by path when written and again when changed; `in_progress` when implementation starts, `done` when merged or finished, `deployed: true` only after the deploy ran and was verified; a card is bookkeeping, not permission.

- [ ] **Step 2: Write the docs** (API routes with bodies, the auth rule for no-session PATCH, events; OPERATIONS paragraph; doc links).

- [ ] **Step 3: Bump the version, build, test**

Run: `npm test && npm run typecheck && npm run build`
Expected: PASS; `plugin/dist/` and the plugin zip rebuilt.

- [ ] **Step 4: Commit**

```bash
git add plugin docs CLAUDE.md README.md
git commit -m "Skill: create your task card before starting work; docs; version 0.1.34"
```

- [ ] **Step 5: Deploy** with `./deploy/deploy.sh`, then open `https://spine.btv.pw/hud/board` and check it loads and the migration ran (`GET /tasks` returns `{ tasks: [] }` or the smoke-test cards).
