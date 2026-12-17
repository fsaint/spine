import { EventEmitter } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TERMINAL_REQUEST_STATUSES,
  projectDisplayName,
  projectKey,
  normalizeRemote,
  type Agent,
  type AgentView,
  type Artifact,
  type Inbox,
  type MessageRead,
  type Project,
  type RegisterAgent,
  type RequestStatus,
  type SpineEvent,
  type SpineRequest,
  type SpineResponse,
  type CreateTask,
  type PatchTask,
  type TaskView,
  type Terminal,
  type Todo,
  type TodoStatus,
  type TodoView,
  type Usage,
  type UsageBucket,
  BUCKET_SECONDS,
} from '@spine/shared';
import type { DB } from './db.js';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const now = () => new Date().toISOString();
const shortId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const TERMINAL_SQL = TERMINAL_REQUEST_STATUSES.map((s) => `'${s}'`).join(',');

const TODO_VIEW_SQL = `
  SELECT t.*, a.session_name AS agent_name, p.display_name AS project_name
  FROM todos t JOIN agents a ON a.id = t.agent_id JOIN projects p ON p.id = t.project_id`;
/** How long a done and deployed card stays on the board. */
const DEPLOYED_SHOWN_MS = 24 * 3600 * 1000;
const TASK_VIEW_SQL = `
  SELECT t.*, p.key AS project_key, p.display_name AS project_name, p.color AS project_color,
    a.session_name AS agent_name, a.status AS agent_status, a.waiting_reason AS agent_waiting_reason
  FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN agents a ON a.id = t.agent_id`;
const AGENT_VIEW_SQL = `
  SELECT a.*, p.key AS project_key, p.display_name AS project_name,
    (SELECT message FROM progress WHERE agent_id = a.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_progress
  FROM agents a JOIN projects p ON p.id = a.project_id`;

type RequestRow = SpineRequest & { last_event_id: number };
type TodoRow = Omit<Todo, 'steps'> & { steps: string; last_event_id: number };

function parseTodo(r: TodoRow & { agent_name?: string | null; project_name?: string }) {
  const { last_event_id: _, ...rest } = r;
  return { ...rest, steps: JSON.parse(r.steps) as string[] };
}
type ResponseRow = Omit<SpineResponse, 'artifact_ids'> & { artifact_ids: string; event_id: number };

export class Store {
  readonly events = new EventEmitter();

  constructor(
    readonly db: DB,
    readonly dataDir: string,
  ) {
    this.events.setMaxListeners(0);
    mkdirSync(join(dataDir, 'artifacts'), { recursive: true });
  }

  // ---------- events ----------

