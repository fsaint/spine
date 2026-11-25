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
  /** The skills that session has, grouped by where they come from; null until it publishes them. */
  skills: FocusSkills | null
  /** What that session just used, newest first: the tools it called and the skills it loaded. */
  recent: FocusUse[]
  updatedAt: string | null
}

/** One tool call or one skill load, as it began. */
export type FocusUse = {
  /** When (ms). */
  at: number
  kind: 'tool' | 'skill'
  /** The tool as the model calls it (`Bash`, `mcp__<server>__<tool>`), or the skill. */
  name: string
}

/** One connected MCP server, and how many tools it gives the model. */
export type FocusMcp = {
  name: string
  tools: number
  /** `project`: set up for that session's project only. Absent on a file an earlier version wrote. */
  scope?: 'project' | 'global'
  /** How many times its tools were called in that session, when any were. */
  uses?: number
  /** Present when the server gives only its sign-in tools: it is waiting on authentication. */
  needsAuth?: true
  /** The calls to each of its tools in that session, by the tool's name without the prefix; absent when none. */
  used?: Record<string, number>
  /** Its tools' names, without the `mcp__<server>__` prefix. Absent on a file an earlier version wrote. */
  list?: string[]
}

/** A session's skills: how many in all, and how many from each place. */
export type FocusSkills = {
  total: number
  groups: FocusSkillGroup[]
  /** The skills that session ran, most used first; absent when none. */
  used?: { name: string; count: number }[]
}

/** What a session has used since this plugin began counting: calls per MCP server, runs per skill. */
export type Uses = {
  mcp: Record<string, number>
  skills: Record<string, number>
  /** Calls per tool, by the name the model calls it. Absent on what an earlier version stored. */
  tools?: Record<string, number>
  /** The last few uses, newest first. Absent on what an earlier version stored. */
  recent?: FocusUse[]
}

/** The skills from one place: a plugin by its name, or `user`, `project`, `built-in`, `claude.ai`, `mcp`, `policy`. */
export type FocusSkillGroup = {
  name: string
  count: number
  /** `project`: the project's own skills, or a plugin installed for that project only. */
  scope?: 'project' | 'global'
  /** Its skills' names, a plugin's without the `<plugin>:` prefix. Absent on a file an earlier version wrote. */
  list?: string[]
}

/** What the person has opened in the focus pane: one server or skill group, and either list in full. */
export type FocusView = {
  /** The row whose tools or skills are listed under it. */
  open: { kind: 'mcp' | 'skills'; name: string } | null
  /** The server list drawn in full, after a press on its `+N more`. */
  allMcp: boolean
  /** The skill list drawn in full. */
  allSkills: boolean
}

/** ~/.config/spine/mcp/<session>.json: a session's own MCP servers and skills, for whichever pane shows it. */
export type McpCache = { at: number; servers: FocusMcp[]; skills?: FocusSkills | null; recent?: FocusUse[] }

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
    spine: { focus: Shaped<Focus>; terminal: Shaped<Terminal | null>; uses: Shaped<Uses>; view: Shaped<FocusView> }
  }
}
