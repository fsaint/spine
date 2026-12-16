import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  CreateArtifactJsonSchema,
  CreateRequestSchema,
  CreateResponseSchema,
  CreateTodoSchema,
  PatchRequestSchema,
  PatchSelfSchema,
  PatchTodoSchema,
  CreateTaskSchema,
  PatchTaskSchema,
  PostUsageSchema,
  ProgressSchema,
  RegisterAgentSchema,
  type SpineEvent,
} from '@spine/shared';
import { HttpError, type Store } from './store.js';
import { DASHBOARD_HTML, LOGIN_HTML } from './dashboard.js';
import { HUD_HTML } from './hud.js';
import { TODOS_HTML } from './todos.js';
import { BOARD_CSP, BOARD_HTML } from './board.js';
import { installHtml, installPrompt } from './install.js';

export interface AppOptions {
  token: string | null;
  /** Optional read-only token: GET/HEAD only, for wall displays like /hud. */
  viewToken?: string | null;
  /** External base URL when behind a proxy; artifact links are built from it. */
  publicUrl?: string | null;
  /** Zipped plugin directory, served publicly at /plugin/spine.zip. */
  pluginZip?: Buffer | null;
}

type Env = { Variables: { session: string | null } };

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

async function parse<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  let body: unknown = {};
  try {
    body = await c.req.json();
  } catch {
    // empty body
  }
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, 'invalid body', { issues: r.error.issues });
  return r.data;
}