  private emit(type: string, project_id: string | null, agent_id: string | null, payload: Record<string, unknown> = {}) {
    const created_at = now();
    const info = this.db
      .prepare('INSERT INTO events (type, project_id, agent_id, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(type, project_id, agent_id, JSON.stringify(payload), created_at);
    const ev: SpineEvent = { id: Number(info.lastInsertRowid), type, project_id, agent_id, payload, created_at };
    // Deliver after the surrounding transaction commits.
    queueMicrotask(() => this.events.emit('event', ev));
    return ev.id;
  }

  cursor(): number {
    const row = this.db.prepare('SELECT MAX(id) AS id FROM events').get() as { id: number | null };
    return row.id ?? 0;
  }

  // ---------- projects & agents ----------

  private upsertProject(key: string, git_remote: string | null): Project {
    const existing = this.db.prepare('SELECT * FROM projects WHERE key = ?').get(key) as Project | undefined;
    if (existing) {
      if (git_remote && existing.git_remote !== git_remote) {
        this.db.prepare('UPDATE projects SET git_remote = ? WHERE id = ?').run(git_remote, existing.id);
        existing.git_remote = git_remote;
      }
      return existing;
    }
    const p: Project = { id: shortId('prj'), key, git_remote, display_name: projectDisplayName(key), created_at: now(), paused_at: null, color: null };
    this.db
      .prepare('INSERT INTO projects (id, key, git_remote, display_name, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(p.id, p.key, p.git_remote, p.display_name, p.created_at);
    this.emit('project.created', p.id, null, { key });
    return p;
  }

  register(input: RegisterAgent): { agent: AgentView; project: Project } {
    return this.db.transaction(() => {
      const key = projectKey(input);
      const project = this.upsertProject(key, input.git_remote ?? null);
      const t = now();
      const term = input.terminal ?? null;
      const existing = this.db.prepare('SELECT id FROM agents WHERE id = ?').get(input.session_id);
      if (existing) {
        // Resume / reconnect of the same session.
        this.db
          .prepare(
            `UPDATE agents SET project_id=?, host=?, cwd=?, git_toplevel=?, branch=?, session_name=?, kind=?,
               terminal_app=?, terminal_tab=?, terminal_url=?,
               status='online', waiting_reason=NULL, waiting_since=NULL, ended_at=NULL, last_seen=? WHERE id=?`,
          )
          .run(project.id, input.host, input.cwd, input.git_toplevel ?? null, input.branch ?? null,
            input.session_name ?? null, input.kind, term?.app ?? null, term?.tab ?? null, term?.url ?? null, t, input.session_id);
      } else {
        this.db
          .prepare(
            `INSERT INTO agents (id, project_id, host, cwd, git_toplevel, branch, session_name, kind,
               terminal_app, terminal_tab, terminal_url, status, started_at, last_seen)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online', ?, ?)`,
          )
          .run(input.session_id, project.id, input.host, input.cwd, input.git_toplevel ?? null, input.branch ?? null,
            input.session_name ?? null, input.kind, term?.app ?? null, term?.tab ?? null, term?.url ?? null, t, t);
      }
      this.resume(project.id, input.session_id);
      this.emit('agent.registered', project.id, input.session_id, {
        cwd: input.cwd,
        branch: input.branch ?? null,
        host: input.host,
        kind: input.kind,
        terminal: term,
      });
      return { agent: this.agentView(input.session_id)!, project };
    })();
  }

  agentView(id: string): AgentView | undefined {
    return this.db.prepare(`${AGENT_VIEW_SQL} WHERE a.id = ?`).get(id) as AgentView | undefined;
  }

  requireAgent(id: string | undefined | null): AgentView {
    if (!id) throw new HttpError(401, 'missing X-Spine-Session header; this session is not registered with Spine');
    const a = this.agentView(id);
    if (!a) throw new HttpError(404, `unknown agent ${id}; register first (POST /agents)`);
    return a;
  }

  project(id: string): Project {
    return this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Project;
  }

  /** Pause a project (default: the caller's own). It shows gray until its next activity. */
  pauseProject(agentId: string, ref?: string): Project {
    const a = this.requireAgent(agentId);
    const p = ref ? this.resolveProject(ref) : this.project(a.project_id);
    return this.db.transaction(() => {
      if (!p.paused_at) {
        this.db.prepare('UPDATE projects SET paused_at = ? WHERE id = ?').run(now(), p.id);
        this.emit('project.paused', p.id, agentId, { key: p.key });
      }
      return this.project(p.id);
    })();
  }

  /**
   * Activity in a paused project un-pauses it. Called for real work only: a session starting,
   * a prompt, a permission granted, progress, requests, TODOs, artifacts. A turn ending
   * (waiting on Felipe) is not activity, or the pausing turn would undo itself.
   */
  private resume(projectId: string, agentId: string | null) {
    const info = this.db.prepare('UPDATE projects SET paused_at = NULL WHERE id = ? AND paused_at IS NOT NULL').run(projectId);
    if (info.changes) this.emit('project.resumed', projectId, agentId);
  }

  touch(agentId: string) {
    this.db
      .prepare(`UPDATE agents SET last_seen = ?, status = CASE WHEN status = 'offline' THEN 'online' ELSE status END, ended_at = NULL WHERE id = ?`)
      .run(now(), agentId);
  }

  patchSelf(
    agentId: string,
    patch: {
      current_task?: string | null;
      waiting?: string | null;
      keep_reason?: boolean;
      delegating?: string | null;
      session_name?: string;
      objective?: string | null;
      terminal?: Terminal;
      color?: string;
    },
  ): AgentView {
    const a = this.requireAgent(agentId);
    this.db.transaction(() => {
      const t = now();
      if (patch.current_task !== undefined) {
        this.db.prepare('UPDATE agents SET current_task = ? WHERE id = ?').run(patch.current_task, agentId);
      }
      if (patch.session_name !== undefined && patch.session_name !== a.session_name) {
        this.db.prepare('UPDATE agents SET session_name = ? WHERE id = ?').run(patch.session_name, agentId);
        this.emit('agent.renamed', a.project_id, agentId, { from: a.session_name, to: patch.session_name });
      }
      if (patch.objective !== undefined) {
        this.db.prepare('UPDATE agents SET objective = ? WHERE id = ?').run(patch.objective || null, agentId);
      }
      if (patch.color !== undefined) {
        const color = patch.color === 'default' ? null : patch.color;
        const info = this.db.prepare('UPDATE projects SET color = ? WHERE id = ? AND color IS NOT ?').run(color, a.project_id, color);
        if (info.changes) this.emit('project.colored', a.project_id, agentId, { color });
      }
      const term = patch.terminal;
      if (term && (term.app !== a.terminal_app || (term.tab ?? null) !== a.terminal_tab || (term.url ?? null) !== a.terminal_url)) {
        this.db
          .prepare('UPDATE agents SET terminal_app = ?, terminal_tab = ?, terminal_url = ? WHERE id = ?')
          .run(term.app, term.tab ?? null, term.url ?? null, agentId);
        this.emit('agent.moved', a.project_id, agentId, { app: term.app, tab: term.tab ?? null });
      }
      if (patch.waiting !== undefined) {
        if (patch.waiting) {
          // Keep the original waiting_since if it was already waiting (not delegating).
          this.db
            .prepare(
              `UPDATE agents SET waiting_since = CASE WHEN status = 'waiting' THEN COALESCE(waiting_since, @t) ELSE @t END, status='waiting',
                 waiting_reason = CASE WHEN @keep AND status = 'waiting' AND waiting_reason IS NOT NULL THEN waiting_reason ELSE @reason END
               WHERE id=@id`,
            )
            .run({ t, keep: patch.keep_reason ? 1 : 0, reason: patch.waiting, id: agentId });
        } else {
          this.db
            .prepare(`UPDATE agents SET status='online', waiting_reason=NULL, waiting_since=NULL WHERE id=?`)
            .run(agentId);
        }
      } else if (patch.delegating !== undefined) {
        // Waiting on its own subagents. Reuses the waiting columns for the reason and timer.
        if (patch.delegating) {
          this.db
            .prepare(
              `UPDATE agents SET waiting_since = CASE WHEN status = 'delegating' THEN COALESCE(waiting_since, @t) ELSE @t END,
                 status='delegating', waiting_reason=@reason WHERE id=@id`,
            )
            .run({ t, reason: patch.delegating, id: agentId });
        } else {
          this.db
            .prepare(`UPDATE agents SET status='online', waiting_reason=NULL, waiting_since=NULL WHERE id=? AND status='delegating'`)
            .run(agentId);
        }
      }
      this.db.prepare('UPDATE agents SET last_seen = ?, ended_at = NULL WHERE id = ?').run(t, agentId);
      // waiting: null means a prompt, a granted permission, or subagents done; a task change or
      // new subagents mean work. Setting waiting (turn end, notification) and renames don't count.
      if (patch.waiting === null || patch.current_task !== undefined || patch.delegating) this.resume(a.project_id, agentId);
      const { session_name: _name, terminal: _term, color: _color, ...rest } = patch;
      if (Object.keys(rest).length) this.emit('agent.updated', a.project_id, agentId, rest as Record<string, unknown>);
    })();
    return this.agentView(agentId)!;
  }

  /** End a session: offline, and give its unfinished requests back to the project queue. */
  end(agentId: string): { released: number } {
    const a = this.requireAgent(agentId);
    return this.db.transaction(() => {
      const t = now();
      this.db
        .prepare(`UPDATE agents SET status='offline', waiting_reason=NULL, waiting_since=NULL, ended_at=?, last_seen=? WHERE id=?`)
        .run(t, t, agentId);
      const released = this.releaseRequests(agentId);
      this.emit('agent.ended', a.project_id, agentId, { released });
      return { released };
    })();
  }

  private releaseRequests(agentId: string): number {
    const rows = this.db
      .prepare(
        `SELECT * FROM requests WHERE status NOT IN (${TERMINAL_SQL}) AND (to_agent = ? OR claimed_by = ?)`,
      )
      .all(agentId, agentId) as RequestRow[];
    for (const r of rows) {
      // Back to proposed: whoever picks it up next needs Felipe's go again.
      const ev = this.emit('request.released', r.to_project, agentId, { request_id: r.id });
      this.db
        .prepare(
          `UPDATE requests SET to_agent = NULL, claimed_by = NULL, status = 'proposed', last_event_id = ?, updated_at = ? WHERE id = ?`,
        )
        .run(ev, now(), r.id);
    }
    return rows.length;
  }

  /**
   * Record focus buckets. Not activity: no event, so it never un-pauses a project.
   * Unknown agents and buckets outside [now - 30 d, now + 1 h] are dropped; the first reporter of a bucket wins.
   */
  recordFocus(buckets: UsageBucket[], nowMs = Date.now()): number {
    const project = this.db.prepare(`SELECT project_id FROM agents WHERE id = ?`);
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO focus_buckets (bucket, agent_id, project_id, term_id) VALUES (?, ?, ?, ?)`,
    );
    const lo = nowMs - 30 * 86400_000;
    const hi = nowMs + 3600_000;
    return this.db.transaction(() => {
      let n = 0;
      for (const b of buckets) {
        const ms = b.bucket * BUCKET_SECONDS * 1000;
        if (ms < lo || ms > hi) continue;
        const a = project.get(b.agent_id) as { project_id: string } | undefined;
        if (!a) continue;
        n += insert.run(b.bucket, b.agent_id, a.project_id, b.term_id ?? null).changes;
      }
      return n;
    })();
  }

  /** Seconds in front over the last `days`, by project, agent and terminal split. */
  usage(days = 7, nowMs = Date.now()): Usage {
    const since = Math.floor((nowMs - days * 86400_000) / (BUCKET_SECONDS * 1000));
    const s = BUCKET_SECONDS;
    const projects = this.db
      .prepare(
        `SELECT f.project_id, p.display_name AS name, COUNT(*) * ? AS seconds
         FROM focus_buckets f JOIN projects p ON p.id = f.project_id
         WHERE f.bucket >= ? GROUP BY f.project_id ORDER BY COUNT(*) DESC, p.display_name`,
      )
      .all(s, since) as Usage['projects'];
    const agents = this.db
      .prepare(
        `SELECT agent_id, project_id, COUNT(*) * ? AS seconds
         FROM focus_buckets WHERE bucket >= ? GROUP BY agent_id ORDER BY COUNT(*) DESC, agent_id`,
      )
      .all(s, since) as Usage['agents'];
    const terms = this.db
      .prepare(
        `SELECT term_id, COUNT(*) * ? AS seconds
         FROM focus_buckets WHERE bucket >= ? AND term_id IS NOT NULL GROUP BY term_id ORDER BY COUNT(*) DESC, term_id`,
      )
      .all(s, since) as Usage['terms'];
    return { days, projects, agents, terms };
  }

  /** Delete buckets older than `keepDays`. */
  pruneFocus(keepDays = 30, nowMs = Date.now()): number {
    const cutoff = Math.floor((nowMs - keepDays * 86400_000) / (BUCKET_SECONDS * 1000));
    return this.db.prepare(`DELETE FROM focus_buckets WHERE bucket < ?`).run(cutoff).changes;
  }

  /** Sessions that vanished without SessionEnd (crash, kill) go offline after `hours`. */
  sweepStale(hours: number): number {
    const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
    const stale = this.db
      .prepare(`SELECT id FROM agents WHERE status != 'offline' AND last_seen < ?`)
      .all(cutoff) as { id: string }[];
    for (const { id } of stale) this.end(id);
    return stale.length;
  }

  listAgents(opts: { project?: string; all?: boolean } = {}): AgentView[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (!opts.all) where.push(`a.status != 'offline'`);
    if (opts.project) {
      const p = this.resolveProject(opts.project);
      where.push('a.project_id = ?');
      args.push(p.id);
    }
    const sql = `${AGENT_VIEW_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.key, a.started_at`;
    return this.db.prepare(sql).all(...args) as AgentView[];
  }

  listProjects(): (Project & { live_agents: number })[] {
    return this.db
      .prepare(
        `SELECT p.*, (SELECT COUNT(*) FROM agents a WHERE a.project_id = p.id AND a.status != 'offline') AS live_agents
         FROM projects p ORDER BY live_agents DESC, p.key`,
      )
      .all() as (Project & { live_agents: number })[];
  }

  private resolveProject(ref: string): Project {
    const byId = this.db.prepare('SELECT * FROM projects WHERE id = ? OR key = ?').get(ref, ref) as Project | undefined;
    if (byId) return byId;
    const norm = normalizeRemote(ref);
    if (norm) {
      const byRemote = this.db.prepare('SELECT * FROM projects WHERE key = ?').get(norm) as Project | undefined;
      if (byRemote) return byRemote;
    }
    const byName = this.db
      .prepare('SELECT * FROM projects WHERE lower(display_name) = lower(?)')
      .all(ref) as Project[];
    if (byName.length === 1) return byName[0]!;
    if (byName.length > 1) {
      throw new HttpError(409, `"${ref}" matches several projects`, {
        candidates: byName.map((p) => ({ kind: 'project', id: p.id, key: p.key })),
      });
    }
    throw new HttpError(404, `no project matches "${ref}"`);
  }

  /**
   * Resolve a delegation target. Accepts, in order:
   * agent id → project id/key/remote → live agent session_name → project name → path (cwd or toplevel).
   */
  resolveTarget(ref: string): { agent: AgentView | null; project: Project } {
    const agent = this.agentView(ref);
    if (agent) return { agent, project: this.project(agent.project_id) };

    const proj = this.db.prepare('SELECT * FROM projects WHERE id = ? OR key = ?').get(ref, ref) as Project | undefined;
    if (proj) return { agent: null, project: proj };
    const norm = normalizeRemote(ref);
    const byRemote = norm
      ? (this.db.prepare('SELECT * FROM projects WHERE key = ?').get(norm) as Project | undefined)
      : undefined;
    if (byRemote) return { agent: null, project: byRemote };

    const bySession = this.db
      .prepare(`${AGENT_VIEW_SQL} WHERE a.status != 'offline' AND lower(a.session_name) = lower(?)`)
      .all(ref) as AgentView[];
    if (bySession.length === 1) return { agent: bySession[0]!, project: this.project(bySession[0]!.project_id) };

    const projects = this.db
      .prepare(
        `SELECT DISTINCT p.* FROM projects p LEFT JOIN agents a ON a.project_id = p.id
         WHERE lower(p.display_name) = lower(?) OR a.cwd = ? OR a.git_toplevel = ? OR p.key LIKE ?`,
      )
      .all(ref, ref, ref, `%:${ref}`) as Project[];
    if (projects.length === 1 && bySession.length === 0) return { agent: null, project: projects[0]! };

    const candidates = [
      ...bySession.map((a) => ({ kind: 'agent', id: a.id, session_name: a.session_name, cwd: a.cwd, project: a.project_key })),
      ...projects.map((p) => ({ kind: 'project', id: p.id, key: p.key })),
    ];
    if (candidates.length) throw new HttpError(409, `"${ref}" is ambiguous; pass an id`, { candidates });
    throw new HttpError(404, `no agent or project matches "${ref}"`);
  }

  // ---------- progress ----------

  progress(agentId: string, message: string) {
    const a = this.requireAgent(agentId);
    const id = shortId('prg');
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO progress (id, agent_id, message, created_at) VALUES (?, ?, ?, ?)').run(id, agentId, message, now());
      this.db.prepare('UPDATE agents SET last_seen = ? WHERE id = ?').run(now(), agentId);
      this.resume(a.project_id, agentId);
      this.emit('progress', a.project_id, agentId, { message });
    })();
    return { id };
  }

  recentProgress(limit = 50) {
    return this.db
      .prepare(
        `SELECT pr.*, a.session_name, a.project_id FROM progress pr JOIN agents a ON a.id = pr.agent_id
         ORDER BY pr.created_at DESC, pr.rowid DESC LIMIT ?`,
      )
      .all(limit);
  }

  // ---------- requests ----------

  getRequest(id: string): SpineRequest {
    const r = this.db.prepare('SELECT * FROM requests WHERE id = ?').get(id) as RequestRow | undefined;
    if (!r) throw new HttpError(404, `no request ${id}`);
    return stripRequest(r);
  }

  createRequest(fromId: string, body: { to: string; what: string; why: string; done: string }): SpineRequest {
    const from = this.requireAgent(fromId);
    const target = this.resolveTarget(body.to);
    if (target.agent?.id === fromId) throw new HttpError(400, 'cannot delegate a request to yourself');
    if (target.agent && target.agent.status === 'offline') {
      throw new HttpError(409, `agent ${target.agent.id} is offline; address the project "${target.project.key}" instead`);
    }
    return this.db.transaction(() => {
      const id = shortId('req');
      const t = now();
      this.resume(from.project_id, fromId);
      this.resume(target.project.id, fromId);
      const ev = this.emit('request.created', target.project.id, fromId, {
        request_id: id,
        from_project: from.project_id,
        to_agent: target.agent?.id ?? null,
      });
      this.db
        .prepare(
          `INSERT INTO requests (id, from_agent, to_agent, to_project, what, why, done_criteria, status, last_event_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)`,
        )
        .run(id, fromId, target.agent?.id ?? null, target.project.id, body.what, body.why, body.done, ev, t, t);
      return this.getRequest(id);
    })();
  }

  setRequestStatus(agentId: string, id: string, status: RequestStatus): SpineRequest {
    const me = this.requireAgent(agentId);
    const r = this.getRequest(id);
    const isSender = r.from_agent === agentId;
    const isRecipient =
      r.to_agent === agentId || (r.to_agent === null && r.to_project === me.project_id) || r.claimed_by === agentId;

    if (TERMINAL_REQUEST_STATUSES.includes(r.status)) {
      throw new HttpError(409, `request is already ${r.status}`);
    }
    if (status === 'cancelled') {
      if (!isSender) throw new HttpError(403, 'only the sender can cancel a request');
    } else if (status === 'proposed') {
      throw new HttpError(400, 'cannot move a request back to proposed');
    } else {
      if (!isRecipient) throw new HttpError(403, 'this request is not addressed to you or your project');
      if (r.claimed_by && r.claimed_by !== agentId) {
        throw new HttpError(409, `request already claimed by agent ${r.claimed_by}`, { claimed_by: r.claimed_by });
      }
    }

    return this.db.transaction(() => {
      // Accepting, starting or finishing claims the request; declining an unclaimed project request leaves it unclaimed.
      const claim = status === 'cancelled' || (status === 'declined' && !r.claimed_by) ? r.claimed_by : agentId;
      this.resume(me.project_id, agentId);
      const ev = this.emit('request.updated', r.to_project, agentId, { request_id: id, status, from: r.status });
      this.db
        .prepare('UPDATE requests SET status = ?, claimed_by = ?, last_event_id = ?, updated_at = ? WHERE id = ?')
        .run(status, claim, ev, now(), id);
      if (!isSender) this.markRead(agentId, 'request', [id], 'status');
      return this.getRequest(id);
    })();
  }

  respond(agentId: string, requestId: string, body: string, artifact_ids: string[]): SpineResponse {
    const me = this.requireAgent(agentId);
    const r = this.getRequest(requestId);
    const related =
      r.from_agent === agentId || r.to_agent === agentId || r.claimed_by === agentId || r.to_project === me.project_id;
    if (!related) throw new HttpError(403, 'you are not a party to this request');
    for (const aid of artifact_ids) {
      if (!this.db.prepare('SELECT 1 FROM artifacts WHERE id = ?').get(aid)) throw new HttpError(400, `unknown artifact ${aid}`);
    }
    return this.db.transaction(() => {
      const id = shortId('rsp');
      this.resume(me.project_id, agentId);
      const ev = this.emit('response.created', r.to_project, agentId, { request_id: requestId, response_id: id });
      this.db
        .prepare(
          'INSERT INTO responses (id, request_id, from_agent, body, artifact_ids, event_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(id, requestId, agentId, body, JSON.stringify(artifact_ids), ev, now());
      this.db.prepare('UPDATE requests SET last_event_id = ?, updated_at = ? WHERE id = ?').run(ev, now(), requestId);
      for (const aid of artifact_ids) {
        this.db.prepare('UPDATE artifacts SET request_id = COALESCE(request_id, ?) WHERE id = ?').run(requestId, aid);
      }
      if (r.from_agent !== agentId) this.markRead(agentId, 'request', [requestId], 'reply');
      return this.getResponse(id);
    })();
  }

  private getResponse(id: string): SpineResponse {
    return parseResponse(this.db.prepare('SELECT * FROM responses WHERE id = ?').get(id) as ResponseRow);
  }

  responsesFor(requestId: string): SpineResponse[] {
    return (this.db.prepare('SELECT * FROM responses WHERE request_id = ? ORDER BY created_at').all(requestId) as ResponseRow[]).map(
      parseResponse,
    );
  }

  /** Visible-to-me open requests: addressed to me, or to my project and unclaimed or claimed by me. */
  private inboundSql(extra = '') {
    return `SELECT * FROM requests
      WHERE status NOT IN (${TERMINAL_SQL})
        AND (to_agent = @me
             OR claimed_by = @me
             OR (to_agent IS NULL AND to_project = @project AND (claimed_by IS NULL OR claimed_by = @me)))
        ${extra}
      ORDER BY created_at`;
  }

  listRequests(agentId: string | null, opts: { scope?: string; status?: string } = {}) {
    let rows: RequestRow[];
    if (!agentId || opts.scope === 'all') {
      rows = this.db
        .prepare(`SELECT * FROM requests ${opts.status ? 'WHERE status = @status' : ''} ORDER BY created_at DESC LIMIT 500`)
        .all({ status: opts.status }) as RequestRow[];
    } else {
      const me = this.requireAgent(agentId);
      if (opts.scope === 'outbound') {
        rows = this.db
          .prepare(`SELECT * FROM requests WHERE from_agent = @me ${opts.status ? 'AND status = @status' : ''} ORDER BY created_at DESC`)
          .all({ me: agentId, status: opts.status }) as RequestRow[];
        // The sender listing its requests sees the replies.
        const replies = rows.flatMap((r) => this.responsesFor(r.id)).filter((s) => s.from_agent !== agentId);
        this.markRead(agentId, 'response', replies.map((s) => s.id), 'list');
      } else {
        rows = this.db.prepare(this.inboundSql()).all({ me: agentId, project: me.project_id }) as RequestRow[];
        if (opts.status) rows = rows.filter((r) => r.status === opts.status);
        this.markRead(agentId, 'request', rows.map((r) => r.id), 'list');
      }
    }
    return rows.map((r) => this.withReceipts(stripRequest(r)));
  }

  /** A request with its replies, each carrying who has read it. */
  withReceipts(r: SpineRequest) {
    return {
      ...r,
      reads: this.readsFor('request', r.id),
      responses: this.responsesFor(r.id).map((s) => ({ ...s, reads: this.readsFor('response', s.id) })),
    };
  }

  /** GET /requests/:id. A party to the request who opens it has read it and its replies. */
  viewRequest(agentId: string | null, id: string) {
    const r = this.getRequest(id);
    const me = agentId ? this.agentView(agentId) : undefined;
    if (me) {
      const recipient =
        r.from_agent !== me.id &&
        (r.to_agent === me.id || r.claimed_by === me.id || (r.to_agent === null && r.to_project === me.project_id));
      if (recipient) this.markRead(me.id, 'request', [r.id], 'view');
      if (r.from_agent === me.id) {
        const replies = this.responsesFor(r.id).filter((s) => s.from_agent !== me.id);
        this.markRead(me.id, 'response', replies.map((s) => s.id), 'view');
      }
    }
    const full = this.withReceipts(r);
    return { request: full, responses: full.responses };
  }

  // ---------- read receipts ----------

  readsFor(kind: 'request' | 'response', id: string): MessageRead[] {
    return this.db
      .prepare('SELECT agent_id, read_at, via FROM reads WHERE kind = ? AND id = ? ORDER BY read_at')
      .all(kind, id) as MessageRead[];
  }

  /** Record that these messages reached the agent; one message.read event covers the newly read ones. */
  private markRead(agentId: string, kind: 'request' | 'response', ids: string[], via: string) {
    if (!ids.length) return;
    const ins = this.db.prepare('INSERT OR IGNORE INTO reads (kind, id, agent_id, read_at, via) VALUES (?, ?, ?, ?, ?)');
    const t = now();
    const fresh = ids.filter((id) => ins.run(kind, id, agentId, t, via).changes > 0);
    if (fresh.length) this.emit('message.read', this.agentView(agentId)?.project_id ?? null, agentId, { kind, ids: fresh, via });
  }

  inbox(agentId: string, since?: number, opts: { peek?: boolean } = {}): Inbox {
    const me = this.requireAgent(agentId);
    const cursor = this.cursor();
    const params = { me: agentId, project: me.project_id, since: since ?? 0 };

    const requests = (
      this.db.prepare(this.inboundSql(since !== undefined ? 'AND last_event_id > @since' : '')).all(params) as RequestRow[]
    ).map(stripRequest);

    // Responses to requests I sent, plus orphans from offline siblings in my project.
    const responseWindow =
      since !== undefined ? 'rs.event_id > @since' : `rs.created_at > '${new Date(Date.now() - 86400_000).toISOString()}'`;
    const responses = (
      this.db
        .prepare(
          `SELECT rs.*, rq.what AS request_what FROM responses rs
           JOIN requests rq ON rq.id = rs.request_id
           JOIN agents sender ON sender.id = rq.from_agent
           WHERE ${responseWindow}
             AND rs.from_agent != @me
             AND (rq.from_agent = @me OR (sender.project_id = @project AND sender.status = 'offline'))
           ORDER BY rs.created_at`,
        )
        .all(params) as (ResponseRow & { request_what: string })[]
    ).map((r) => ({ ...parseResponse(r), request_what: r.request_what }));

    const siblings = (this.db
      .prepare(`${AGENT_VIEW_SQL} WHERE a.project_id = ? AND a.id != ? AND a.status != 'offline' ORDER BY a.started_at`)
      .all(me.project_id, agentId)) as AgentView[];

    const sibling_events =
      since !== undefined
        ? (
            this.db
              .prepare(
                `SELECT * FROM events WHERE id > ? AND project_id = ? AND agent_id != ?
                 AND type IN ('agent.registered', 'agent.ended') ORDER BY id`,
              )
              .all(since, me.project_id, agentId) as (Omit<SpineEvent, 'payload'> & { payload: string })[]
          ).map((e) => ({ ...e, payload: JSON.parse(e.payload) }))
        : [];

    // Felipe finishing or reopening a TODO this agent minted. Only deltas: the full view has none.
    const todos =
      since !== undefined
        ? (
            this.db
              .prepare(`SELECT * FROM todos WHERE agent_id = ? AND updated_by = 'human' AND last_event_id > ? ORDER BY last_event_id`)
              .all(agentId, since) as TodoRow[]
          ).map(parseTodo)
        : [];

    if (!opts.peek) {
      this.markRead(agentId, 'request', requests.map((r) => r.id), 'inbox');
      this.markRead(agentId, 'response', responses.map((r) => r.id), 'inbox');
    }
    return { cursor, me, siblings, requests, responses, sibling_events, todos };
  }

  // ---------- todos ----------

  createTodo(agentId: string, body: { title: string; why: string; goal: string; steps: string[] }): Todo {
    const me = this.requireAgent(agentId);
    return this.db.transaction(() => {
      const id = shortId('todo');
      const t = now();
      this.resume(me.project_id, agentId);
      const ev = this.emit('todo.created', me.project_id, agentId, { todo_id: id, title: body.title });
      this.db
        .prepare(
          `INSERT INTO todos (id, agent_id, project_id, title, why, goal, steps, status, updated_by, last_event_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
        )
        .run(id, agentId, me.project_id, body.title, body.why, body.goal, JSON.stringify(body.steps), agentId, ev, t, t);
      return this.getTodo(id);
    })();
  }

  getTodo(id: string): TodoView {
    const r = this.db.prepare(`${TODO_VIEW_SQL} WHERE t.id = ?`).get(id) as (TodoRow & TodoView) | undefined;
    if (!r) throw new HttpError(404, `no todo ${id}`);
    return parseTodo(r) as TodoView;
  }

  listTodos(opts: { status?: string; agent?: string } = {}): TodoView[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.status && opts.status !== 'all') (where.push('t.status = ?'), args.push(opts.status));
    if (opts.agent) (where.push('t.agent_id = ?'), args.push(opts.agent));
    return (
      this.db
        .prepare(`${TODO_VIEW_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.created_at DESC LIMIT 500`)
        .all(...args) as (TodoRow & TodoView)[]
    ).map((r) => parseTodo(r) as TodoView);
  }

