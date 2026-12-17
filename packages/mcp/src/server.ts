/**
 * Spine MCP server (stdio). Thin wrapper over the Spine HTTP API, bound to the
 * Claude Code session it runs under (see resolveSessionId).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { z } from 'zod';
import { REQUEST_STATUSES, TASK_STATUSES, SpineClient, SpineError, resolveSessionId } from '@spine/shared';

const MIME: Record<string, string> = {
  '.html': 'text/html', '.htm': 'text/html', '.md': 'text/markdown', '.txt': 'text/plain', '.json': 'application/json',
  '.csv': 'text/csv', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.zip': 'application/zip',
};
const MAX_ARTIFACT_BYTES = 20 * 1024 * 1024;

const server = new McpServer({ name: 'spine', version: '0.1.0' });

function client(): SpineClient {
  const sessionId = resolveSessionId();
  if (!sessionId) {
    throw new Error(
      'Spine cannot tell which Claude Code session this is (no session file from the SessionStart hook and no CLAUDE_CODE_SESSION_ID). ' +
        'Refusing to act rather than guess. Is the spine plugin\'s SessionStart hook enabled?',
    );
  }
  return new SpineClient({ sessionId });
}

/** Upload a local file as an artifact, with its MIME type from the extension. */
function uploadFile(c: SpineClient, path: string, opts: { name?: string; mime?: string; request_id?: string } = {}) {
  const abs = resolve(path);
  const size = statSync(abs).size;
  if (size > MAX_ARTIFACT_BYTES) throw new Error(`file is ${size} bytes; limit is ${MAX_ARTIFACT_BYTES}`);
  return c.putArtifact({
    name: opts.name ?? basename(abs),
    mime: opts.mime ?? MIME[extname(abs).toLowerCase()] ?? 'application/octet-stream',
    content: readFileSync(abs).toString('base64'),
    encoding: 'base64',
    request_id: opts.request_id,
  });
}

/** Upload the spec and plan files given, as the artifact ids a task create or update takes. */
async function uploadDocs(c: SpineClient, paths: { spec_path?: string; plan_path?: string }) {
  const ids: { spec_artifact_id?: string; plan_artifact_id?: string } = {};
  if (paths.spec_path) ids.spec_artifact_id = (await uploadFile(c, paths.spec_path, { mime: 'text/markdown; charset=utf-8' })).artifact.id;
  if (paths.plan_path) ids.plan_artifact_id = (await uploadFile(c, paths.plan_path, { mime: 'text/markdown; charset=utf-8' })).artifact.id;
  return ids;
}

const boardUrl = (c: SpineClient, projectKey: string) => `${c.url}/hud/board?project=${encodeURIComponent(projectKey)}`;

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

async function run(fn: (c: SpineClient) => Promise<unknown>): Promise<ToolResult> {
  try {
    const out = await fn(client());
    return { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }] };
  } catch (err) {
    const detail = err instanceof SpineError ? `${err.message}\n${JSON.stringify(err.body, null, 2)}` : String((err as Error)?.message ?? err);
    return { content: [{ type: 'text', text: `Spine error: ${detail}` }], isError: true };
  }
}

server.tool('spine_whoami', 'Show which Spine agent this session is, its project, and the other live agents in the same project.', {}, () =>
  run(async (c) => {
    // Peek: whoami doesn't show requests, so it mustn't mark them read.
    const inbox = await c.inbox(undefined, { peek: true });
    return { me: inbox.me, siblings: inbox.siblings, dashboard: c.url };
  }),
);

server.tool(
  'spine_list_agents',
  'List live agents across all projects (grouped by project), or in one project. Agents in your own project are marked as siblings.',
  {
    project: z.string().optional().describe('Project id, key (e.g. github.com/owner/repo), remote URL or name'),
    include_offline: z.boolean().optional(),
  },
  ({ project, include_offline }) =>
    run(async (c) => {
      const [{ agents }, { agent: me }] = await Promise.all([c.listAgents({ project, all: include_offline }), c.me()]);
      const grouped: Record<string, unknown[]> = {};
      for (const a of agents) {
        (grouped[a.project_key] ??= []).push({
          id: a.id,
          name: a.session_name,
          status: a.status,
          branch: a.branch,
          cwd: a.cwd,
          host: a.host,
          current_task: a.current_task,
          waiting_reason: a.waiting_reason,
          last_progress: a.last_progress,
          last_seen: a.last_seen,
          relation: a.id === me.id ? 'you' : a.project_id === me.project_id ? 'sibling' : undefined,
        });
      }
      return grouped;
    }),
);

server.tool(
  'spine_progress',
  'Post a progress update at a meaningful milestone (not every step). Visible to Felipe on the dashboard and to other agents.',
  { message: z.string().min(1) },
  ({ message }) => run((c) => c.progress(message)),
);

