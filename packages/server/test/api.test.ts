import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpineClient, SpineError, isHeadless, normalizeRemote } from '@spine/shared';
import { openDb } from '../src/db.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/app.js';

const TOKEN = 'test-token';
const VIEW = 'view-token';
let dir: string;
let store: Store;
let app: ReturnType<typeof createApp>;

function client(sessionId: string | null = null, token: string | null = TOKEN) {
  return new SpineClient({
    url: 'http://spine.test',
    token,
    sessionId,
    fetch: ((input: string, init?: RequestInit) => app.request(input, init)) as typeof fetch,
  });
}

async function agent(id: string, opts: { cwd?: string; remote?: string | null; name?: string; branch?: string } = {}) {
  const c = client(id);
  await c.register({
    session_id: id,
    host: 'mac',
    cwd: opts.cwd ?? '/Users/f/git/spine',
    git_remote: opts.remote === undefined ? 'git@github.com:fsaint/spine.git' : opts.remote,
    git_toplevel: opts.cwd ?? '/Users/f/git/spine',
    branch: opts.branch ?? 'main',
    session_name: opts.name ?? id,
    kind: 'claude-code',
  });
  return c;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spine-test-'));
  store = new Store(openDb(':memory:'), dir);
  app = createApp(store, { token: TOKEN, viewToken: VIEW, publicUrl: 'https://spine.example', pluginZip: Buffer.from('PK-fake-zip') });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('normalizeRemote', () => {
  it('maps ssh and https forms to one key', () => {
    expect(normalizeRemote('git@github.com:fsaint/Spine.git')).toBe('github.com/fsaint/spine');
    expect(normalizeRemote('https://github.com/fsaint/spine.git')).toBe('github.com/fsaint/spine');
    expect(normalizeRemote('ssh://git@github.com:22/fsaint/spine')).toBe('github.com/fsaint/spine');
    expect(normalizeRemote('https://user:pw@github.com/fsaint/spine/')).toBe('github.com/fsaint/spine');
    expect(normalizeRemote('')).toBeNull();
  });
});

describe('auth', () => {
  it('rejects missing or wrong tokens', async () => {
    await expect(client(null, null).listAgents()).rejects.toMatchObject({ status: 401 });
    await expect(client(null, 'nope').listAgents()).rejects.toMatchObject({ status: 401 });
    expect((await client().listAgents()).agents).toEqual([]);
  });
  it('shows a sign-in page to browsers and accepts the token by form', async () => {
    const page = await app.request('/', { headers: { accept: 'text/html' } });
    expect(page.status).toBe(401);
    expect(await page.text()).toContain('action="/login"');

    const bad = await app.request('/login', { method: 'POST', body: new URLSearchParams({ token: 'nope' }) });
    expect(bad.status).toBe(401);

    const ok = await app.request('/login', { method: 'POST', body: new URLSearchParams({ token: TOKEN }) });
    expect(ok.status).toBe(303);
    const cookie = ok.headers.get('set-cookie')!;
    expect(cookie).toContain('SameSite=Lax');
    const dash = await app.request('/', { headers: { accept: 'text/html', cookie: cookie.split(';')[0]! } });
    expect(dash.status).toBe(200);

    const link = await app.request(`/?token=${TOKEN}`, { headers: { accept: 'text/html' } });
    expect(link.status).toBe(303);
    expect(link.headers.get('location')).toBe('/');
  });

  it('lets the view token read but never write', async () => {
    await agent('a1');
    const hud = await app.request('/hud', { headers: { authorization: `Bearer ${VIEW}` } });
    expect(hud.status).toBe(200);
    expect(await hud.text()).toContain('Spine HUD');
    expect((await client(null, VIEW).listAgents()).agents).toHaveLength(1);
    const snap = await app.request('/api/snapshot', { headers: { authorization: `Bearer ${VIEW}` } });
    expect(snap.status).toBe(200);
    await expect(client('a1', VIEW).progress('x')).rejects.toMatchObject({ status: 403 });
    await expect(client('a1', VIEW).patchSelf({ waiting: 'x' })).rejects.toMatchObject({ status: 403 });

    const login = await app.request('/login', { method: 'POST', body: new URLSearchParams({ token: VIEW }) });
    expect(login.status).toBe(303);
    expect(login.headers.get('location')).toBe('/hud');
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const post = await app.request('/progress', { method: 'POST', headers: { cookie, 'x-spine-session': 'a1' }, body: '{"message":"x"}' });
    expect(post.status).toBe(403);
  });

  it('requires a registered session for self routes', async () => {
    await expect(client(null).progress('x')).rejects.toMatchObject({ status: 401 });
    await expect(client('ghost').progress('x')).rejects.toMatchObject({ status: 404 });
  });
});

describe('plugin distribution', () => {
  it('serves the marketplace, zip and install prompt without a token', async () => {
    const m = await (await app.request('/plugin/marketplace.json')).json();
    expect(m.plugins[0].name).toBe('spine');
    expect(m.plugins[0].source).toMatchObject({ source: 'archive' });
    expect(m.plugins[0].source.sha256).toMatch(/^[0-9a-f]{64}$/);
    // hashed URL, so a CDN never serves a stale zip under a new hash
    expect(m.plugins[0].source.url).toBe(`https://spine.example/plugin/spine-${m.plugins[0].source.sha256.slice(0, 16)}.zip`);
    const hashed = await app.request(new URL(m.plugins[0].source.url).pathname);
    expect(hashed.status).toBe(200);
    expect(hashed.headers.get('cache-control')).toBe('no-store');
    expect((await app.request('/plugin/spine-0000000000000000.zip')).status).toBe(404);

    const zip = await app.request('/plugin/spine.zip');
    expect(zip.status).toBe(200);
    expect(Buffer.from(await zip.arrayBuffer()).toString()).toBe('PK-fake-zip');

    const prompt = await (await app.request('/install.txt')).text();
    expect(prompt).toContain('claude plugin marketplace add https://spine.example/plugin/marketplace.json');
    expect(prompt).not.toContain(TOKEN);
    expect((await app.request('/install')).status).toBe(200);
  });
});

describe('registration and projects', () => {
  it('groups two agents in the same path, and a worktree, into one project', async () => {
    const a = await agent('s-a');
    await agent('s-b');
    await agent('s-wt', { cwd: '/Users/f/git/spine/.claude/worktrees/x', branch: 'feature' });
    const { projects } = await a.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]!.key).toBe('github.com/fsaint/spine');
    expect(projects[0]!.live_agents).toBe(3);

    const inbox = await a.inbox();
    expect(inbox.me.id).toBe('s-a');
    expect(inbox.siblings.map((s) => s.id).sort()).toEqual(['s-b', 's-wt']);
  });

  it('falls back to host:path when there is no remote', async () => {
    const a = await agent('s-a', { cwd: '/tmp/scratch', remote: null });
    expect((await a.me()).project.key).toBe('mac:/tmp/scratch');
  });

  it('tracks waiting on the user and clears it', async () => {
    const a = await agent('s-a');
    await a.patchSelf({ waiting: 'permission prompt' });
    const first = (await a.me()).agent;
    expect(first.status).toBe('waiting');
    await a.patchSelf({ waiting: 'turn finished' });
    const second = (await a.me()).agent;
    expect(second.waiting_since).toBe(first.waiting_since);
    expect(second.waiting_reason).toBe('turn finished');
    await a.patchSelf({ waiting: null });
    expect((await a.me()).agent.status).toBe('online');
  });

  it('keep_reason preserves a specific waiting reason over the generic Stop one', async () => {
    const a = await agent('s-a');
    await a.patchSelf({ waiting: 'turn finished', keep_reason: true });
    expect((await a.me()).agent.waiting_reason).toBe('turn finished');
    await a.patchSelf({ waiting: null });
    await a.patchSelf({ waiting: 'need a schema decision' });
    await a.patchSelf({ waiting: 'turn finished', keep_reason: true });
    expect((await a.me()).agent.waiting_reason).toBe('need a schema decision');
  });

  it('tracks waiting on its own subagents apart from waiting on the user', async () => {
    const a = await agent('s-a');
    await a.patchSelf({ waiting: 'turn finished' });
    await a.patchSelf({ delegating: 'waiting on 2 subagents' });
    const d = (await a.me()).agent;
    expect(d.status).toBe('delegating');
    expect(d.waiting_reason).toBe('waiting on 2 subagents');
    await a.patchSelf({ delegating: 'waiting on 1 subagent' });
    const d2 = (await a.me()).agent;
    expect(d2.waiting_since).toBe(d.waiting_since);
    expect(d2.waiting_reason).toBe('waiting on 1 subagent');
    // keep_reason never keeps a delegating reason: once it's Felipe's turn, say what the turn asks.
    await a.patchSelf({ waiting: 'Asks: ship it?', keep_reason: true });
    expect((await a.me()).agent).toMatchObject({ status: 'waiting', waiting_reason: 'Asks: ship it?' });
    // delegating: null only clears delegating, never a real wait.
    await a.patchSelf({ delegating: null });
    expect((await a.me()).agent.status).toBe('waiting');
    await a.patchSelf({ delegating: 'waiting on 1 subagent' });
    await a.patchSelf({ waiting: null });
    expect((await a.me()).agent).toMatchObject({ status: 'online', waiting_reason: null, waiting_since: null });
  });

  it('reports sibling joins and leaves after the cursor', async () => {
    const a = await agent('s-a');
    const { cursor } = await a.inbox();
    const b = await agent('s-b');
    await b.end();
    const delta = await a.inbox(cursor);
    expect(delta.sibling_events.map((e) => e.type)).toEqual(['agent.registered', 'agent.ended']);
    expect(delta.siblings).toEqual([]);
  });
});

