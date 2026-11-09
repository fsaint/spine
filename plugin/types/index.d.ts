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

/** ~/.config/spine/focus.json: one probe shared by every session's pane. */
export type FocusCache = Focus & {
  /** When the focused tab was last probed (ms). */
  probedAt: number
  /** When the agent and artifacts were last fetched (ms). */
  fetchedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    spine: { focus: Shaped<Focus> }
  }
}
