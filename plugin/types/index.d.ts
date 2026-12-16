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
  /** What Felipe set this session to work on (/spine-objective); absent from older servers. */
  objective?: string | null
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
  /** The other sessions waiting on the person, those blocked on an answer first, then the longest waiting. */
  queue: FocusWait[]
  /** The MCP servers that session has connected, as it last published them. */
  mcp: FocusMcp[]
  /** The skills that session has, grouped by where they come from; null until it publishes them. */
  skills: FocusSkills | null
  /** What that session just used, newest first: the tools it called and the skills it loaded. */
  recent: FocusUse[]
  /** That session's root and working directory: where a move to `project` or `local` lands. */
  dirs: string[]
  /** That session's CLAUDE_CONFIG_DIR, where its Claude Code keeps `.claude.json`: null when not set, absent until it says. */
  configDir?: string | null
  /** The plugins that session's settings name, and which are off for its project. Absent until it says. */
  plugins?: FocusPlugin[]
  /** Whether that session has wake on: it starts a turn to report Spine messages that arrive while it's idle. */
  wake: boolean
  updatedAt: string | null
}

/** One session waiting on the person, as the pane's queue lists it. */
export type FocusWait = {
  id: string
  name: string
  project: string
  /** Since when (ISO), when Spine says. */
  since: string | null
  reason: string | null
  /** Stopped mid-turn on a permission prompt or a question, rather than at the end of a turn. */
  blocked: boolean
}

/** One tool call or one skill load, as it began. */
export type FocusUse = {
  /** When (ms). */
  at: number
  kind: 'tool' | 'skill'
  /** The tool as the model calls it (`Bash`, `mcp__<server>__<tool>`), or the skill. */
  name: string
}

/** One plugin as a session's settings name it under `enabledPlugins`. */
export type FocusPlugin = {
  /** `<plugin>@<marketplace>`, the key in `enabledPlugins`. */
  id: string
  /** Off for that session's project (its `.claude/settings.local.json` or `.claude/settings.json`), or off in the user settings. */
  off?: 'here' | 'user'
}

/** One connected MCP server, and how many tools it gives the model. */
export type FocusMcp = {
  name: string
  tools: number
  /** Where it is set up; `global` or absent on a file an earlier version wrote. */
  scope?: Scope
  /** Its key in the config file, present only when the pane can move it to another scope. */
  key?: string
  /** Its config sets `env` or `headers`: moving it into a committed `.mcp.json` would share them. */
  secrets?: true
  /** Its name as /mcp lists it (`claude.ai Seer Helm`, `plugin:posthog:posthog`, a config key): what turns it off for one project. Absent when the pane can't. */
  display?: string
  /** Turned off for that session's project (`disabledMcpServers` in its entry of `.claude.json`), so not connected there. */
  off?: true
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
  /** Where its skills come from; `global` or absent on a file an earlier version wrote. */
  scope?: Scope
  /** Its skills' names, a plugin's without the `<plugin>:` prefix. Absent on a file an earlier version wrote. */
  list?: string[]
}

/**
 * Where an MCP server or skill is set up, by Claude Code's own scopes: `local` (this project's
 * entry in ~/.claude.json), `project` (.mcp.json, .claude/skills), `user` (~/.claude.json,
 * ~/.claude/skills), a plugin by its install scope, a claude.ai connector, and the rest.
 * `global` is what an earlier version wrote for anything not the project's.
 */
export type Scope =
  | 'local'
  | 'project'
  | 'user'
  | 'plugin'
  | 'plugin·project'
  | 'plugin·local'
  | 'claude.ai'
  | 'policy'
  | 'built-in'
  | 'mcp'
  | 'other'
  | 'global'

/** Which scopes the pane lists: all, the project's own (`here`), or what follows the user everywhere. */
export type ScopeFilter = 'all' | 'here' | 'global'

/** What the person has opened in the focus pane: one server or skill group, and either list in full. */
export type FocusView = {
  /** The row whose tools or skills are listed under it. */
  open: { kind: 'mcp' | 'skills' | 'plugin'; name: string } | null
  /** The Plugins list drawn, after a press on its heading. */
  plugins: boolean
  /** The server list drawn in full, after a press on its `+N more`. */
  allMcp: boolean
  /** The skill list drawn in full. */
  allSkills: boolean
  /** Which scopes both lists show; pressing either heading moves to the next. */
  filter: ScopeFilter
  /** The move pressed once and waiting on a second press, by its button's key. */
  confirm: string | null
  /** What the last move came to, under the row it was pressed on. */
  moved: { row: string; text: string } | null
}

/** ~/.config/spine/mcp/<session>.json: a session's own MCP servers and skills, for whichever pane shows it. */
export type McpCache = { at: number; servers: FocusMcp[]; skills?: FocusSkills | null; recent?: FocusUse[]; dirs?: string[]; configDir?: string | null; plugins?: FocusPlugin[] }

/** ~/.config/spine/focus.json: one probe of the focused tab, shared by every session's pane. */
export type FocusCache = {
  /** When the focused tab was last probed (ms). */
  probedAt: number
  /** The focused agent; kept while iTerm2 is not frontmost. */
  targetId: string | null
  /** Why the pane is not following live, e.g. "iTerm2 not frontmost". */
  note: string | null
  /** iTerm2's id of the focused split; kept while iTerm2 is not frontmost. */
  termId: string | null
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

/** One Claude session in an iTerm2 tab, as the pane's Sessions list draws it. */
export type JumpRow = {
  /** iTerm2's id of the split the session runs in: what a jump selects. */
  termId: string
  agentId: string
  /** `tab 12`, or `w2 tab 3` with more than one window. */
  where: string
  /** The session's name, or the start of its id when Spine doesn't know it. */
  name: string
  project: string | null
  /** `online`, `waiting 4m`...; null when Spine doesn't know the session. */
  status: string | null
  objective: string | null
}

/** The Sessions list (/spine-jump): whether the pane draws it, and its last scan. */
export type Jump = {
  open: boolean
  /** When the rows were last scanned (ms); null before the first scan. */
  at: number | null
  rows: JumpRow[]
  /** Why there are no rows, or what the last jump came to when it failed. */
  note: string | null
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
    spine: { focus: Shaped<Focus>; terminal: Shaped<Terminal | null>; uses: Shaped<Uses>; view: Shaped<FocusView>; jump: Shaped<Jump> }
  }
}
