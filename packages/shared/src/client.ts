import type {
  AgentView,
  Artifact,
  CreateTask,
  PatchTask,
  Inbox,
  Project,
  RegisterAgent,
  RequestStatus,
  SpineRequest,
  SpineResponse,
  TaskStatus,
  TaskView,
  Terminal,
  TodoStatus,
  TodoView,
  Usage,
  UsageBucket,
} from './types.js';
import { loadConfig, type SpineConfig } from './config.js';

export class SpineError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown,
  ) {
    super(message);
  }
}

export interface ClientOptions extends Partial<SpineConfig> {
  sessionId?: string | null;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class SpineClient {
  readonly url: string;
  private token: string | null;
  sessionId: string | null;
  private timeoutMs: number;
  private fetchImpl: typeof fetch;

  constructor(opts: ClientOptions = {}) {
    const cfg = loadConfig();
    this.url = (opts.url ?? cfg.url).replace(/\/+$/, '');
    this.token = opts.token ?? cfg.token;
    this.sessionId = opts.sessionId ?? null;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.token) h.authorization = `Bearer ${this.token}`;
    if (this.sessionId) h['x-spine-session'] = this.sessionId;
    return h;
  }

  async raw(method: string, path: string, body?: unknown): Promise<Response> {
    const init: RequestInit = { method, headers: this.headers() };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      (init.headers as Record<string, string>)['content-type'] = 'application/json';
    }
    init.signal = AbortSignal.timeout(this.timeoutMs);
    return this.fetchImpl(`${this.url}${path}`, init);
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.raw(method, path, body);
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // non-JSON body
    }
    if (!res.ok) {
      const msg = (parsed as { error?: string })?.error ?? `${res.status} ${res.statusText}`;
      throw new SpineError(msg, res.status, parsed);
    }
    return parsed as T;
  }

  register(body: RegisterAgent) {
    return this.call<{ agent: AgentView; project: Project }>('POST', '/agents', body);
  }
  heartbeat() {
    return this.call<{ ok: true }>('POST', '/agents/self/heartbeat');
  }
  end() {
    return this.call<{ ok: true; released: number }>('DELETE', '/agents/self');
  }
  patchSelf(body: {
    current_task?: string | null;
    waiting?: string | null;
    keep_reason?: boolean;
    delegating?: string | null;
    session_name?: string;
    objective?: string | null;
    terminal?: Terminal;
    color?: string;
  }) {
    return this.call<{ agent: AgentView }>('PATCH', '/agents/self', body);
  }
  postUsage(buckets: UsageBucket[]) {
    return this.call<{ accepted: number }>('POST', '/usage', { buckets });
  }
  usage(days?: number) {
    return this.call<Usage>('GET', days === undefined ? '/usage' : `/usage?days=${days}`);
  }
  me() {
    return this.call<{ agent: AgentView; project: Project }>('GET', '/agents/self');
  }
  listAgents(opts: { project?: string; all?: boolean } = {}) {
    const q = new URLSearchParams();
    if (opts.project) q.set('project', opts.project);
    if (opts.all) q.set('all', '1');
    return this.call<{ agents: AgentView[] }>('GET', `/agents?${q}`);
  }
  listProjects() {
    return this.call<{ projects: (Project & { live_agents: number })[] }>('GET', '/projects');
  }
  /** Pause this session's project, or `project` (id, key, remote or name). */
  pauseProject(project?: string) {
    return this.call<{ project: Project }>('POST', `/projects/${encodeURIComponent(project ?? 'self')}/pause`);
  }
  progress(message: string) {
    return this.call<{ id: string }>('POST', '/progress', { message });
  }
  delegate(body: { to: string; what: string; why?: string; done?: string }) {
    return this.call<{ request: SpineRequest }>('POST', '/requests', body);
  }
  listRequests(opts: { scope?: 'inbound' | 'outbound' | 'all'; status?: string } = {}) {
    const q = new URLSearchParams();
    if (opts.scope) q.set('scope', opts.scope);
    if (opts.status) q.set('status', opts.status);
    return this.call<{ requests: (SpineRequest & { responses: SpineResponse[] })[] }>('GET', `/requests?${q}`);
  }
  setRequestStatus(id: string, status: RequestStatus) {
    return this.call<{ request: SpineRequest }>('PATCH', `/requests/${encodeURIComponent(id)}`, { status });
  }
  respond(id: string, body: string, artifact_ids: string[] = []) {
    return this.call<{ response: SpineResponse }>('POST', `/requests/${encodeURIComponent(id)}/responses`, {
      body,
      artifact_ids,
    });
  }
  createTodo(body: { title: string; why: string; goal: string; steps: string[] }) {
    return this.call<{ todo: TodoView }>('POST', '/todos', body);
  }
  listTodos(opts: { status?: TodoStatus | 'all'; agent?: string } = {}) {
    const q = new URLSearchParams();
    if (opts.status) q.set('status', opts.status);
    if (opts.agent) q.set('agent', opts.agent);
    const qs = q.toString();
    return this.call<{ todos: TodoView[] }>('GET', `/todos${qs ? `?${qs}` : ''}`);
  }
  setTodoStatus(id: string, status: TodoStatus) {
    return this.call<{ todo: TodoView }>('PATCH', `/todos/${encodeURIComponent(id)}`, { status });
  }
  createTask(body: CreateTask) {
    return this.call<{ task: TaskView }>('POST', '/tasks', body);
  }
  listTasks(opts: { status?: TaskStatus | 'all'; project?: string } = {}) {
    const q = new URLSearchParams(Object.entries(opts).filter(([, v]) => v) as [string, string][]);
    const qs = q.toString();
    return this.call<{ tasks: TaskView[] }>('GET', `/tasks${qs ? `?${qs}` : ''}`);
  }
  getTask(id: string) {
    return this.call<{ task: TaskView }>('GET', `/tasks/${encodeURIComponent(id)}`);
  }
  updateTask(id: string, patch: PatchTask) {
    return this.call<{ task: TaskView }>('PATCH', `/tasks/${encodeURIComponent(id)}`, patch);
  }
  /** Fetching the inbox marks what it returns as read; `peek` doesn't. */
  inbox(since?: number, opts: { peek?: boolean } = {}) {
    const q = new URLSearchParams();
    if (since !== undefined) q.set('since', String(since));
    if (opts.peek) q.set('peek', '1');
    const qs = q.toString();
    return this.call<Inbox>('GET', `/inbox${qs ? `?${qs}` : ''}`);
  }
  putArtifact(body: {
    name: string;
    mime?: string;
    content: string;
    encoding?: 'utf8' | 'base64';
    request_id?: string | null;
  }) {
    return this.call<{ artifact: Artifact; url: string }>('POST', '/artifacts', body);
  }
  listArtifacts(opts: { agent?: string; request?: string; project?: string } = {}) {
    const q = new URLSearchParams(Object.entries(opts).filter(([, v]) => v) as [string, string][]);
    return this.call<{ artifacts: Artifact[] }>('GET', `/artifacts?${q}`);
  }
  getArtifact(id: string) {
    return this.call<{ artifact: Artifact; url: string }>('GET', `/artifacts/${encodeURIComponent(id)}`);
  }
  async getArtifactContent(id: string): Promise<{ mime: string; bytes: Buffer }> {
    const res = await this.raw('GET', `/artifacts/${encodeURIComponent(id)}/raw`);
    if (!res.ok) throw new SpineError(`${res.status} ${res.statusText}`, res.status, null);
    return { mime: res.headers.get('content-type') ?? 'application/octet-stream', bytes: Buffer.from(await res.arrayBuffer()) };
  }
}
