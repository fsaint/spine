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
  updatedAt: string | null
}

/** ~/.config/spine/focus.json: one probe of the focused tab, shared by every session's pane. */
export type FocusCache = {
  /** When the focused tab was last probed (ms). */
  probedAt: number
  /** The focused agent; kept while iTerm2 is not frontmost. */
  targetId: string | null
  /** Why the pane is not following live, e.g. "iTerm2 not frontmost". */
  note: string | null
  /** tty -> the claude pid and agent seen there, so a revisited tab skips ps. */
  ttys: Record<string, { pid: string; id: string }>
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

declare module 'claude-code' {
  interface PluginState {
    spine: { focus: Shaped<Focus> }
  }
}