describe('headless', () => {
  it('detects unattended runs from the Claude Code environment', () => {
    expect(isHeadless({ CLAUDE_CODE_SESSION_ATTENDED: '0', CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' })).toBe(true);
    expect(isHeadless({ CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' })).toBe(true);
    expect(isHeadless({ CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' })).toBe(false);
    expect(isHeadless({})).toBe(false);
  });
  it('records the kind and exposes it to the HUD', async () => {
    await client('h1').register({ session_id: 'h1', host: 'mac', cwd: '/x/health', kind: 'claude-code-headless' });
    expect(store.snapshot().directory).toMatchObject([{ id: 'h1', kind: 'claude-code-headless' }]);
    const ev = store.db.prepare(`SELECT payload FROM events WHERE type = 'agent.registered'`).get() as { payload: string };
    expect(JSON.parse(ev.payload).kind).toBe('claude-code-headless');
  });
});

describe('todos', () => {
  const todo = { title: 'Approve the Vercel invite', why: 'Deploys are blocked', goal: 'Agent can deploy', steps: ['Open https://vercel.com/teams', 'Click Accept'] };

  it('agents mint TODOs; only Felipe marks them done, and the creator hears about it', async () => {
    const a = await agent('a1');
    const b = await agent('b1');
    const { todo: t } = await a.createTodo(todo);
    expect(t).toMatchObject({ status: 'open', agent_id: 'a1', project_name: 'spine', agent_name: 'a1', steps: todo.steps });
    expect(store.snapshot().todos).toHaveLength(1);

    const cursor = (await a.inbox()).cursor;
    await expect(a.setTodoStatus(t.id, 'done')).rejects.toMatchObject({ status: 403 });
    await expect(b.setTodoStatus(t.id, 'cancelled')).rejects.toMatchObject({ status: 403 });

    // Felipe, from /hud/todos: no session header
    const res = await app.request(`/todos/${t.id}`, {
      method: 'PATCH', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: '{"status":"done"}',
    });
    expect(res.status).toBe(200);
    expect((await res.json()).todo).toMatchObject({ status: 'done', updated_by: 'human' });
    expect(store.snapshot().todos_done_24h).toBe(1);

    const inbox = await a.inbox(cursor);
    expect(inbox.todos).toMatchObject([{ id: t.id, status: 'done' }]);
    expect((await b.inbox(cursor)).todos).toEqual([]);
    expect((await a.listTodos({ status: 'all' })).todos).toHaveLength(1);
  });

  it('lets the creator cancel, and the view token tick but nothing else', async () => {
    const a = await agent('a1');
    const { todo: t } = await a.createTodo(todo);
    const view = (method: string, path: string, body?: string) =>
      app.request(path, { method, headers: { authorization: `Bearer ${VIEW}`, 'content-type': 'application/json' }, body });
    expect((await view('PATCH', `/todos/${t.id}`, '{"status":"done"}')).status).toBe(200);
    expect((await view('PATCH', `/todos/${t.id}`, '{"status":"open"}')).status).toBe(200);
    expect((await view('POST', '/todos', JSON.stringify(todo))).status).toBe(403);
    expect((await view('PATCH', `/todos/${t.id}`, '{"status":"cancelled"}')).status).toBe(400);
    expect((await a.setTodoStatus(t.id, 'cancelled')).todo.status).toBe('cancelled');
    await expect(client(null).createTodo(todo)).rejects.toMatchObject({ status: 401 });
    await expect(a.createTodo({ ...todo, steps: [] })).rejects.toMatchObject({ status: 400 });
  });

  it('serves the TODO page', async () => {
    const page = await app.request('/hud/todos', { headers: { authorization: `Bearer ${VIEW}` } });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('OPERATOR TASK QUEUE');
  });
});

describe('rename', () => {
  it('updates the name from /rename and emits agent.renamed once', async () => {
    const a = await agent('a1', { name: 'spine@main' });
    await a.patchSelf({ waiting: null, session_name: 'HUD work' });
    await a.patchSelf({ waiting: null, session_name: 'HUD work' });
    expect((await a.me()).agent.session_name).toBe('HUD work');
    const evs = store.db.prepare(`SELECT payload FROM events WHERE type = 'agent.renamed'`).all() as { payload: string }[];
    expect(evs.map((e) => JSON.parse(e.payload))).toEqual([{ from: 'spine@main', to: 'HUD work' }]);
    await expect(a.patchSelf({ session_name: '   ' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('objective', () => {
  it('sets the objective, keeps it across a re-register, and clears it with empty or null', async () => {
    const a = await agent('o1');
    expect((await a.me()).agent.objective).toBeNull();
    await a.patchSelf({ objective: '  Wake: design the guards  ' });
    expect((await a.me()).agent.objective).toBe('Wake: design the guards');
    // A resumed session registers again; the objective stays.
    await a.register({ session_id: 'o1', host: 'mac', cwd: '/x', kind: 'claude-code' });
    expect((await a.me()).agent.objective).toBe('Wake: design the guards');
    await a.patchSelf({ objective: '' });
    expect((await a.me()).agent.objective).toBeNull();
    await a.patchSelf({ objective: 'again' });
    await a.patchSelf({ objective: null });
    expect((await a.me()).agent.objective).toBeNull();
    await expect(a.patchSelf({ objective: 'x'.repeat(201) })).rejects.toMatchObject({ status: 400 });
  });
});

describe('terminal', () => {
  it('records the terminal app and tab, and emits agent.moved only when it changes', async () => {
    const c = client('t1');
    await c.register({ session_id: 't1', host: 'mac', cwd: '/x', kind: 'claude-code',
      terminal: { app: 'Warp', tab: 'tab 4', url: 'warp://session/1b973782f8154a2f8bbcd8818f525f11' } });
    expect((await c.me()).agent).toMatchObject({ terminal_app: 'Warp', terminal_tab: 'tab 4' });
    await c.patchSelf({ waiting: 'x', terminal: { app: 'Warp', tab: 'tab 4', url: 'warp://session/1b973782f8154a2f8bbcd8818f525f11' } });
    await c.patchSelf({ waiting: 'x', terminal: { app: 'Warp', tab: 'tab 2', url: 'warp://session/1b973782f8154a2f8bbcd8818f525f11' } });
    expect((await c.me()).agent.terminal_tab).toBe('tab 2');
    const moved = store.db.prepare(`SELECT payload FROM events WHERE type = 'agent.moved'`).all() as { payload: string }[];
    expect(moved.map((e) => JSON.parse(e.payload))).toEqual([{ app: 'Warp', tab: 'tab 2' }]);
  });

  it('only accepts warp:// links, since the HUD renders them as links', async () => {
    const c = await agent('t2');
    await expect(c.patchSelf({ terminal: { app: 'Warp', url: 'javascript:alert(1)' } })).rejects.toMatchObject({ status: 400 });
  });
});

describe('requests', () => {
  it('tracks read receipts: unread until delivered, peek does not count', async () => {
    const a = await agent('a1');
    const b = await agent('b1', { remote: 'git@github.com:fsaint/helm.git', cwd: '/x/helm', name: 'helm@main' });
    const { request } = await a.delegate({ to: 'b1', what: 'do x', why: 'y', done: 'z' });
    const unread = () => store.listRequests(null, { scope: 'all' }).find((r) => r.id === request.id)!;
    expect(unread().reads).toEqual([]);

    await b.inbox(undefined, { peek: true });
    expect(unread().reads).toEqual([]);

    await b.inbox();
    expect(unread().reads).toMatchObject([{ agent_id: 'b1', via: 'inbox' }]);
    await b.inbox(); // idempotent
    expect(unread().reads).toHaveLength(1);

    const { response } = await b.respond(request.id, 'done', []);
    expect(unread().responses[0]!.reads).toEqual([]);
    await a.inbox();
    expect(unread().responses[0]!.reads).toMatchObject([{ agent_id: 'a1', via: 'inbox' }]);

    const snap = store.snapshot();
    expect(snap.directory.map((d) => d.id).sort()).toEqual(['a1', 'b1']);
    const types = store.db.prepare(`SELECT payload FROM events WHERE type = 'message.read'`).all() as { payload: string }[];
    expect(types.map((t) => JSON.parse(t.payload))).toEqual([
      { kind: 'request', ids: [request.id], via: 'inbox' },
      { kind: 'response', ids: [response.id], via: 'inbox' },
    ]);
  });

  it('marks a request read when the recipient accepts or opens it', async () => {
    const a = await agent('a1');
    await agent('b1', { remote: 'git@github.com:fsaint/helm.git', cwd: '/x/helm' });
    const b2 = await agent('b2', { remote: 'git@github.com:fsaint/helm.git', cwd: '/x/helm' });
    const { request } = await a.delegate({ to: 'github.com/fsaint/helm', what: 'x', why: '', done: '' });
    await b2.setRequestStatus(request.id, 'accepted');
    const r = store.listRequests(null, { scope: 'all' })[0]!;
    expect(r.reads).toMatchObject([{ agent_id: 'b2', via: 'status' }]);
    // the sender opening its own request is not a read
    await app.request(`/requests/${request.id}`, { headers: { authorization: `Bearer ${TOKEN}`, 'x-spine-session': 'a1' } });
    expect(store.listRequests(null, { scope: 'all' })[0]!.reads).toHaveLength(1);
  });

  it('delegates to an agent, responds, and the sender sees the response in its inbox', async () => {
    const a = await agent('s-a');
    const b = await agent('s-b', { cwd: '/Users/f/git/other', remote: 'git@github.com:fsaint/other.git' });
    const { cursor } = await a.inbox();

    const { request } = await a.delegate({ to: 's-b', what: 'Run tests', why: 'pre-merge', done: 'pass/fail' });
    expect(request.status).toBe('proposed');
    expect(request.to_agent).toBe('s-b');

    const bInbox = await b.inbox();
    expect(bInbox.requests.map((r) => r.id)).toEqual([request.id]);

    await b.setRequestStatus(request.id, 'accepted');
    await b.respond(request.id, 'all green');
    await b.setRequestStatus(request.id, 'done');

    const aDelta = await a.inbox(cursor);
    expect(aDelta.responses.map((r) => r.body)).toEqual(['all green']);
    expect(aDelta.responses[0]!.request_what).toBe('Run tests');
    expect((await b.inbox()).requests).toEqual([]);
  });

  it('project-addressed requests are visible to all siblings until one claims them', async () => {
    const sender = await agent('s-x', { cwd: '/Users/f/git/other', remote: 'git@github.com:fsaint/other.git' });
    const a = await agent('s-a');
    const b = await agent('s-b');

    const { request } = await sender.delegate({ to: 'github.com/fsaint/spine', what: 'Fix lint' });
    expect(request.to_agent).toBeNull();
    expect((await a.inbox()).requests).toHaveLength(1);
    expect((await b.inbox()).requests).toHaveLength(1);

    await a.setRequestStatus(request.id, 'accepted');
    expect((await a.inbox()).requests).toHaveLength(1);
    expect((await b.inbox()).requests).toHaveLength(0);
    await expect(b.setRequestStatus(request.id, 'in_progress')).rejects.toMatchObject({ status: 409 });
  });

  it('resolves projects by name and remote url, and reports ambiguity', async () => {
    const sender = await agent('s-x', { cwd: '/tmp/x', remote: null });
    await agent('s-a');
    expect((await sender.delegate({ to: 'spine', what: 'a' })).request.to_agent).toBeNull();
    expect((await sender.delegate({ to: 'https://github.com/fsaint/spine', what: 'b' })).request.to_agent).toBeNull();

    await agent('s-c', { cwd: '/Users/f/git/spine2', remote: 'git@gitlab.com:someone/spine.git' });
    const err = await sender.delegate({ to: 'spine', what: 'c' }).catch((e) => e);
    expect(err).toBeInstanceOf(SpineError);
    expect(err.status).toBe(409);
    expect(err.body.candidates).toHaveLength(2);
  });

  it('releases an ended agent’s requests back to the project as proposed', async () => {
    const sender = await agent('s-x', { cwd: '/tmp/x', remote: null });
    const a = await agent('s-a');
    const b = await agent('s-b');
    const { request } = await sender.delegate({ to: 's-a', what: 'Refactor' });
    await a.setRequestStatus(request.id, 'accepted');
    expect((await b.inbox()).requests).toHaveLength(0);

    expect((await a.end()).released).toBe(1);
    const bInbox = await b.inbox();
    expect(bInbox.requests).toHaveLength(1);
    expect(bInbox.requests[0]).toMatchObject({ status: 'proposed', to_agent: null, claimed_by: null });
  });

  it('only the sender may cancel; only recipients may accept', async () => {
    const sender = await agent('s-x', { cwd: '/tmp/x', remote: null });
    const a = await agent('s-a');
    const { request } = await sender.delegate({ to: 's-a', what: 'Do it' });
    await expect(sender.setRequestStatus(request.id, 'accepted')).rejects.toMatchObject({ status: 403 });
    await expect(a.setRequestStatus(request.id, 'cancelled')).rejects.toMatchObject({ status: 403 });
    await sender.setRequestStatus(request.id, 'cancelled');
    await expect(a.setRequestStatus(request.id, 'accepted')).rejects.toMatchObject({ status: 409 });
  });

  it('inbox since-cursor only returns changed requests', async () => {
    const sender = await agent('s-x', { cwd: '/tmp/x', remote: null });
    const a = await agent('s-a');
    await sender.delegate({ to: 's-a', what: 'one' });
    const { cursor } = await a.inbox();
    expect((await a.inbox(cursor)).requests).toEqual([]);
    await sender.delegate({ to: 's-a', what: 'two' });
    expect((await a.inbox(cursor)).requests.map((r) => r.what)).toEqual(['two']);
  });

  it('refuses delegating to self or to an offline agent', async () => {
    const a = await agent('s-a');
    const b = await agent('s-b');
    await expect(a.delegate({ to: 's-a', what: 'x' })).rejects.toMatchObject({ status: 400 });
    await b.end();
    await expect(a.delegate({ to: 's-b', what: 'x' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('artifacts', () => {
  it('stores HTML and files, links them to responses, and serves raw bytes sandboxed', async () => {
    const sender = await agent('s-x', { cwd: '/tmp/x', remote: null });
    const a = await agent('s-a');
    const { request } = await sender.delegate({ to: 's-a', what: 'Report' });

    const html = await a.putArtifact({ name: 'report.html', content: '<h1>Hi</h1>' });
    const png = await a.putArtifact({
      name: 'dot.png',
      mime: 'image/png',
      content: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'),
      encoding: 'base64',
    });
    expect(html.url).toBe(`https://spine.example/artifacts/${html.artifact.id}/raw`);

    await a.respond(request.id, 'see report', [html.artifact.id]);
    expect((await a.listArtifacts({ request: request.id })).artifacts.map((x) => x.id)).toEqual([html.artifact.id]);

    const res = await app.request(`/artifacts/${html.artifact.id}/raw`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    expect(await res.text()).toBe('<h1>Hi</h1>');

    const raw = await a.getArtifactContent(png.artifact.id);
    expect([...raw.bytes]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    await expect(a.respond(request.id, 'bad', ['art_nope'])).rejects.toMatchObject({ status: 400 });
  });
});

describe('pause', () => {
  it('grays a project until its next activity; a turn ending is not activity', async () => {
    const a = await agent('s-a');
    const other = await agent('s-x', { cwd: '/tmp/x', remote: null });
    const paused = (key = 'github.com/fsaint/spine') =>
      store.listProjects().find((p) => p.key === key)!.paused_at;

    expect((await a.pauseProject()).project.paused_at).toBeTruthy();
    // The Stop hook of the pausing turn, and notifications, set waiting: still paused.
    await a.patchSelf({ waiting: 'turn finished', keep_reason: true });
    expect(paused()).toBeTruthy();

    // A prompt clears waiting: resumed.
    await a.patchSelf({ waiting: null });
    expect(paused()).toBeNull();

    // Another session can pause it by name; a new session in it resumes it.
    await other.pauseProject('spine');
    expect(paused()).toBeTruthy();
    await agent('s-b');
    expect(paused()).toBeNull();

    // A request into a paused project resumes it, and both events reach the log.
    await a.pauseProject();
    await other.delegate({ to: 'github.com/fsaint/spine', what: 'look' });
    expect(paused()).toBeNull();
    const types = (store.db.prepare(`SELECT type FROM events WHERE type LIKE 'project.%'`).all() as { type: string }[]).map((r) => r.type);
    expect(types.filter((t) => t === 'project.paused')).toHaveLength(3);
    expect(types.filter((t) => t === 'project.resumed')).toHaveLength(3);

    await expect(a.pauseProject('nope')).rejects.toMatchObject({ status: 404 });
  });
});

describe('color', () => {
  it('a /color from any session colors the project; default clears it; only a change is logged', async () => {
    const a = await agent('s-a');
    const b = await agent('s-b');
    const color = () => store.listProjects().find((p) => p.key === 'github.com/fsaint/spine')!.color;
    expect(color()).toBeNull();

    await a.patchSelf({ color: 'red' });
    expect(color()).toBe('red');
    await b.patchSelf({ color: 'red' });
    await b.patchSelf({ color: 'blue' });
    expect(color()).toBe('blue');
    expect(store.snapshot().projects.find((p) => p.key === 'github.com/fsaint/spine')!.color).toBe('blue');

    await a.patchSelf({ color: 'default' });
    expect(color()).toBeNull();
    const logged = store.db.prepare(`SELECT payload FROM events WHERE type = 'project.colored'`).all() as { payload: string }[];
    expect(logged.map((r) => JSON.parse(r.payload).color)).toEqual(['red', 'blue', null]);

    await expect(a.patchSelf({ color: 'chartreuse' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('stale sweep', () => {
  it('marks agents offline after the stale window', async () => {
    await agent('s-a');
    store.db.prepare(`UPDATE agents SET last_seen = '2000-01-01T00:00:00.000Z'`).run();
    expect(store.sweepStale(12)).toBe(1);
    expect(store.agentView('s-a')!.status).toBe('offline');
  });
});

describe('usage', () => {
  const B = Math.floor(Date.now() / 10_000);
  const DAY = 8640; // buckets per day

  it('same bucket from two reporters counts once', async () => {
    const a1 = await agent('a1');
    const a2 = await agent('a2', { cwd: '/Users/f/git/spine2' });
    await a1.postUsage([{ bucket: B, agent_id: 'a1', term_id: 'T1' }]);
    await a2.postUsage([{ bucket: B, agent_id: 'a2', term_id: 'T1' }]);
    const u = await a1.usage(7);
    expect(u.agents).toEqual([{ agent_id: 'a1', project_id: expect.any(String), seconds: 10 }]);
    expect(u.terms).toEqual([{ term_id: 'T1', seconds: 10 }]);
  });

  it('drops unknown agents and out-of-range buckets', async () => {
    const a1 = await agent('a1');
    const r = await a1.postUsage([
      { bucket: B, agent_id: 'ghost' },
      { bucket: B + 361, agent_id: 'a1' },
      { bucket: B - 30 * DAY - 1, agent_id: 'a1' },
      { bucket: B, agent_id: 'a1' },
    ]);
    expect(r.accepted).toBe(1);
  });

  it('snapshot carries 7-day usage', async () => {
    const a1 = await agent('a1');
    await a1.postUsage([
      { bucket: B, agent_id: 'a1', term_id: 'T1' },
      { bucket: B - 1, agent_id: 'a1', term_id: 'T1' },
    ]);
    const snap = (await (await a1.raw('GET', '/api/snapshot')).json()) as any;
    expect(snap.usage.projects[0]).toMatchObject({ name: 'spine', seconds: 20 });
  });

  it('aggregates by project, agent and term over days', async () => {
    const a1 = await agent('a1');
    const a2 = await agent('a2', { cwd: '/Users/f/git/helm', remote: 'git@github.com:fsaint/helm.git' });
    await a1.postUsage([
      { bucket: B, agent_id: 'a1', term_id: 'T1' },
      { bucket: B - 1, agent_id: 'a1', term_id: 'T1' },
      { bucket: B - 2, agent_id: 'a1', term_id: 'T1' },
      { bucket: B - 8 * DAY, agent_id: 'a1', term_id: 'T1' },
      { bucket: B - 3, agent_id: 'a2', term_id: 'T2' },
    ]);
    const u7 = await a1.usage(7);
    expect(u7.days).toBe(7);
    expect(u7.projects.map((p) => [p.name, p.seconds])).toEqual([['spine', 30], ['helm', 10]]);
    const u30 = await a1.usage(30);
    expect(u30.projects[0]).toMatchObject({ name: 'spine', seconds: 40 });
  });

  it('project and term time survive a new session in the same split', async () => {
    const a1 = await agent('a1');
    await a1.postUsage([{ bucket: B, agent_id: 'a1', term_id: 'T1' }, { bucket: B - 1, agent_id: 'a1', term_id: 'T1' }]);
    await a1.end();
    const a3 = await agent('a3');
    await a3.postUsage([{ bucket: B - 2, agent_id: 'a3', term_id: 'T1' }]);
    const u = await a3.usage(7);
    expect(u.projects).toMatchObject([{ seconds: 30 }]);
    expect(u.terms).toEqual([{ term_id: 'T1', seconds: 30 }]);
    expect(u.agents.map((a) => [a.agent_id, a.seconds])).toEqual([['a1', 20], ['a3', 10]]);
  });

  it('prunes buckets older than 30 days', async () => {
    await agent('a1');
    const now = Date.now();
    expect(store.recordFocus([{ bucket: Math.floor((now - 31 * 86400_000) / 10_000), agent_id: 'a1' }], now - 31 * 86400_000)).toBe(1);
    expect(store.pruneFocus(30)).toBe(1);
  });

  it('does not count as project activity', async () => {
    const a1 = await agent('a1');
    await a1.pauseProject();
    await a1.postUsage([{ bucket: B, agent_id: 'a1' }]);
    expect(store.listProjects()[0].paused_at).toBeTruthy();
  });

  it('rejects an over-long agent_id', async () => {
    const a1 = await agent('a1');
    await expect(a1.postUsage([{ bucket: B, agent_id: 'x'.repeat(101) }])).rejects.toMatchObject({ status: 400 });
  });

  it('rejects bad days', async () => {
    const a1 = await agent('a1');
    for (const d of ['0', '31', 'x']) {
      expect((await app.request(`/usage?days=${d}`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(400);
    }
    await expect(a1.usage(7)).resolves.toMatchObject({ days: 7 });
  });

  it('the view token cannot post usage', async () => {
    await agent('a1');
    await expect(client('a1', VIEW).postUsage([{ bucket: B, agent_id: 'a1' }])).rejects.toMatchObject({ status: 403 });
    expect((await client(null, VIEW).usage()).days).toBe(7);
  });
});

describe('tasks', () => {
  const card = { title: 'Task board', summary: 'Kanban for agents' };
  const view = (method: string, path: string, body?: string) =>
    app.request(path, { method, headers: { authorization: `Bearer ${VIEW}`, 'content-type': 'application/json' }, body });
  const md = (c: SpineClient, name: string) => c.putArtifact({ name, mime: 'text/markdown', content: `# ${name}` });

  it('agents create, move and finish cards; moving sets the agent and current_task', async () => {
    const a = await agent('a1');
    const { artifact: spec } = await md(a, 'spec.md');
    const { task: t } = await a.createTask({ ...card, spec_artifact_id: spec.id });
    expect(t).toMatchObject({ status: 'todo', agent_id: 'a1', created_by: 'a1', spec_artifact_id: spec.id, plan_artifact_id: null,
      deployed: false, project_key: 'github.com/fsaint/spine', agent_name: 'a1', agent_status: 'online' });
    expect((await a.getArtifact(spec.id)).artifact).toMatchObject({ task_id: t.id });
    expect((await a.getTask(t.id)).task.id).toBe(t.id);
    const moved = (await a.updateTask(t.id, { status: 'in_progress' })).task;
    expect(moved.status).toBe('in_progress');
    expect(moved.status_changed_at >= t.status_changed_at).toBe(true);
    expect((await a.me()).agent.current_task).toBe('Task board');
    await expect(a.updateTask(t.id, { deployed: true })).rejects.toMatchObject({ status: 400 });
    expect((await a.updateTask(t.id, { status: 'done', deployed: true })).task).toMatchObject({ status: 'done', deployed: true, deployed_by: 'a1' });
    expect((await a.me()).agent.current_task).toBe('Task board');
    expect((await a.updateTask(t.id, { status: 'in_progress' })).task).toMatchObject({ deployed: false, deployed_by: null });
  });

  it('relinks a replaced spec and keeps the old artifact', async () => {
    const a = await agent('a1');
    const { artifact: v1 } = await md(a, 'spec-v1.md');
    const { artifact: v2 } = await md(a, 'spec-v2.md');
    const { task: t } = await a.createTask({ ...card, spec_artifact_id: v1.id });
    expect((await a.updateTask(t.id, { spec_artifact_id: v2.id })).task.spec_artifact_id).toBe(v2.id);
    expect((await a.getArtifact(v1.id)).artifact.task_id).toBe(t.id);
    expect((await a.getArtifact(v2.id)).artifact.task_id).toBe(t.id);
    await expect(a.createTask({ ...card, plan_artifact_id: 'art_nope' })).rejects.toMatchObject({ status: 400 });
    await expect(a.updateTask(t.id, { plan_artifact_id: 'art_nope' })).rejects.toMatchObject({ status: 400 });
    await expect(a.createTask({ ...card, title: ' ' })).rejects.toMatchObject({ status: 400 });
  });

  it('keeps cards when the session ends, and a project sibling takes over', async () => {
    const a = await agent('a1');
    const b = await agent('a2');
    const other = await agent('a3', { remote: 'git@github.com:fsaint/other.git', cwd: '/Users/f/git/other' });
    const { task: t } = await a.createTask({ ...card, status: 'in_progress' });
    await a.end();
    expect((await b.listTasks()).tasks.find((x) => x.id === t.id)).toMatchObject({ status: 'in_progress', agent_id: 'a1', agent_status: 'offline' });
    expect((await b.updateTask(t.id, { status: 'in_progress' })).task).toMatchObject({ agent_id: 'a2', agent_name: 'a2' });
    await expect(other.updateTask(t.id, { summary: 'mine now' })).rejects.toMatchObject({ status: 403 });
    expect((await b.getTask(t.id)).task.summary).toBe(card.summary);
  });

  it('Felipe and the view token can only tick deployed', async () => {
    const a = await agent('a1');
    const { task: t } = await a.createTask({ ...card, status: 'done' });
    const on = await view('PATCH', `/tasks/${t.id}`, '{"deployed":true}');
    expect(on.status).toBe(200);
    expect((await on.json()).task).toMatchObject({ deployed: true, deployed_by: 'human' });
    expect((await view('PATCH', `/tasks/${t.id}`, '{"deployed":false}')).status).toBe(200);
    expect((await view('PATCH', `/tasks/${t.id}`, '{"title":"x"}')).status).toBe(403);
    expect((await view('POST', '/tasks', JSON.stringify(card))).status).toBe(403);
    await expect(client(null).updateTask(t.id, { status: 'todo' })).rejects.toMatchObject({ status: 403 });
    await expect(client(null).createTask(card)).rejects.toMatchObject({ status: 401 });
    expect((await a.getTask(t.id)).task).toMatchObject({ title: card.title, status: 'done', deployed: false });
  });

  it('hides cancelled cards by default, filters by project, emits events, lifts a pause', async () => {
    const a = await agent('a1');
    const other = await agent('a3', { remote: 'git@github.com:fsaint/other.git', cwd: '/Users/f/git/other' });
    const { task: gone } = await a.createTask({ ...card, title: 'Dropped' });
    await a.updateTask(gone.id, { status: 'cancelled' });
    await other.createTask({ ...card, title: 'Elsewhere' });
    expect((await a.listTasks()).tasks.map((x) => x.title)).not.toContain('Dropped');
    expect((await a.listTasks({ status: 'all' })).tasks.map((x) => x.title)).toContain('Dropped');
    expect((await a.listTasks({ project: 'github.com/fsaint/spine' })).tasks.map((x) => x.title)).toEqual([]);
    const evs = (store.db.prepare(`SELECT type, payload FROM events WHERE type LIKE 'task.%' ORDER BY id`).all() as { type: string; payload: string }[])
      .map((e) => ({ type: e.type, ...JSON.parse(e.payload) }));
    expect(evs[0]).toMatchObject({ type: 'task.created', task_id: gone.id, title: 'Dropped', status: 'todo', from: null });
    expect(evs[1]).toMatchObject({ type: 'task.updated', task_id: gone.id, status: 'cancelled', from: 'todo' });
    await a.pauseProject();
    await a.createTask(card);
    expect(store.listProjects().find((p) => p.key === 'github.com/fsaint/spine')!.paused_at).toBeNull();
  });

  it('serves the board page', async () => {
    const res = await app.request('/hud/board', { headers: { authorization: `Bearer ${TOKEN}`, accept: 'text/html' } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("fetch('/tasks");
    // markdown is rendered by our own escaping renderer; no third-party script on a page that holds the token
    expect(html).toContain('function renderMarkdown');
    expect(html).not.toMatch(/<script[^>]+src=/);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("script-src 'unsafe-inline'");
  });

  it('keeps an optional Linear issue code, set by agents only', async () => {
    const a = await agent('a1');
    const { task: t } = await a.createTask({ ...card, linear_issue: 'spi-42' });
    expect(t.linear_issue).toBe('SPI-42');
    expect((await a.createTask(card)).task.linear_issue).toBeNull();
    await expect(a.createTask({ ...card, linear_issue: 'https://linear.app/x/issue/SPI-42' })).rejects.toMatchObject({ status: 400 });
    await expect(a.createTask({ ...card, linear_issue: 'SPI42' })).rejects.toMatchObject({ status: 400 });
    expect((await a.updateTask(t.id, { linear_issue: 'LL-12313' })).task.linear_issue).toBe('LL-12313');
    expect((await view('PATCH', `/tasks/${t.id}`, '{"linear_issue":"X-1"}')).status).toBe(403);
    expect((await a.updateTask(t.id, { linear_issue: null })).task.linear_issue).toBeNull();
  });

  it('marks an in-progress card in validation, set by agents only and cleared when it leaves', async () => {
    const a = await agent('a1');
    const { task: t } = await a.createTask(card);
    expect(t.phase).toBeNull();
    await expect(a.updateTask(t.id, { phase: 'validation' })).rejects.toMatchObject({ status: 400 });
    expect((await a.updateTask(t.id, { status: 'in_progress', phase: 'validation' })).task).toMatchObject({ status: 'in_progress', phase: 'validation' });
    expect((await view('PATCH', `/tasks/${t.id}`, '{"phase":null}')).status).toBe(403);
    expect((await a.updateTask(t.id, { phase: null })).task.phase).toBeNull();
    await a.updateTask(t.id, { phase: 'validation' });
    expect((await a.updateTask(t.id, { status: 'done' })).task).toMatchObject({ status: 'done', phase: null });
  });

  it('shows the agent waiting on Felipe on its card', async () => {
    const a = await agent('a1');
    const { task: t } = await a.createTask({ ...card, status: 'in_progress' });
    await a.patchSelf({ waiting: 'Which color?' });
    expect((await a.getTask(t.id)).task).toMatchObject({ agent_status: 'waiting', agent_waiting_reason: 'Which color?' });
  });
});