export function createApp(store: Store, opts: AppOptions) {
  const app = new Hono<Env>();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message, ...err.extra }, err.status as 400);
    console.error(err);
    return c.json({ error: 'internal error' }, 500);
  });

  app.get('/health', (c) => c.json({ ok: true }));

  // ---------- public: plugin distribution (no secrets; registered before auth) ----------

  const baseUrl = (c: Context) => opts.publicUrl ?? new URL(c.req.url).origin;
  const pluginSha = opts.pluginZip ? createHash('sha256').update(opts.pluginZip).digest('hex') : null;
  // Content-addressed name: Cloudflare caches .zip by default, so each build needs a URL it has never seen.
  const pluginFile = pluginSha ? `spine-${pluginSha.slice(0, 16)}.zip` : null;
  const NO_STORE = { 'cache-control': 'no-store' };

  app.get('/install', (c) => c.html(installHtml(baseUrl(c))));
  app.get('/install.txt', (c) => c.text(installPrompt(baseUrl(c))));

  app.get('/plugin/marketplace.json', (c) => {
    if (!opts.pluginZip) throw new HttpError(404, 'plugin not bundled with this server');
    return c.json({
      name: 'spine',
      description: 'Spine: coordination backend for Claude Code agents.',
      owner: { name: 'Felipe Saint-Jean' },
      plugins: [
        {
          name: 'spine',
          description: 'Connects Claude Code sessions to Spine: registration, siblings, progress, requests, artifacts, waiting-on-you.',
          // Pinned by hash, so Claude Code refuses a zip that changed under it.
          source: { source: 'archive', url: `${baseUrl(c)}/plugin/${pluginFile}`, sha256: pluginSha },
        },
      ],
    }, 200, NO_STORE);
  });

  // spine.zip stays for manual downloads; the marketplace uses the hashed name.
  app.get('/plugin/:file', (c) => {
    const file = c.req.param('file');
    if (!opts.pluginZip || (file !== 'spine.zip' && file !== pluginFile)) throw new HttpError(404, 'no such plugin file');
    return c.body(new Uint8Array(opts.pluginZip), 200, {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="spine-plugin.zip"',
      ...NO_STORE,
    });
  });

  const isSecure = (c: Context) =>
    c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:';
  // Lax, not Strict: Strict drops the cookie when arriving from a link in another app.
  const setSession = (c: Context, token: string) =>
    setCookie(c, 'spine_token', token, { httpOnly: true, secure: isSecure(c), sameSite: 'Lax', path: '/', maxAge: 31536000 });

  const role = (presented: string | undefined): 'full' | 'view' | null => {
    if (!presented) return null;
    if (opts.token && safeEqual(presented, opts.token)) return 'full';
    if (opts.viewToken && safeEqual(presented, opts.viewToken)) return 'view';
    return null;
  };

  // Dashboard sign-in: paste the token once, get a cookie.
  app.post('/login', async (c) => {
    const form = await c.req.parseBody();
    const token = typeof form.token === 'string' ? form.token.trim() : '';
    const r = role(token);
    if (!opts.token || r) {
      if (opts.token) setSession(c, token);
      // The read-only token only makes sense on the HUD.
      return c.redirect(r === 'view' ? '/hud' : '/', 303);
    }
    return c.html(LOGIN_HTML('That token is not right.'), 401);
  });

  // Auth: bearer header for agents, cookie for the dashboard.
  app.use('*', async (c, next) => {
    if (opts.token) {
      const header = c.req.header('authorization')?.replace(/^Bearer\s+/i, '');
      const query = c.req.query('token');
      const cookie = getCookie(c, 'spine_token');
      const presented = header ?? query ?? cookie;
      const r = role(presented);
      if (!r) {
        const wantsHtml = c.req.method === 'GET' && (c.req.header('accept') ?? '').includes('text/html');
        if (wantsHtml) return c.html(LOGIN_HTML(query ? 'That token is not right.' : null), 401);
        return c.json({ error: 'unauthorized' }, 401);
      }
      // The writes the view token may make, from the wall display: Felipe ticking off a TODO,
      // or ticking a task card deployed. The store refuses anything else without a session.
      const ownerTick = c.req.method === 'PATCH' && /^\/(todos|tasks)\/[^/]+$/.test(c.req.path) && !c.req.header('x-spine-session');
      if (r === 'view' && c.req.method !== 'GET' && c.req.method !== 'HEAD' && !ownerTick) {
        return c.json({ error: 'read-only token' }, 403);
      }
      if (query) {
        // ?token= link: set the cookie, then drop the token from the address bar.
        setSession(c, query);
        if (c.req.method === 'GET' && !header) {
          const url = new URL(c.req.url);
          url.searchParams.delete('token');
          return c.redirect(`${url.pathname}${url.search}`, 303);
        }
      }
    }
    c.set('session', c.req.header('x-spine-session') ?? null);
    await next();
  });

  // ---------- agents ----------

  app.post('/agents', async (c) => c.json(store.register(await parse(c, RegisterAgentSchema))));

  app.get('/agents/self', (c) => {
    const agent = store.requireAgent(c.get('session'));
    return c.json({ agent, project: store.project(agent.project_id) });
  });

  app.patch('/agents/self', async (c) => {
    const body = await parse(c, PatchSelfSchema);
    return c.json({ agent: store.patchSelf(c.get('session')!, body) });
  });

  app.post('/agents/self/heartbeat', (c) => {
    store.requireAgent(c.get('session'));
    store.touch(c.get('session')!);
    return c.json({ ok: true });
  });

  app.delete('/agents/self', (c) => c.json({ ok: true, ...store.end(c.get('session')!) }));

  app.get('/agents', (c) =>
    c.json({ agents: store.listAgents({ project: c.req.query('project'), all: c.req.query('all') === '1' }) }),
  );

  app.get('/agents/:id', (c) => {
    const agent = store.agentView(c.req.param('id'));
    if (!agent) throw new HttpError(404, 'no such agent');
    return c.json({ agent });
  });

  // ---------- usage (time in front) ----------

  app.post('/usage', async (c) => c.json({ accepted: store.recordFocus((await parse(c, PostUsageSchema)).buckets) }));

  app.get('/usage', (c) => {
    const raw = c.req.query('days') ?? '7';
    const days = Number(raw);
    if (!/^\d+$/.test(raw) || days < 1 || days > 30) throw new HttpError(400, 'days must be an integer from 1 to 30');
    return c.json(store.usage(days));
  });

  app.get('/projects', (c) => c.json({ projects: store.listProjects() }));

  // Pause the caller's project, or another one by id, key, remote or name. Its next activity un-pauses it.
  app.post('/projects/:ref/pause', (c) => {
    const ref = c.req.param('ref');
    return c.json({ project: store.pauseProject(c.get('session')!, ref === 'self' ? undefined : ref) });
  });

  app.get('/projects/:id', (c) => {
    const project = store.project(c.req.param('id'));
    if (!project) throw new HttpError(404, 'no such project');
    return c.json({ project, agents: store.listAgents({ project: project.id, all: true }) });
  });

  // ---------- progress ----------

  app.post('/progress', async (c) => {
    const { message } = await parse(c, ProgressSchema);
    return c.json(store.progress(c.get('session')!, message));
  });

  // ---------- requests ----------

  app.post('/requests', async (c) => {
    const body = await parse(c, CreateRequestSchema);
    return c.json({ request: store.createRequest(c.get('session')!, body) });
  });

  app.get('/requests', (c) =>
    c.json({
      requests: store.listRequests(c.get('session'), { scope: c.req.query('scope'), status: c.req.query('status') }),
    }),
  );

  app.get('/requests/:id', (c) => {
    return c.json(store.viewRequest(c.get('session'), c.req.param('id')));
  });

  app.patch('/requests/:id', async (c) => {
    const { status } = await parse(c, PatchRequestSchema);
    return c.json({ request: store.setRequestStatus(c.get('session')!, c.req.param('id'), status) });
  });

  app.post('/requests/:id/responses', async (c) => {
    const { body, artifact_ids } = await parse(c, CreateResponseSchema);
    return c.json({ response: store.respond(c.get('session')!, c.req.param('id'), body, artifact_ids) });
  });

  app.get('/inbox', (c) => {
    const since = c.req.query('since');
    // peek=1 reads without marking anything as read (e.g. spine_whoami).
    return c.json(store.inbox(c.get('session')!, since !== undefined ? Number(since) : undefined, { peek: c.req.query('peek') === '1' }));
  });

  // ---------- todos ----------

  app.post('/todos', async (c) => {
    const body = await parse(c, CreateTodoSchema);
    const session = c.get('session');
    if (!session) throw new HttpError(401, 'X-Spine-Session required: TODOs are minted by agents');
    return c.json({ todo: store.createTodo(session, body) });
  });

  app.get('/todos', (c) => c.json({ todos: store.listTodos({ status: c.req.query('status') ?? 'open', agent: c.req.query('agent') }) }));

  app.get('/todos/:id', (c) => c.json({ todo: store.getTodo(c.req.param('id')) }));

  // With a session: the creating agent (cancel only). Without: Felipe, from /hud/todos.
  app.patch('/todos/:id', async (c) => {
    const { status } = await parse(c, PatchTodoSchema);
    return c.json({ todo: store.setTodoStatus(c.get('session'), c.req.param('id'), status) });
  });

  // ---------- tasks ----------

  app.post('/tasks', async (c) => c.json({ task: store.createTask(c.get('session')!, await parse(c, CreateTaskSchema)) }));
  app.get('/tasks', (c) => c.json({ tasks: store.listTasks({ status: c.req.query('status'), project: c.req.query('project') }) }));
  app.get('/tasks/:id', (c) => c.json({ task: store.getTask(c.req.param('id')) }));
  // With a session: an agent of the card's project. Without: Felipe, who can only tick deployed.
  app.patch('/tasks/:id', async (c) =>
    c.json({ task: store.updateTask(c.get('session'), c.req.param('id'), await parse(c, PatchTaskSchema)) }),
  );

  // ---------- artifacts ----------

  const artifactUrl = (c: Context, id: string) => `${opts.publicUrl ?? new URL(c.req.url).origin}/artifacts/${id}/raw`;

  app.post('/artifacts', async (c) => {
    const body = await parse(c, CreateArtifactJsonSchema);
    const bytes = Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8');
    const artifact = store.putArtifact(c.get('session'), {
      name: body.name,
      mime: body.mime,
      bytes,
      request_id: body.request_id,
    });
    return c.json({ artifact, url: artifactUrl(c, artifact.id) });
  });

  app.get('/artifacts', (c) =>
    c.json({
      artifacts: store.listArtifacts({
        agent: c.req.query('agent'),
        request: c.req.query('request'),
        project: c.req.query('project'),
      }),
    }),
  );

  app.get('/artifacts/:id', (c) => {
    const artifact = store.getArtifact(c.req.param('id'));
    return c.json({ artifact, url: artifactUrl(c, artifact.id) });
  });

  app.get('/artifacts/:id/raw', (c) => {
    const a = store.getArtifact(c.req.param('id'));
    const bytes = store.artifactBytes(a.id);
    // The sandbox CSP gives HTML artifacts an opaque origin, so they can't read
    // the dashboard cookie or call the API even when opened directly.
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': a.mime,
      'content-security-policy': 'sandbox allow-scripts allow-popups allow-forms',
      'x-content-type-options': 'nosniff',
      'content-disposition': `${a.mime.startsWith('text/html') || a.mime.startsWith('image/') ? 'inline' : 'attachment'}; filename="${encodeURIComponent(a.name)}"`,
    });
  });

  // ---------- live ----------

  app.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      const onEvent = (ev: SpineEvent) => {
        void stream.writeSSE({ id: String(ev.id), event: ev.type, data: JSON.stringify(ev) });
      };
      store.events.on('event', onEvent);
      stream.onAbort(() => {
        store.events.off('event', onEvent);
      });
      while (!stream.aborted) {
        await stream.writeSSE({ event: 'ping', data: String(store.cursor()) });
        await stream.sleep(25_000);
      }
      store.events.off('event', onEvent);
    }),
  );

  app.get('/api/snapshot', (c) => c.json(store.snapshot()));
  app.get('/', (c) => c.html(DASHBOARD_HTML));
  app.get('/hud', (c) => c.html(HUD_HTML));
  app.get('/hud/todos', (c) => c.html(TODOS_HTML));
  app.get('/hud/board', (c) => c.html(BOARD_HTML, 200, { 'content-security-policy': BOARD_CSP }));

  return app;
}
