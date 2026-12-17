import Database from 'better-sqlite3';

export type DB = Database.Database;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE projects (
    id           TEXT PRIMARY KEY,
    key          TEXT NOT NULL UNIQUE,
    git_remote   TEXT,
    display_name TEXT NOT NULL,
    created_at   TEXT NOT NULL
  );

  CREATE TABLE agents (
    id             TEXT PRIMARY KEY,           -- Claude session_id
    project_id     TEXT NOT NULL REFERENCES projects(id),
    host           TEXT NOT NULL,
    cwd            TEXT NOT NULL,
    git_toplevel   TEXT,
    branch         TEXT,
    session_name   TEXT,
    kind           TEXT NOT NULL DEFAULT 'claude-code',
    status         TEXT NOT NULL DEFAULT 'online',
    waiting_reason TEXT,
    waiting_since  TEXT,
    current_task   TEXT,
    started_at     TEXT NOT NULL,
    ended_at       TEXT,
    last_seen      TEXT NOT NULL
  );
  CREATE INDEX agents_project ON agents(project_id, status);

  CREATE TABLE progress (
    id         TEXT PRIMARY KEY,
    agent_id   TEXT NOT NULL REFERENCES agents(id),
    message    TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX progress_agent ON progress(agent_id, created_at);

  CREATE TABLE requests (
    id            TEXT PRIMARY KEY,
    from_agent    TEXT NOT NULL REFERENCES agents(id),
    to_agent      TEXT REFERENCES agents(id),
    to_project    TEXT NOT NULL REFERENCES projects(id),
    claimed_by    TEXT REFERENCES agents(id),
    what          TEXT NOT NULL,
    why           TEXT NOT NULL DEFAULT '',
    done_criteria TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'proposed',
    last_event_id INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE INDEX requests_to ON requests(to_project, status);

  CREATE TABLE responses (
    id           TEXT PRIMARY KEY,
    request_id   TEXT NOT NULL REFERENCES requests(id),
    from_agent   TEXT NOT NULL REFERENCES agents(id),
    body         TEXT NOT NULL,
    artifact_ids TEXT NOT NULL DEFAULT '[]',
    event_id     INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL
  );
  CREATE INDEX responses_request ON responses(request_id);

  CREATE TABLE artifacts (
    id         TEXT PRIMARY KEY,
    agent_id   TEXT REFERENCES agents(id),
    request_id TEXT REFERENCES requests(id),
    name       TEXT NOT NULL,
    mime       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    sha256     TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    type       TEXT NOT NULL,
    project_id TEXT,
    agent_id   TEXT,
    payload    TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE INDEX events_project ON events(project_id, id);
  `,
  `
  -- Read receipts: an agent has had a request or response delivered into its context.
  CREATE TABLE reads (
    kind     TEXT NOT NULL,                -- 'request' | 'response'
    id       TEXT NOT NULL,
    agent_id TEXT NOT NULL REFERENCES agents(id),
    read_at  TEXT NOT NULL,
    via      TEXT NOT NULL,                -- inbox | list | view | status | reply
    PRIMARY KEY (kind, id, agent_id)
  );
  `,
  `
  -- Tasks for Felipe, minted by agents.
  CREATE TABLE todos (
    id            TEXT PRIMARY KEY,
    agent_id      TEXT NOT NULL REFERENCES agents(id),
    project_id    TEXT NOT NULL REFERENCES projects(id),
    title         TEXT NOT NULL,
    why           TEXT NOT NULL,
    goal          TEXT NOT NULL,
    steps         TEXT NOT NULL,            -- JSON array of strings
    status        TEXT NOT NULL DEFAULT 'open',
    updated_by    TEXT NOT NULL,
    last_event_id INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    done_at       TEXT
  );
  CREATE INDEX todos_status ON todos(status, created_at);
  CREATE INDEX todos_agent ON todos(agent_id, last_event_id);
  `,
  `
  -- Where the session runs, e.g. Warp / win 1 · tab 4 / warp://session/<id>.
  ALTER TABLE agents ADD COLUMN terminal_app TEXT;
  ALTER TABLE agents ADD COLUMN terminal_tab TEXT;
  ALTER TABLE agents ADD COLUMN terminal_url TEXT;
  `,
  `
  -- Paused by Felipe with /spine:pause; cleared by the project's next activity.
  ALTER TABLE projects ADD COLUMN paused_at TEXT;
  `,
  `
  -- Time in front: one row per 10 s bucket (unix seconds / 10). Only one tab is in front at a time,
  -- so the bucket is the key and the first reporter wins.
  CREATE TABLE focus_buckets (
    bucket     INTEGER PRIMARY KEY,
    agent_id   TEXT NOT NULL REFERENCES agents(id),
    project_id TEXT NOT NULL REFERENCES projects(id),
    term_id    TEXT
  );
  CREATE INDEX focus_buckets_agent ON focus_buckets(agent_id);
  CREATE INDEX focus_buckets_term ON focus_buckets(term_id);
  `,
  `
  -- What Felipe set this session to work on (/spine-objective), shown under its name.
  ALTER TABLE agents ADD COLUMN objective TEXT;
  `,
  `
  -- Claude Code's /color for the project: it tints the project's iTerm2 tabs, and the
  -- dashboards show it and list the project first. NULL when none (/color default).
  ALTER TABLE projects ADD COLUMN color TEXT;
  `,
  `
  -- Kanban cards: one per piece of agent work, owned by the project; spec and plan are artifacts.
  CREATE TABLE tasks (
    id                TEXT PRIMARY KEY,
    project_id        TEXT NOT NULL REFERENCES projects(id),
    title             TEXT NOT NULL,
    summary           TEXT NOT NULL,
    status            TEXT NOT NULL DEFAULT 'todo',
    agent_id          TEXT REFERENCES agents(id),
    created_by        TEXT NOT NULL REFERENCES agents(id),
    spec_artifact_id  TEXT REFERENCES artifacts(id),
    plan_artifact_id  TEXT REFERENCES artifacts(id),
    deployed          INTEGER NOT NULL DEFAULT 0,
    deployed_by       TEXT,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    status_changed_at TEXT NOT NULL
  );
  CREATE INDEX tasks_board ON tasks(status, status_changed_at);
  CREATE INDEX tasks_project ON tasks(project_id, status_changed_at);
  ALTER TABLE artifacts ADD COLUMN task_id TEXT;
  `,
  `
  -- The Linear issue a task card tracks, by code (e.g. SPI-42). Set by agents only.
  ALTER TABLE tasks ADD COLUMN linear_issue TEXT;
  `,
  `
  -- A step inside in_progress set by the agent: 'validation', or NULL.
  ALTER TABLE tasks ADD COLUMN phase TEXT;
  `,
  `
  -- When deployed was ticked (a done, deployed card leaves the board 24 h later), and
  -- when Felipe dismissed a done card with the X. Moving the card again clears both.
  ALTER TABLE tasks ADD COLUMN deployed_at TEXT;
  ALTER TABLE tasks ADD COLUMN archived_at TEXT;
  `,
];

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const version = db.pragma('user_version', { simple: true }) as number;
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return db;
}
