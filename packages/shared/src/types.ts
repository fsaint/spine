import { z } from 'zod';

export const AGENT_STATUSES = ['online', 'waiting', 'idle', 'offline'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const REQUEST_STATUSES = ['proposed', 'accepted', 'declined', 'in_progress', 'done', 'cancelled'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
/** Statuses after which a request no longer needs anyone. */
export const TERMINAL_REQUEST_STATUSES: RequestStatus[] = ['declined', 'done', 'cancelled'];

export const RegisterAgentSchema = z.object({
  session_id: z.string().min(1),
  host: z.string().min(1),
  cwd: z.string().min(1),
  git_remote: z.string().nullish(),
  git_toplevel: z.string().nullish(),
  branch: z.string().nullish(),
  session_name: z.string().nullish(),
  kind: z.string().default('claude-code'),
});
export type RegisterAgent = z.infer<typeof RegisterAgentSchema>;

export const PatchSelfSchema = z.object({
  current_task: z.string().nullish(),
  /** A string marks the agent waiting on the user; null clears it. */
  waiting: z.string().nullish(),
  /** With `waiting`: don't replace the reason if the agent is already waiting. */
  keep_reason: z.boolean().optional(),
  /** Display name, e.g. from Claude Code's /rename. */
  session_name: z.string().trim().min(1).max(120).optional(),
});

export const ProgressSchema = z.object({ message: z.string().min(1) });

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
  status: AgentStatus;
  waiting_reason: string | null;
  waiting_since: string | null;
  current_task: string | null;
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
  created_at: string;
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
}