server.tool(
  'spine_set_task',
  'Set (or clear with null) the one-line description of what this agent is working on, so siblings and Felipe can see it.',
  { task: z.string().nullable() },
  ({ task }) => run(async (c) => (await c.patchSelf({ current_task: task })).agent),
);

server.tool(
  'spine_wait_on_user',
  'Mark this agent as blocked waiting on Felipe, with a reason (e.g. "needs decision on schema"). Cleared automatically on his next prompt.',
  { reason: z.string().min(1) },
  ({ reason }) => run(async (c) => (await c.patchSelf({ waiting: reason })).agent),
);

server.tool(
  'spine_pause',
  'Pause a project at Felipe\'s request (/spine:pause): it shows gray on the dashboard and HUD and drops out of ' +
    '"waiting on you". Any later activity in the project (a prompt, a new session, progress, a request) un-pauses it.',
  { project: z.string().optional().describe('Project id, key, remote URL or name. Defaults to this session\'s project') },
  ({ project }) => run(async (c) => (await c.pauseProject(project)).project),
);

server.tool(
  'spine_delegate',
  'Send a request to another agent or project. It arrives as a PROPOSAL: the receiving session will not act on it without ' +
    'Felipe\'s explicit go there. Only call this after Felipe approved the target and full text in this session. ' +
    'Never delegate something this session was denied, or anything that sends outward or touches a read-only project.',
  {
    to: z.string().describe('Agent id (one session), or a project: id, key like github.com/owner/repo, remote URL, path, or name'),
    what: z.string().min(1).describe('One-line imperative'),
    why: z.string().optional().describe('Context the target does not have'),
    done: z.string().optional().describe('What the target should produce, so it knows when it is finished'),
  },
  (args) => run(async (c) => (await c.delegate(args)).request),
);

server.tool(
  'spine_inbox',
  'Show open requests addressed to you or your project, responses to requests you sent, and sibling agents.',
  { scope: z.enum(['inbound', 'outbound']).optional().describe('inbound (default): requests for you; outbound: requests you sent, with responses') },
  ({ scope }) =>
    run(async (c) => {
      if (scope === 'outbound') return (await c.listRequests({ scope: 'outbound' })).requests;
      const inbox = await c.inbox();
      return { requests: inbox.requests, responses: inbox.responses, siblings: inbox.siblings.map((s) => ({ id: s.id, name: s.session_name, branch: s.branch, status: s.status, current_task: s.current_task })) };
    }),
);

server.tool(
  'spine_todo',
  'Mint a TODO for Felipe: a task only he can do (a decision, a login or signup, a payment, a physical action, credentials, ' +
    'an approval outside this session). It shows on his HUD until he marks it done, and you are told when he does. ' +
    'Do not use it for work you can do yourself, or to ask a question while he is here in this session: just ask. ' +
    'Check spine_todos first so you do not mint a duplicate.',
  {
    title: z.string().min(1).max(200).describe('Imperative, specific: "Approve the Vercel team invite for primevital"'),
    why: z.string().min(1).describe('Why it matters and what is blocked until it is done'),
    goal: z.string().min(1).describe('The end state that counts as done'),
    steps: z.array(z.string().min(1)).min(1).max(30).describe('Concrete steps in order: exact URLs, commands, values, where to click'),
  },
  (args) => run(async (c) => (await c.createTodo(args)).todo),
);

server.tool(
  'spine_todos',
  'List TODOs for Felipe. Defaults to the open ones you created; pass all_agents to see every agent\'s.',
  {
    status: z.enum(['open', 'done', 'cancelled', 'all']).optional(),
    all_agents: z.boolean().optional(),
  },
  ({ status, all_agents }) =>
    run(async (c) => {
      const me = all_agents ? undefined : (await c.me()).agent.id;
      return (await c.listTodos({ status: status ?? 'open', agent: me })).todos;
    }),
);

server.tool(
  'spine_todo_cancel',
  'Cancel a TODO you created that is no longer needed (e.g. you found another way). Only Felipe marks TODOs done.',
  { todo_id: z.string() },
  ({ todo_id }) => run(async (c) => (await c.setTodoStatus(todo_id, 'cancelled')).todo),
);

server.tool(
  'spine_request_status',
  'Change a request\'s status. accepted / in_progress / done / declined are for the recipient; cancelled is for the sender. ' +
    'Set "accepted" ONLY after Felipe explicitly approved taking this request on in this session; accepting a project request claims it.',
  { request_id: z.string(), status: z.enum(REQUEST_STATUSES).exclude(['proposed']) },
  ({ request_id, status }) => run(async (c) => (await c.setRequestStatus(request_id, status)).request),
);

