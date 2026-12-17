import { z } from 'zod';

/** 'delegating': the turn ended but the agent's own background subagents are still running. */
export const AGENT_STATUSES = ['online', 'waiting', 'delegating', 'idle', 'offline'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const REQUEST_STATUSES = ['proposed', 'accepted', 'declined', 'in_progress', 'done', 'cancelled'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
/** Statuses after which a request no longer needs anyone. */
export const TERMINAL_REQUEST_STATUSES: RequestStatus[] = ['declined', 'done', 'cancelled'];

/** Where the session runs: the terminal app, its window/tab, and a link that focuses it. */
export const TerminalSchema = z.object({
  app: z.string().trim().min(1).max(40),
  tab: z.string().trim().max(60).nullish(),
  /** Only deep links into a terminal app; the HUD renders this as a link. */
  url: z.string().max(200).regex(/^warp:\/\/[\w./-]+$/).nullish(),
});
export type Terminal = z.infer<typeof TerminalSchema>;

export const RegisterAgentSchema = z.object({
  session_id: z.string().min(1),
  host: z.string().min(1),
  cwd: z.string().min(1),
  git_remote: z.string().nullish(),
  git_toplevel: z.string().nullish(),
  branch: z.string().nullish(),
  session_name: z.string().nullish(),
  /** 'claude-code', or 'claude-code-headless' for unattended runs (claude -p). */
  kind: z.string().default('claude-code'),
  terminal: TerminalSchema.nullish(),
});
export type RegisterAgent = z.infer<typeof RegisterAgentSchema>;

export const PatchSelfSchema = z.object({
  current_task: z.string().nullish(),
  /** A string marks the agent waiting on the user; null clears it. */
  waiting: z.string().nullish(),
  /** With `waiting`: don't replace the reason if the agent is already waiting. */
  keep_reason: z.boolean().optional(),
  /** A string marks the agent waiting on its own subagents, not on the user; null clears it. */
  delegating: z.string().nullish(),
  /** Display name, e.g. from Claude Code's /rename. */
  session_name: z.string().trim().min(1).max(120).optional(),
  /** What Felipe set this session to work on; empty or null clears it. */
  objective: z.string().trim().max(200).nullish(),
  terminal: TerminalSchema.optional(),
  /** Claude Code's /color, for the whole project; `default` clears it. */
  color: z.enum(['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan', 'default']).optional(),
});

export const ProgressSchema = z.object({ message: z.string().min(1) });

/** Focus time is recorded in 10 s buckets: bucket = floor(unix ms / 10000). */
export const BUCKET_SECONDS = 10;
export const UsageBucketSchema = z.object({
  bucket: z.number().int(),
  agent_id: z.string().min(1).max(100),
  term_id: z.string().min(1).max(100).nullish(),
});
export const PostUsageSchema = z.object({ buckets: z.array(UsageBucketSchema).max(500) });
export type UsageBucket = z.infer<typeof UsageBucketSchema>;
export type Usage = {
  days: number;
  projects: { project_id: string; name: string; seconds: number }[];
  agents: { agent_id: string; project_id: string; seconds: number }[];
  terms: { term_id: string; seconds: number }[];
};

export const CreateRequestSchema = z.object({
  /** Agent id, project id, project key, or a name. Resolved server-side. */
  to: z.string().min(1),
  what: z.string().min(1),
  why: z.string().default(''),
  done: z.string().default(''),
});

export const PatchRequestSchema = z.object({ status: z.enum(REQUEST_STATUSES) });

export const CreateResponseSchema = z.object({
  body: z.string().min(1),
  artifact_ids: z.array(z.string()).default([]),
});

export const TODO_STATUSES = ['open', 'done', 'cancelled'] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

/** A task for Felipe, minted explicitly by an agent: something only he can do. */
export const CreateTodoSchema = z.object({
  title: z.string().trim().min(1).max(200),
  why: z.string().trim().min(1),
  goal: z.string().trim().min(1),
  steps: z.array(z.string().trim().min(1)).min(1).max(30),
});

export const PatchTodoSchema = z.object({ status: z.enum(TODO_STATUSES) });

export const TASK_STATUSES = ['todo', 'in_progress', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
/** A step inside in_progress that the agent sets explicitly; working and waiting come from the agent's own status. */
export const TASK_PHASES = ['validation'] as const;
export type TaskPhase = (typeof TASK_PHASES)[number];

const taskTitle = z.string().trim().min(1).max(200);
const taskSummary = z.string().trim().min(1).max(2000);
/** A Linear issue by its code, e.g. SPI-42 (stored upper-case); not a URL. */
const linearIssue = z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{0,9}-[0-9]+$/, 'a Linear issue code such as SPI-42');

/** A Kanban card for a piece of agent work; it belongs to the project and outlives sessions. */
export const CreateTaskSchema = z.object({
  title: taskTitle,
  summary: taskSummary,
  status: z.enum(TASK_STATUSES).optional(),
  spec_artifact_id: z.string().nullish(),
  plan_artifact_id: z.string().nullish(),
  linear_issue: linearIssue.nullish(),
});
export type CreateTask = z.input<typeof CreateTaskSchema>;

export const PatchTaskSchema = z.object({
  title: taskTitle.optional(),
  summary: taskSummary.optional(),
  status: z.enum(TASK_STATUSES).optional(),
  spec_artifact_id: z.string().nullish(),
  plan_artifact_id: z.string().nullish(),
  deployed: z.boolean().optional(),
  /** Felipe's X on a done card: off the board, until an agent moves the card again. */
  archived: z.boolean().optional(),
  linear_issue: linearIssue.nullish(),
  phase: z.enum(TASK_PHASES).nullish(),
});
export type PatchTask = z.input<typeof PatchTaskSchema>;

export const CreateArtifactJsonSchema = z.object({
  name: z.string().min(1),
  mime: z.string().default('text/html'),
  /** UTF-8 text, or base64 when encoding is 'base64'. */
  content: z.string(),
  encoding: z.enum(['utf8', 'base64']).default('utf8'),
  request_id: z.string().nullish(),
});

export interface Project {
  id: string;
  key: string;
  git_remote: string | null;
  display_name: string;
  created_at: string;
  /** Set by /spine:pause; the next activity in the project clears it. */
  paused_at: string | null;
  /** Claude Code's /color name, set from any session in the project; null when none. */
  color: string | null;
}

export interface Agent {
  id: string;
  project_id: string;
  host: string;
  cwd: string;
  git_toplevel: string | null;
  branch: string | null;
  session_name: string | null;
  kind: string;
  terminal_app: string | null;
  terminal_tab: string | null;
  terminal_url: string | null;
  status: AgentStatus;
  waiting_reason: string | null;
  waiting_since: string | null;
  current_task: string | null;
  /** What Felipe set this session to work on (/spine-objective), or null. */
  objective: string | null;
  started_at: string;
  ended_at: string | null;
  last_seen: string;
}

export interface AgentView extends Agent {
  project_key: string;
  project_name: string;
  last_progress: string | null;
}

export interface SpineRequest {
  id: string;
  from_agent: string;
  to_agent: string | null;
  to_project: string;
  claimed_by: string | null;
  what: string;
  why: string;
  done_criteria: string;
  status: RequestStatus;
  created_at: string;
  updated_at: string;
}

export interface MessageRead {
  agent_id: string;
  read_at: string;
  /** How it reached the agent: inbox (hook or spine_inbox), list, view, status, reply. */
  via: string;
}

export interface SpineResponse {
  id: string;
  request_id: string;
  from_agent: string;
  body: string;
  artifact_ids: string[];
  created_at: string;
}

export interface Artifact {
  id: string;
  agent_id: string | null;
  request_id: string | null;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  /** The task card it was first attached to, as a spec or plan. */
  task_id?: string | null;
  created_at: string;
}

export interface Todo {
  id: string;
  /** The agent that minted it. */
  agent_id: string;
  project_id: string;
  title: string;
  why: string;
  goal: string;
  steps: string[];
  status: TodoStatus;
  /** 'human' when Felipe changed it, else the agent id. */
  updated_by: string;
  created_at: string;
  updated_at: string;
  done_at: string | null;
}

export interface TodoView extends Todo {
  agent_name: string | null;
  project_name: string;
}

export interface Task {
  id: string;
  project_id: string;
  title: string;
  summary: string;
  status: TaskStatus;
  /** The agent on it now: the creator, or whoever last moved it to in_progress. */
  agent_id: string | null;
  created_by: string;
  spec_artifact_id: string | null;
  plan_artifact_id: string | null;
  /** The Linear issue this work tracks, by code (e.g. SPI-42), or null. */
  linear_issue: string | null;
  /** 'validation' while the in-progress work is being validated, else null. Cleared when the card leaves in_progress. */
  phase: TaskPhase | null;
  deployed: boolean;
  /** 'human' when Felipe ticked it, else the agent id. */
  deployed_by: string | null;
  /** When deployed was ticked; a done and deployed card leaves the board 24 h later. */
  deployed_at: string | null;
  /** When Felipe dismissed the done card with the X; null when on the board. */
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  status_changed_at: string;
}

export interface TaskView extends Task {
  project_key: string;
  project_name: string;
  project_color: string | null;
  agent_name: string | null;
  agent_status: AgentStatus | null;
  /** Why the agent is waiting on Felipe, when agent_status is 'waiting'. */
  agent_waiting_reason: string | null;
}

export interface SpineEvent {
  id: number;
  type: string;
  project_id: string | null;
  agent_id: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface Inbox {
  cursor: number;
  me: AgentView;
  siblings: AgentView[];
  /** Open requests addressed to me, or to my project and unclaimed / claimed by me. */
  requests: SpineRequest[];
  /** Responses to requests I sent, newer than the cursor. */
  responses: (SpineResponse & { request_what: string })[];
  /** Sibling joins/leaves newer than the cursor. */
  sibling_events: SpineEvent[];
  /** My TODOs that Felipe marked done or reopened since the cursor. */
  todos: Todo[];
}