  /**
   * Felipe (no session) marks a TODO done or reopens it. The agent that minted
   * it can only cancel it, e.g. when it stopped being needed.
   */
  setTodoStatus(agentId: string | null, id: string, status: TodoStatus): TodoView {
    const todo = this.getTodo(id);
    if (agentId) {
      this.requireAgent(agentId);
      if (todo.agent_id !== agentId) throw new HttpError(403, 'only the agent that created this TODO can change it');
      if (status !== 'cancelled') throw new HttpError(403, 'only Felipe marks TODOs done; an agent can only cancel its own');
    } else if (status === 'cancelled') {
      throw new HttpError(400, 'mark it done instead; cancelling is for the agent that created it');
    }
    if (todo.status === status) return todo;
    return this.db.transaction(() => {
      const t = now();
      const ev = this.emit('todo.updated', todo.project_id, agentId, { todo_id: id, status, from: todo.status, by: agentId ?? 'human' });
      this.db
        .prepare('UPDATE todos SET status = ?, updated_by = ?, last_event_id = ?, updated_at = ?, done_at = ? WHERE id = ?')
        .run(status, agentId ?? 'human', ev, t, status === 'done' ? t : null, id);
      return this.getTodo(id);
    })();
  }

  // ---------- tasks ----------

  private requireArtifact(id: string) {
    if (!this.db.prepare('SELECT 1 FROM artifacts WHERE id = ?').get(id)) throw new HttpError(400, `unknown artifact ${id}`);
  }

