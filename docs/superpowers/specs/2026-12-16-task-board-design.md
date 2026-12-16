# Task board: a Kanban card for every piece of agent work

## Intent

Felipe wants to see, at a glance and across every project, what each agent is working on, how far along it is, and what has shipped. Every piece of work gets a card before an agent starts it. The card carries a summary, the spec and the development plan (the superpowers spec and plan markdown), a status, and, once done, whether it is deployed. The board is a web page in Spine; when a card changes column it slides there visibly, so a move is never missed.

## Goals

- Agents create their own card before starting a new task, attach the spec and plan when they exist, and move it through **To do → In progress → Done**.
- One board, all projects mixed. Every card has a project label (in the project's `/color`). A project filter narrows it; the links from a project land on the board already filtered.
- A card shows a summary. Clicking the spec or plan chip opens the markdown, rendered.
- Done cards have a **deployed** checkbox.
- Moves animate: the card slides from its old place to its new one and glows briefly on arrival. New cards fade in.

## Non-goals

- Felipe moving cards on the web (dragging between columns). Agents move cards; Felipe only ticks deployed.
- Editing card text on the web.
- Card comments, assignees other than agents, due dates, priorities, swimlanes.
- Hooks that enforce card creation. The rule lives in the skill.

## Anti-goals

- A card treated as permission. A card is the agent's own bookkeeping; it never authorizes work. The proposals-only rule for inbound requests is unchanged.
- Agent-written markdown able to run script on the board (the page is behind the dashboard login). Rendered markdown is always sanitized.
- Cards disappearing when the session that made them ends.

## Approaches

- A. A new `tasks` table with the spec and plan markdown stored on the card itself. One call creates a card; the card always shows the latest text.
- **B. A new `tasks` table whose spec and plan are Spine artifacts, linked by id (picked by Felipe).** Reuses artifact storage and keeps every version; the MCP tools hide the upload-and-link step so it is still one call for the agent.
- C. Extending TODOs. Rejected: TODOs are tasks *for Felipe*, with a different shape and meaning.

## Design

### Model

A card belongs to a project and outlives sessions. New table `tasks`:

| column | notes |
|---|---|
| `id` | short id, like other entities |
| `project_id` | required; the creating agent's project |
| `title` | ≤ 200 chars |
| `summary` | short text, a few lines |
| `status` | `todo` \| `in_progress` \| `done` \| `cancelled` |
| `agent_id` | the agent currently on it; set to the caller on create and whenever an agent moves it to `in_progress` |
| `created_by` | agent id |
| `spec_artifact_id`, `plan_artifact_id` | nullable, point at artifacts |
| `deployed` | 0/1; meaningful only when `done` |
| `deployed_by` | `'human'` or an agent id |
| `created_at`, `updated_at`, `status_changed_at` | ISO strings |

`cancelled` (my call) lets an agent drop a card it made by mistake or that was abandoned; cancelled cards are not shown on the board. Moving a card back from `done` clears `deployed`. When an agent session ends, its cards keep their status and `agent_id`; the board shows the agent as offline. Another agent takes a card over by moving it to `in_progress` (or updating it), which sets `agent_id` to itself.

When an agent moves a card to `in_progress`, the server also sets that agent's `current_task` to the card title (my call: the HUD and siblings then show the same thing).

My calls on the smaller points:

- Only agents in the card's project can update or take over a card.
- Creating or updating a card counts as project activity and lifts a project pause, as TODOs and artifacts do.
- Moving a card to `done` or `cancelled` leaves the agent's `current_task` unchanged.
- Felipe can tick and untick deployed.

Store emits `task.created` and `task.updated` events (payload: task id, title, status, previous status) with the project id, so `/events` drives the board and the HUD event log.

### Spec and plan as artifacts

Artifacts get stored with mime `text/markdown; charset=utf-8`. Replacing a spec stores a new artifact and relinks the card; old artifacts stay (history). The artifact is also tagged with the task id (new nullable `task_id` column on `artifacts`, my call) so a card's past versions can be listed later; the board shows only the linked one.

### API

- `POST /tasks` `{title, summary, status?, spec_artifact_id?, plan_artifact_id?}` → `{task}`. Status defaults to `todo`.
- `GET /tasks?project=&status=` → `{tasks}`; default excludes `cancelled`. Each task view includes the project key, name and color, and the agent's name and online state.
- `GET /tasks/:id` → `{task}`.
- `PATCH /tasks/:id` `{title?, summary?, status?, spec_artifact_id?, plan_artifact_id?, deployed?}` → `{task}`. Unknown artifact ids are a 400. `deployed: true` on a card that isn't `done` is a 400. A call without an `x-spine-session` header is Felipe from the web, like the TODO tick: only `deployed` may change, anything else is a 403. The auth middleware's view-token exception for `PATCH /todos/:id` extends to `PATCH /tasks/:id` without a session, so the wall display can tick deployed too. Card-creating and moving calls require a session.
- Documented in `docs/API.md`.

### MCP tools (`packages/mcp/src/server.ts`, through `SpineClient`)

- `spine_task_create({title, summary, status?, spec_path?, plan_path?})`: reads each local file, uploads it as a markdown artifact, then creates the card. Returns the card and its board URL.
- `spine_task_update({id, status?, title?, summary?, spec_path?, plan_path?, deployed?})`: same upload for any path given, then patches.
- `spine_tasks({status?, project?})`: lists cards, default this project and not cancelled.

### Skill (`plugin/skills/spine/SKILL.md`)

A "Task cards" section:

- Before starting a new piece of work (a feature, a fix, anything with a spec or a plan), check `spine_tasks` for an existing card and use it; otherwise create one. Small one-off questions and lookups don't need a card.
- Attach the spec when it's written and the plan when it's written (`spine_task_update` with the path); update again when either changes.
- `in_progress` when implementation starts; `done` when it's merged or finished; `deployed: true` only after the deploy actually ran and was verified.
- A card is bookkeeping, not permission.

### Board page (`/hud/board`)

New `packages/server/src/board.ts`, same style and pattern as `todos.ts` (HUD_CSS, inline client JS without backslashes or `${}`), fed by `GET /tasks` plus `/events` (`task.created`, `task.updated`, and `agent.*` for online state).

```
 [ALL] [spine] [seer] …                                   ◀ HUD
 TO DO (3)            IN PROGRESS (2)         DONE (5)
┌──────────────────┐ ┌──────────────────┐   ┌──────────────────┐
│[spine] Task board│ │[seer] Export fix │   │[spine] Tab alert │
│ Kanban for agent │ │ CSV export drops │   │ Blink tab when … │
│ work, all …      │ │ … ● spine-53b3   │   │ ☐ deployed       │
│ SPEC  PLAN       │ │ SPEC             │   │ SPEC  PLAN       │
└──────────────────┘ └──────────────────┘   └──────────────────┘
```

- Three columns; on narrow screens they stack. Within a column, most recently changed first.
- Card: project label chip in the project color, title, summary, agent name with an online/offline dot, age, SPEC and PLAN chips when linked. Done cards add the deployed checkbox; ticking it PATCHes `{deployed}` and shows a toast on error, like the TODO buttons.
- Done column shows the 20 most recent by default with a "show all" toggle (my call: keeps the page fast as history grows).
- Project filter chips across the top; the choice is kept in the URL (`?project=<key>`).
- Clicking SPEC or PLAN opens a side panel that fetches `/artifacts/:id/raw` and renders it with `marked`, sanitized by `DOMPurify`, both from a CDN like the fonts. Headings, lists, code, tables.
- **Animation (FLIP):** before re-rendering, record each card's position by id; render; for each card that moved, apply the inverse transform and animate it to its new place (~600 ms, eased). A card whose column changed glows in the destination column's color on arrival. New cards use the existing `arrive` animation. Re-renders triggered by events only; no polling animation.
- Links: a BOARD nav chip on `/hud` and `/hud/todos`, a Board link in the dashboard header, and each project on the dashboard and HUD links to `/hud/board?project=<key>`.

### Tests

`npm test` additions: create/list/get/patch; status transitions set `agent_id`, `status_changed_at` and the agent's `current_task`; leaving `done` clears deployed; deployed on a non-done card is a 400; the dashboard login can change only `deployed`; unknown artifact ids are rejected; cancelled hidden by default; events emitted.

### Ship

Plugin version bump (skill and MCP tools change), `npm run build` with `plugin/dist/` committed, `docs/API.md` and `docs/OPERATIONS.md` updated, this spec and its plan linked from `CLAUDE.md` and the README, then `./deploy/deploy.sh`.

## Left to the builder

- Exact styling and colors per column, glow color, animation timing within reason.
- Id format, index choices, migration mechanics (follow `db.ts`).
- How the task view joins project and agent data.
