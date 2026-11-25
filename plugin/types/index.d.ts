export type FocusAgent = {
  id: string
  project_id: string
  project_name: string
  session_name: string | null
  cwd: string
  git_toplevel: string | null
  branch: string | null
  status: string
  waiting_reason: string | null
  waiting_since: string | null
  current_task: string | null
  last_progress: string | null
  terminal_app: string | null
  terminal_tab: string | null
  last_seen: string
}

export type FocusArtifact = {
  id: string
  agent_id: string | null
  name: string
  mime: string
  size: number
  created_at: string
}

/** What the focus pane draws: the session in the focused iTerm2 tab, and a note on the current focus. */
export type Focus = {
  agent: FocusAgent | null
  artifacts: FocusArtifact[]
  /** Why the pane is not following live right now, e.g. "iTerm2 not frontmost". */
  note: string | null
  /** The MCP servers that session has connected, as it last published them. */
  mcp: FocusMcp[]
  updatedAt: string | null
}

/** One connected MCP server, and how many tools it gives the model. */
export type FocusMcp = {
  name: string
  tools: number
  /** `project`: set up for that session's project only. Absent on a file an earlier version wrote. */
  scope?: 'project' | 'global'
  /** Present when the server gives only its sign-in tools: it is waiting on authentication. */
  needsAuth?: true
}

/** ~/.config/spine/mcp/<session>.json: a session's own MCP servers, for whichever pane shows it. */
export type McpCache = { at: number; servers: FocusMcp[] }

/** ~/.config/spine/focus.json: one probe of the focused tab, shared by every session's pane. */
export type FocusCache = {
  /** When the focused tab was last probed (ms). */
  probedAt: number
  /** The focused agent; kept while iTerm2 is not frontmost. */
  targetId: string | null
  /** Why the pane is not following live, e.g. "iTerm2 not frontmost". */
  note: string | null
}

/** ~/.config/spine/snapshot.json: what the pane draws, from one /api/snapshot. */
export type SnapshotCache = {
  /** When it was fetched (ms). */
  at: number
  agents: FocusAgent[]
  artifacts: FocusArtifact[]
  /** agent id -> project id, every agent ever seen, to file artifacts under a project. */
  projects: Record<string, string>
  /** Focused agents the snapshot lacked (offline), fetched one by one. */
  extra: Record<string, FocusAgent>
}

/** This session's terminal pane: the iTerm2 split the agent pastes commands into. */
export type Terminal = {
  /** iTerm2's id of the split. */
  id: string
  /** Its tty, without /dev/: `ttys012`. */
  tty: string
}

declare module 'claude-code' {
  interface PluginState {
    spine: { focus: Shaped<Focus>; terminal: Shaped<Terminal | null> }
  }
}