  private linkArtifacts(taskId: string, ids: (string | null | undefined)[]) {
    for (const id of ids) if (id) this.db.prepare('UPDATE artifacts SET task_id = COALESCE(task_id, ?) WHERE id = ?').run(taskId, id);
  }

  /** The agent takes the card: it's on it now, and that is what it's working on. */
  private takeTask(agentId: string, projectId: string, title: string) {
    this.db.prepare('UPDATE agents SET current_task = ? WHERE id = ?').run(title, agentId);
    this.emit('agent.updated', projectId, agentId, { current_task: title });
  }

  createTask(agentId: string, body: CreateTask): TaskView {
    const me = this.requireAgent(agentId);
    for (const id of [body.spec_artifact_id, body.plan_artifact_id]) if (id) this.requireArtifact(id);
    const status = body.status ?? 'todo';
    return this.db.transaction(() => {
      const id = shortId('task');
      const t = now();
      this.resume(me.project_id, agentId);
      this.db
        .prepare(
          `INSERT INTO tasks (id, project_id, title, summary, status, agent_id, created_by, spec_artifact_id, plan_artifact_id,
             linear_issue, created_at, updated_at, status_changed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, me.project_id, body.title, body.summary, status, agentId, agentId,
          body.spec_artifact_id ?? null, body.plan_artifact_id ?? null, body.linear_issue ?? null, t, t, t);
      this.linkArtifacts(id, [body.spec_artifact_id, body.plan_artifact_id]);
      if (status === 'in_progress') this.takeTask(agentId, me.project_id, body.title);
      this.emit('task.created', me.project_id, agentId, { task_id: id, title: body.title, status, from: null });
      return this.getTask(id);
    })();
  }

  getTask(id: string): TaskView {
    const r = this.db.prepare(`${TASK_VIEW_SQL} WHERE t.id = ?`).get(id) as (Omit<TaskView, 'deployed'> & { deployed: number }) | undefined;
    if (!r) throw new HttpError(404, `no task ${id}`);
    return { ...r, deployed: !!r.deployed };
  }

  /**
   * Newest move first. Without a status: the board's view, so no cancelled cards, none Felipe
   * dismissed, and no done-and-deployed card deployed more than 24 h ago. 'all' shows everything.
   */
  listTasks(opts: { status?: string; project?: string } = {}): TaskView[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (!opts.status) {
      where.push(`t.status != 'cancelled'`, 't.archived_at IS NULL', `NOT (t.status = 'done' AND t.deployed = 1 AND t.deployed_at < ?)`);
      args.push(new Date(Date.now() - DEPLOYED_SHOWN_MS).toISOString());
    }
    else if (opts.status !== 'all') (where.push('t.status = ?'), args.push(opts.status));
    if (opts.project) (where.push('t.project_id = ?'), args.push(this.resolveProject(opts.project).id));
    return (
      this.db
        .prepare(`${TASK_VIEW_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.status_changed_at DESC, t.rowid DESC LIMIT 500`)
        .all(...args) as (Omit<TaskView, 'deployed'> & { deployed: number })[]
    ).map((r) => ({ ...r, deployed: !!r.deployed }));
  }

  /**
   * An agent in the card's project changes anything; moving it to in_progress takes it.
   * Without a session it is Felipe, who can only tick or untick deployed.
   */
  updateTask(agentId: string | null, id: string, patch: PatchTask): TaskView {
    const task = this.getTask(id);
    const keys = (Object.keys(patch) as (keyof PatchTask)[]).filter((k) => patch[k] !== undefined);
    if (agentId) {
      const me = this.requireAgent(agentId);
      if (me.project_id !== task.project_id) throw new HttpError(403, `task ${id} belongs to ${task.project_key}; only its project's agents can change it`);
    } else if (keys.some((k) => k !== 'deployed' && k !== 'archived')) {
      throw new HttpError(403, 'from the web only deployed and archived can change; agents move cards');
    }
    for (const k of ['spec_artifact_id', 'plan_artifact_id'] as const) if (patch[k]) this.requireArtifact(patch[k]!);
    const status = patch.status ?? task.status;
    let deployed = patch.deployed ?? task.deployed;
    if (patch.deployed && status !== 'done') throw new HttpError(400, 'only a done card can be deployed');
    if (patch.phase && status !== 'in_progress') throw new HttpError(400, 'only an in-progress card can be in validation');
    if (patch.archived && status !== 'done') throw new HttpError(400, 'only a done card can be dismissed');
    // moving the card clears a dismissal, so it shows again
    const archived = status !== task.status ? false : patch.archived ?? !!task.archived_at;
    if (status !== 'done') deployed = false;
    const next = {
      title: patch.title ?? task.title,
      summary: patch.summary ?? task.summary,
      spec_artifact_id: patch.spec_artifact_id !== undefined ? patch.spec_artifact_id : task.spec_artifact_id,
      plan_artifact_id: patch.plan_artifact_id !== undefined ? patch.plan_artifact_id : task.plan_artifact_id,
      linear_issue: patch.linear_issue !== undefined ? patch.linear_issue : task.linear_issue,
      phase: status !== 'in_progress' ? null : patch.phase !== undefined ? patch.phase : task.phase,
    };
    const takes = !!agentId && patch.status === 'in_progress' && (task.status !== 'in_progress' || task.agent_id !== agentId);
    const changed =
      takes || status !== task.status || deployed !== task.deployed || archived !== !!task.archived_at ||
      (Object.keys(next) as (keyof typeof next)[]).some((k) => next[k] !== task[k]);
    if (!changed) return task;
    return this.db.transaction(() => {
      const t = now();
      if (agentId) this.resume(task.project_id, agentId);
      this.db
        .prepare(
          `UPDATE tasks SET title = ?, summary = ?, status = ?, agent_id = ?, spec_artifact_id = ?, plan_artifact_id = ?,
             linear_issue = ?, phase = ?, deployed = ?, deployed_by = ?, deployed_at = ?, archived_at = ?, updated_at = ?, status_changed_at = ? WHERE id = ?`,
        )
        .run(next.title, next.summary, status, takes ? agentId : task.agent_id, next.spec_artifact_id, next.plan_artifact_id,
          next.linear_issue ?? null, next.phase ?? null,
          deployed ? 1 : 0, deployed === task.deployed ? task.deployed_by : deployed ? (agentId ?? 'human') : null,
          deployed === task.deployed ? task.deployed_at : deployed ? t : null,
          archived === !!task.archived_at ? task.archived_at : archived ? t : null,
          t, status !== task.status ? t : task.status_changed_at, id);
      this.linkArtifacts(id, [next.spec_artifact_id, next.plan_artifact_id]);
      if (takes) this.takeTask(agentId!, task.project_id, next.title);
      this.emit('task.updated', task.project_id, agentId, { task_id: id, title: next.title, status, from: task.status, deployed, archived, phase: next.phase ?? null });
      return this.getTask(id);
    })();
  }

  // ---------- artifacts ----------

  putArtifact(
    agentId: string | null,
    input: { name: string; mime: string; bytes: Buffer; request_id?: string | null },
  ): Artifact {
    const agent = agentId ? this.requireAgent(agentId) : null;
    if (input.request_id) this.getRequest(input.request_id);
    const a: Artifact = {
      id: shortId('art'),
      agent_id: agentId,
      request_id: input.request_id ?? null,
      name: input.name,
      mime: input.mime,
      size: input.bytes.length,
      sha256: createHash('sha256').update(input.bytes).digest('hex'),
      created_at: now(),
    };
    writeFileSync(join(this.dataDir, 'artifacts', a.id), input.bytes);
    this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO artifacts (id, agent_id, request_id, name, mime, size, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(a.id, a.agent_id, a.request_id, a.name, a.mime, a.size, a.sha256, a.created_at);
      if (agent) this.resume(agent.project_id, agentId);
      this.emit('artifact.created', agent?.project_id ?? null, agentId, { artifact_id: a.id, name: a.name });
    })();
    return a;
  }

  getArtifact(id: string): Artifact {
    const a = this.db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as Artifact | undefined;
    if (!a) throw new HttpError(404, `no artifact ${id}`);
    return a;
  }

  artifactBytes(id: string): Buffer {
    this.getArtifact(id);
    return readFileSync(join(this.dataDir, 'artifacts', id));
  }

  listArtifacts(opts: { agent?: string; request?: string; project?: string } = {}): Artifact[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.agent) (where.push('ar.agent_id = ?'), args.push(opts.agent));
    if (opts.request) (where.push('ar.request_id = ?'), args.push(opts.request));
    if (opts.project) (where.push('a.project_id = ?'), args.push(this.resolveProject(opts.project).id));
    return this.db
      .prepare(
        `SELECT ar.* FROM artifacts ar LEFT JOIN agents a ON a.id = ar.agent_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ar.created_at DESC LIMIT 200`,
      )
      .all(...args) as Artifact[];
  }

  // ---------- dashboard ----------

  snapshot() {
    return {
      cursor: this.cursor(),
      projects: this.listProjects(),
      agents: this.listAgents({ all: false }),
      requests: this.listRequests(null, { scope: 'all' }).slice(0, 100),
      artifacts: this.listArtifacts().slice(0, 50),
      progress: this.recentProgress(30),
      todos: this.listTodos({ status: 'open' }),
      todos_done_24h: (
        this.db.prepare(`SELECT COUNT(*) AS n FROM todos WHERE status = 'done' AND done_at > ?`).get(new Date(Date.now() - 86400_000).toISOString()) as {
          n: number;
        }
      ).n,
      usage: this.usage(7),
      // Every agent ever seen, so messages from ended sessions still show a name.
      directory: this.db.prepare('SELECT id, session_name, project_id, host, status, kind, terminal_app, terminal_tab FROM agents').all() as Pick<
        Agent,
        'id' | 'session_name' | 'project_id' | 'host' | 'status' | 'kind' | 'terminal_app' | 'terminal_tab'
      >[],
    };
  }
}

function stripRequest(r: RequestRow): SpineRequest {
  const { last_event_id: _, ...rest } = r;
  return rest;
}

function parseResponse(r: ResponseRow): SpineResponse {
  const { event_id: _, ...rest } = r;
  return { ...rest, artifact_ids: JSON.parse(r.artifact_ids) };
}

export type { Agent };