server.tool(
  'spine_respond',
  'Reply to a request (as the recipient with results, or as the sender with clarification). Attach artifacts by id.',
  { request_id: z.string(), body: z.string().min(1), artifact_ids: z.array(z.string()).optional() },
  ({ request_id, body, artifact_ids }) => run(async (c) => (await c.respond(request_id, body, artifact_ids ?? [])).response),
);

server.tool(
  'spine_task_create',
  'Create your Kanban card before starting a new piece of work (a feature, a fix, anything with a spec or plan). ' +
    'Check spine_tasks first and reuse an existing card. Attach the spec and plan markdown files by path. ' +
    'A card is bookkeeping, never permission. Returns the card and the board URL.',
  {
    title: z.string().describe('Short name of the work'),
    summary: z.string().describe('A few lines: what it is and why, for Felipe scanning the board'),
    status: z.enum(['todo', 'in_progress']).optional().describe('Default todo; in_progress if you are starting now'),
    spec_path: z.string().optional().describe('Local markdown file with the spec, e.g. docs/superpowers/specs/....md'),
    plan_path: z.string().optional().describe('Local markdown file with the development plan'),
    linear_issue: z.string().optional().describe('The Linear issue this work tracks, by its code, e.g. LL-12313 (not a URL)'),
  },
  ({ title, summary, status, spec_path, plan_path, linear_issue }) =>
    run(async (c) => {
      const { task } = await c.createTask({ title, summary, status, linear_issue, ...(await uploadDocs(c, { spec_path, plan_path })) });
      return { task, board_url: boardUrl(c, task.project_key) };
    }),
);

server.tool(
  'spine_task_update',
  'Update one of your project\'s task cards. Move it: in_progress when implementation starts (that makes it yours), ' +
    'done when merged or finished, cancelled if dropped. While in_progress, set phase: "validation" when the work is built and being validated ' +
    '(phase: null to go back to working); leaving in_progress clears it. Set deployed: true only after the deploy actually ran and was verified. ' +
    'Pass spec_path / plan_path again after editing those files so the card shows the new version.',
  {
    id: z.string(),
    status: z.enum(TASK_STATUSES).optional(),
    title: z.string().optional(),
    summary: z.string().optional(),
    spec_path: z.string().optional(),
    plan_path: z.string().optional(),
    deployed: z.boolean().optional(),
    linear_issue: z.string().nullable().optional().describe('Linear issue code, e.g. LL-12313; null clears it'),
    phase: z.enum(['validation']).nullable().optional().describe('validation while the built work is being validated; null for working'),
  },
  ({ id, spec_path, plan_path, ...patch }) =>
    run(async (c) => (await c.updateTask(id, { ...patch, ...(await uploadDocs(c, { spec_path, plan_path })) })).task),
);

server.tool(
  'spine_tasks',
  'List task cards. Defaults to this project\'s cards that are not cancelled; check it before creating a card.',
  {
    status: z.enum([...TASK_STATUSES, 'all']).optional(),
    all_projects: z.boolean().optional(),
  },
  ({ status, all_projects }) =>
    run(async (c) => {
      const project = all_projects ? undefined : (await c.me()).agent.project_key;
      return (await c.listTasks({ status, project })).tasks;
    }),
);

server.tool(
  'spine_put_artifact',
  'Store an artifact in Spine: either a local file (path) or inline HTML/text (name + content). Returns its id and URL.',
  {
    path: z.string().optional().describe('Local file to upload'),
    name: z.string().optional().describe('Artifact name; required with content'),
    content: z.string().optional().describe('Inline content, e.g. an HTML page'),
    mime: z.string().optional().describe('Defaults from the file extension, or text/html for inline content'),
    request_id: z.string().optional().describe('Link the artifact to a request'),
  },
  ({ path, name, content, mime, request_id }) =>
    run(async (c) => {
      if (path) return uploadFile(c, path, { name, mime, request_id });
      if (content === undefined || !name) throw new Error('pass either path, or name + content');
      return c.putArtifact({ name, content, mime: mime ?? 'text/html', request_id });
    }),
);

server.tool(
  'spine_get_artifact',
  'Fetch an artifact\'s metadata and, for text types, its content.',
  { artifact_id: z.string() },
  ({ artifact_id }) =>
    run(async (c) => {
      const meta = await c.getArtifact(artifact_id);
      const isText = /^(text\/|application\/(json|xml)|image\/svg)/.test(meta.artifact.mime);
      if (!isText) return meta;
      const { bytes } = await c.getArtifactContent(artifact_id);
      return { ...meta, content: bytes.toString('utf8') };
    }),
);

server.tool(
  'spine_list_artifacts',
  'List artifacts, optionally filtered by agent, request or project.',
  { agent: z.string().optional(), request: z.string().optional(), project: z.string().optional() },
  (filter) => run(async (c) => (await c.listArtifacts(filter)).artifacts),
);

await server.connect(new StdioServerTransport());
