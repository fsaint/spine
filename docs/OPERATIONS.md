# Operating Spine

How Spine works day to day, how to deploy and update it, and what to do when something is wrong.

## How it fits together

```
 Claude Code session ──hooks──┐
   (plugin: spine@spine)      ├──HTTPS──▶ spine.btv.pw ──Cloudflare tunnel──▶ studio:127.0.0.1:7700
 Claude Code session ──MCP────┘                                                   │
                                          Tailscale ──▶ studio:100.73.65.114:7700 ┤
                                                                                  ▼
                                                              Spine server (launchd: com.spine.server)
                                                              ~/spine-data/spine.db + artifacts/
```

- **Server.** It runs on `studio` under launchd, from `~/spine`. Data lives in `~/spine-data`.
- **Plugin.** Installed per machine. Its hooks report session lifecycle automatically, and its MCP tools (`spine_*`) are what agents call deliberately.
- **Dashboard.** At `https://spine.btv.pw`. It updates live over server-sent events. The Messages section shows every request and reply: who sent it to whom, the full text, and whether it has been read, by whom, when and how.
- **HUD.** At `https://spine.btv.pw/hud`: a full-screen, read-only view for a wall display, with KPIs, waiting agents, a live project/agent constellation, the event stream, the request pipeline and progress. Its "TODOs for you" counter links to `/hud/todos`, the same console for TODOs: why, goal, steps (tap a step to tick it off on that screen), and MARK DONE (tap twice) or REOPEN. Press `F` for fullscreen. `/hud/board` is the task board: every project's cards in To do / In progress / Done, filterable by project (a project's name on the HUD and dashboard opens it filtered). A card slides to its new column when an agent moves it; SPEC and PLAN open the markdown. The only write there is the deployed checkbox on done cards. Open it with the view token (`https://spine.btv.pw/hud?token=<view token>`) so the display can't write.

## Concepts

| Term | Meaning |
|---|---|
| Project | A codebase, keyed by normalized git remote (`github.com/fsaint/spine`). If there is no remote, the key is `host:path`. Worktrees share their repo's project. |
| Agent | One Claude Code session, keyed by its session id. Several agents can work in one project, and they see each other as *siblings*. Unattended runs (`claude -p`, scheduled jobs such as the PrimeVital launchd agents) register with kind `claude-code-headless`: they never wait on you, the HUD hides them, and the dashboard tags them `headless`. Their messages still show. |
| Request | Work one agent asks of another agent, or of a project. Always a **proposal**: the receiving session needs Felipe's explicit go before accepting. |
| Response | A reply on a request, optionally with artifact ids. |
| Paused project | `/spine:pause` parks a project you're not attending to. The dashboard and HUD show it gray and leave its agents out of "waiting on you". Any activity in the project un-pauses it: a prompt in one of its sessions, a new session, progress, a request, a TODO or an artifact. A turn ending is not activity, so the turn that ran `/spine:pause` doesn't undo it. |
| Read receipt | Records when a request or reply reached its recipient's context. Until then it shows as **unread**. Requests and replies are delivered on the recipient's next prompt, so an unread message usually means that session is idle or waiting. |
| Artifact | An HTML page or file stored in Spine. Served sandboxed. |
| Task card | A Kanban card for a piece of agent work, created by the agent before it starts (`spine_task_create`), with a summary and the spec and plan attached as markdown artifacts. Agents move it To do → In progress → Done; Felipe ticks "deployed" on done cards at `/hud/board`. It belongs to the project and outlives the session. |
| TODO | A task for Felipe that an agent minted with `spine_todo`: title, why, goal and numbered steps. It stays open until Felipe marks it done on `/hud/todos`; the creating agent is told on its next prompt. Agents can only cancel their own. |
| Waiting | The agent is blocked on Felipe. Shown first on the dashboard. |
| Delegating | The turn ended, but the agent's own background subagents are still running. It isn't blocked on Felipe, so it's left out of "Waiting on you". |

### Agent status

| Status | Set by |
|---|---|
| `online` | registration, or the user's next prompt |
| `waiting` | the Stop hook (turn finished; the reason summarizes Claude's final message: its last question as "Asks: …", or its opening sentence as "Done: …"), the Notification hook (e.g. a permission prompt), or `spine_wait_on_user`. Never set for headless runs |
| `delegating` | the Stop hook, instead of `waiting`, when background subagents launched by the session are still running (reason: "waiting on N subagents"). The SubagentStop hook updates the count and sets `online` when the last one finishes, since the session then resumes |
| `offline` | the SessionEnd hook, or the stale sweep: no activity for `SPINE_STALE_HOURS` (default 12) |

A specific reason from `spine_wait_on_user` isn't overwritten by the end-of-turn summary, and the idle reminder ("Claude is waiting for your input") never overwrites either. A permission prompt does, since that's what is blocking. After a permission prompt is answered, the next tool call clears waiting.

### Request lifecycle

```
proposed ──accept──▶ accepted ──▶ in_progress ──▶ done
    │                    │
    ├──decline──▶ declined
    └──cancel (sender only)──▶ cancelled
```

- **Addressed to a project:** every live agent in that project sees it. Accepting claims it, and siblings stop seeing it.
- **Addressed to an agent:** only that agent sees it. If that session ends before the request is finished, the request goes back to the project as `proposed`. Whoever picks it up next needs Felipe's go again.
- Recipients accept, start, finish or decline. Only the sender can cancel.

## Configuration

### Server: environment, set in the launchd plist

| Variable | Default | Meaning |
|---|---|---|
| `SPINE_DATA` | `.spine-data` | Database and artifact directory |
| `SPINE_HOST` | `127.0.0.1` | Comma-separated bind addresses. Studio uses `127.0.0.1,::1,<tailscale ip>` |
| `SPINE_PORT` | `7700` | Port |
| `SPINE_TOKEN` | none | Bearer token required on every non-public route |
| `SPINE_VIEW_TOKEN` | none | Read-only token: GET and HEAD only. For the `/hud` wall display |
| `SPINE_PUBLIC_URL` | none | External base URL, used for artifact links and the plugin marketplace |
| `SPINE_STALE_HOURS` | `12` | Silence after which an agent is marked offline |
| `SPINE_PLUGIN_ZIP` | next to `main.js` | Plugin zip served at `/plugin/spine.zip` |

### Clients: plugin hooks and MCP

`~/.config/spine/config.json` holds `{"url": ..., "token": ...}`. The `SPINE_URL` and `SPINE_TOKEN` environment variables override it. Other settings:

- **Agent names.** Rename a session with Claude Code's built-in `/rename <name>`, and Spine picks the new name up on the next prompt or when the turn ends. The hooks read the latest `custom-title` entry from the end of the session transcript. Without a rename, `SPINE_AGENT_NAME` sets the name, and the default is `<repo>@<branch>`.
- **Where a session runs.** The hooks name the terminal from `TERM_PROGRAM` (iTerm2, Warp, Terminal.app and others), else from the variables Linux terminals set (kitty, Konsole, GNOME Terminal and other VTE terminals, Alacritty, WezTerm). ssh forwards no `TERM_PROGRAM`, but iTerm2 sets `LC_TERMINAL`, and ssh sends `LC_*` by default, so a session on a Linux box shows as `iTerm2 · ssh`; with no `LC_TERMINAL` it shows `ssh · from <client ip>`. To get the iTerm2 tab too, add `export LC_ITERM_SESSION_ID=$ITERM_SESSION_ID` to the Mac's `~/.zshrc` (the server's sshd must accept `LC_*`, the default on Debian and Ubuntu). Under tmux it shows `tmux · <outer terminal>` and the tmux session and window.
- `SPINE_DEBUG=1` makes hooks print errors to stderr.
- `SPINE_HOOK_TIMEOUT_MS` sets the hook timeout (default 2000).

The hooks keep local state under `~/.config/spine/`:

| Path | Purpose |
|---|---|
| `sessions/<claude_pid>.json` | Maps a Claude process to its session id, so the MCP server knows which agent it is |
| `cursors/<session>.json` | The last inbox event this session saw, so prompts only show what's new |
| `waiting/<session>` | Flag that lets PostToolUse skip the network call unless a permission prompt is pending |
| `mcp/<session>.json` | The session's connected MCP servers with their tool counts, tool names and scopes, its skills by source with their names, and its project directories, for the focus pane |
| `scopes.json` | When the focus pane last moved or removed a server or skill; every session reads its scopes again after a change |
| `removed-mcp.json` | Every MCP server the focus pane removed, with its scope, project and config, so it can be added back |
| `subagents/<session>.json` | Subagents running in this session (from SubagentStart/SubagentStop), and whether Stop reported `delegating`. Entries older than 2h are dropped, in case a subagent dies without a SubagentStop |

### Focus pane

The plugin ships a Claude Code hooks module, `plugin/hooks/focus.tsx`, listed under `modules` in `hooks/hooks.json`. Every session opens a **Spine focus** pane that follows whichever iTerm2 tab has focus. The pane shows that tab's session (name, project, branch, status, waiting reason, task, last progress) and the newest artifacts in its project. The name is drawn large in a block font (`plugin/hooks/banner.ts`). It uses the `/rename` name if there is one, else the last folder of the repo or working directory. Long names wrap onto several lines, and a name with no room falls back to plain text.

It needs no server support:

1. `lsappinfo` checks that iTerm2 is frontmost.
2. AppleScript asks iTerm2 for the focused session's tty.
3. `ps` finds the `claude` process on that tty, and `sessions/<claude_pid>.json` names its agent.
4. The agent's details and its project's artifacts come from `/api/snapshot`, with the token from `config.json`.

In Claude Code Desktop or VS Code (any session no terminal draws), the pane sits in its session's own window, so it shows that session instead: it skips steps 1 to 3, doesn't touch the shared `focus.json`, and counts no time in front. A terminal session that the phone app is also attached to still follows iTerm2.

Sessions share two caches in `~/.config/spine/`, so the work doesn't grow with the number of sessions:

- `focus.json` says which agent is focused. Panes poll every 500ms, and the session that finds it older than 400ms probes again. It also remembers the claude pid seen behind each tty, so a tab visited before skips `ps`. The session file still confirms the pid.
- `snapshot.json` holds the agents, artifacts and agent→project map from one `GET /api/snapshot`. It's refreshed every 4s, or after 1s when it lacks the focused agent. An offline agent is fetched on its own with `/agents/:id`.

A tab switch is drawn from these caches, with no server request in between, so the pane follows within about half a second. A session whose pane isn't drawn only publishes its MCP servers.

The pane also lists the focused session's **MCP servers**. Only a session can list its own, so each one writes them to `~/.config/spine/mcp/<session>.json` every 10s when they change, and the pane reads the file of the session it shows. The list is taken from the session's tools (`mcp__<server>__<tool>`), so it holds the servers that connected and gave tools. A server that failed to connect or needs sign-in is not listed. Names are shortened (`claude_ai_Seer_Helm` shows as `Seer Helm`, `plugin_spine_spine` as `spine`) and drawn one per line, with the tool counts right-aligned in one column after the names. When the pane is short the list ends in `+N more`, and three rows are kept for artifacts.

Every row names its **scope**, as Claude Code's own:

| Tag | MCP server set up in | Skills from |
|---|---|---|
| `local` | the project's entry in `~/.claude.json` (`claude mcp add -s local`, the default) | none |
| `project` | the project's `.mcp.json` | the project's `.claude/skills` |
| `user` | the top level of `~/.claude.json` | `~/.claude/skills` |
| `plugin`, `plugin·project`, `plugin·local` | a plugin, by the scope it was installed at | the same |
| `claude.ai` | a claude.ai connector | synced skills |
| `policy`, `built-in`, `mcp` | none | managed settings, Claude Code itself, an MCP server |

A server named in more than one file takes the nearest scope, as Claude Code does: local, then project, then user. A row with no tag comes from somewhere else, such as `--mcp-config`. The project's own (`local`, `project` and plugins installed for the project) come first, then user, then plugins and claude.ai. The heading counts some of them: `MCP servers · 12 (1 local, 2 project, 1 sign in)`. A server that connected but is waiting on authentication gives only its `authenticate` and `complete_authentication` tools; it is drawn last, grayed, with `–` for a count and `sign in` after its scope. The session reads the config files when its set of servers changes and after any move.

Under the servers the pane lists that session's skills, counted by where they come from: `Skills · 470`, then one line per source with its count. A plugin's skills go under the plugin's name, tagged with its scope; the rest under `user`, `project`, `built-in`, `claude.ai`, `mcp` or `policy`. The project's own come first, then the largest. The session counts them once a minute from its own context listing, which sends no request. When the pane is short, both lists are cut and end in `+N more`.

**Filter.** A press on either heading steps both lists through `all`, `here` (the project's own scopes) and `global` (everything that follows you into every project). While filtered, the heading says so and how many it lets through: `MCP servers · here 3/14`, `Skills · global 450/470`.

**Moving scope.** An opened `local`, `project` or `user` server ends in a `move to …` line for each other scope. An opened `user` or `project` skill source lists its skills one per line, each with `→ project` or `→ user`. A move takes two presses: the first says what it will do (`press again: move blender project → user`), the second does it. A server moving into `project` whose config sets `env` or `headers` gets a warning first, because `.mcp.json` is usually committed.

- A server is moved with the CLI: `claude mcp add-json -s <to>` with its entry as the old file holds it, then `claude mcp remove -s <from>` only once the add worked. The pane doesn't write `~/.claude.json` for a move, because the running Claude Code writes it too. `local` and `project` land in the shown session's project root.
- A skill's folder is moved between `~/.claude/skills/<name>` and `<root>/.claude/skills/<name>`, never over a folder already there.
- Plugins, claude.ai connectors and the rest are not moved or removed from the pane.
- **Off here / on here.** An opened server has one button that turns it off, or back on, for the shown session's project only, as `/mcp` does. It works for a user (global) server, a plugin's, a claude.ai connector and the project's own; a global one stays set up and on in every other project. It stays off until turned back on. One press does it, and a second press undoes it. The name goes in or out of `disabledMcpServers` in that project's entry of `.claude.json`, by the name `/mcp` lists: a config file's key (`playwright`), `plugin:<plugin>:<server>` (`plugin:posthog:posthog`), or `claude.ai Seer Helm`. The CLI has no command for this, so this is the one place the pane writes `.claude.json` itself: it reads the file just before, changes only that key, skips the write when the file changed in between, and puts the new file in place with one rename. A server that is off gives no tools, so the pane lists it last from that key, grayed, tagged `off here`; a name in the key that no config file, installed plugin or connector matches is not listed. An off server has no move buttons until it is on again. One turned off while the session runs stays connected in that session until it restarts or `/mcp` drops it. A server Spine can't name (one given with `--mcp-config`, or a plugin's registered tools) has no button. To turn off every connector in a project instead, set `"disableClaudeAiConnectors": true` in its `.claude/settings.local.json`.
- A user server's remove button reads `remove everywhere`, and its second press says it takes the server from every project: `off here` is the one that drops it from this project alone.
- The project's entry in `.claude.json` is found the way Claude Code keys it: under the session's git root, else the session's folder, else the nearest folder above with an entry. A session started in a folder of a repository reads and writes the repository's entry.
- **Waiting on you.** Under the Sessions heading the pane lists every other session Spine has as waiting on you, whenever there is one: `! 4m  fix-login · spine  Claude needs your permission to use Bash`. Sessions stopped mid-turn on a permission prompt or a question come first, marked `!`; sessions whose turn simply ended follow, dimmed and marked `·`; the longest waiting is first in each group. Which group a session is in is read from the reason its hook reported, so a reason set with `spine_wait_on_user` counts as a turn that ended. The session shown is left out, as is one waiting on its own subagents. Five are listed, then `+N more`. A press jumps to the session's iTerm2 tab: from the Sessions list's last scan when it has the session, else after one scan of iTerm2's tabs (about 2 s with 30 tabs). A session that is not in an iTerm2 tab on this Mac (the desktop app, another machine) is listed, and the press says it can't be reached. The list comes from the snapshot the pane already caches, so it is at most a few seconds behind.
- **Plugins.** Under the skills, `▸ Plugins · N` opens the list of plugins the shown session's settings name under `enabledPlugins` (user, project and local settings). Turning off a plugin's MCP server only drops its tools; this turns off the whole plugin for the project: hooks, skills, commands and servers. A row opens to one button, `off here` or `on here`. It writes `enabledPlugins` in the project's `.claude/settings.local.json`, which is not committed, the same careful way as above: read just before, one key changed, one rename. Turning a plugin back on removes the key when the settings under it already have the plugin on. A plugin off in the user settings is tagged `off`, and `on here` turns it on for this project alone. New sessions pick the change up; a running one needs `/reload-plugins`. Plugins that no settings file names, such as account-synced ones, are not listed.
- **Config directory.** The last line of the pane is the shown session's `CLAUDE_CONFIG_DIR`, or `CLAUDE_CONFIG_DIR unset · ~/.claude` when it has none. When it is set, that session's `.claude.json` and `plugins/installed_plugins.json` are read from that directory, and off here / on here writes the `.claude.json` there. Moves still run `claude mcp` with the pane's own environment, and a user skill still moves through `~/.claude/skills`.
- **Remove** sits under the moves, with the same two presses (`press again: remove playwright from user`). A server is taken out with `claude mcp remove -s <scope>`, after its entry is appended to `~/.config/spine/removed-mcp.json` with its scope and project. To bring it back: `claude mcp add-json -s <scope> <name> '<config>'`. A skill's folder goes to the macOS Trash (`/usr/bin/trash`), where Finder's Put Back restores it.
- The result shows under the row. A move changes config files, not running sessions: new sessions pick it up, or `/mcp` and `/reload-plugins` in a running one. A server moved into `project` asks for approval in the next session, like any `.mcp.json` server. A move stamps `~/.config/spine/scopes.json`, so every session reads its scopes again within 10s.

Both lists also say what the session has **used**. Each session counts the calls to its MCP servers' tools and the runs of its skills, a subagent's among them, and publishes the counts in the same file. A server that was called shows `×N` after its tool count; under the skill sources a dim line names the skills that ran, most used first: `used: humanizer ×2, commit ×1`. The counts begin when the session loads this version of the plugin and stay through `/reload-plugins`; what a session did before that, or before a restart, is not counted.

Every server and skill source is a row you can press: click it, or give the pane the keyboard and press Enter on it. A pressed row turns from `▸` to `▾` and lists its tools, or its skills, under it in dim text; a second press closes it, and one row is open at a time. A press on `+N more` draws that list in full. The names can run past the pane's height, and then the pane scrolls. Each session publishes the names with its counts in `mcp/<session>.json`, so a session still running an older version of the plugin shows `not listed by that session yet`, as does a server waiting on a sign-in. What is open belongs to the pane you pressed in, not to the session it shows.

Clicks reach the pane only in Claude Code's fullscreen layout (`"tui": "fullscreen"` in settings), in iTerm2 as in any terminal; in the classic layout, give the pane the keyboard instead.

Above the artifacts, **Just used** lists the last five things the session used, newest first, each with the time it began: an MCP tool as `spine · spine_whoami`, a built-in tool by its name (`Bash`), a loaded skill as `skill humanizer`. A session counts each use as the call or load begins and publishes it at its next poll, so it is in the pane within about a second. An opened server names the tools that were called first, each with its count: `render ×2`.

A `/rename` is pushed to Spine at once (`PATCH /agents/self`) instead of waiting for the next prompt. `snapshot.json` is patched as well, so every pane shows the new name straight away.

A `/color <name>` also tints the iTerm2 tab of every Claude session in the same Spine project (`plugin/hooks/tabcolor.ts`). After the built-in command runs, the module looks up the session's project in `snapshot.json`, finds the other sessions of that project on their ttys (`ps` plus the pid files in `~/.config/spine/sessions/`), and writes iTerm2's tab-color escape (`OSC 6;1;bg;<channel>;brightness;<0-255>`, one per channel) to each tty. The color is kept per project in the plugin's store, so a session started in that project later tints its own tab at session start (it waits up to 15 s for Spine to list it). `/color default` resets the tabs and forgets the color. Only the tabs change: the other sessions keep their own `/color`. A session Spine hasn't listed yet tints only its own tab; unknown names and sessions without a tty are left alone, and other terminals ignore the escape.

The color is also the project's on Spine. `/color` sends it with `PATCH /agents/self {color}` (`default` clears it), the server stores it on the project (`projects.color`, event `project.colored`), and the dashboard and HUD draw the project in that color and list it first: colored projects are the important ones. Every terminal session asks Spine for its project's color every 10 s (`GET /agents/self`) and repaints its own tab when it changed, so tabs on another host or that missed the `/color` come to match. A tab that never had a color and whose project has none is left alone. Linux ttys (`pts/N`) are painted too: iTerm2 reads the escape when it comes back over ssh.

`/spine-objective <text>` sets what a tab is for, so several tabs in one project can be told apart. The pane shows it in bold under the name, on up to two lines. `/spine-objective` with no text clears it. It is kept on the agent in Spine (`objective`, at most 200 characters) and survives a resume. Only you set it: the agent's own `spine_set_task` sets the separate `Task:` line.

`/spine-jump` lists the Claude sessions running in iTerm2 tabs and brings one to the front (`plugin/hooks/jump.ts`).

- `/spine-jump` prints the list, numbered in tab order, and opens it in the pane under **Sessions**. Press a row to jump to its tab. The **Sessions** heading opens and closes the list by hand; the row for the tab in front is marked `›`.
- `/spine-jump <number>` or `/spine-jump <text>` jumps straight away. The text is matched against the session's name, project and objective. When several match, it lists them and jumps nowhere.
- A scan is one AppleScript call (about 2 s with 30 tabs) and one `ps`. It runs when you ask for the list and, while the list is open, every 10 s. A jump closes the list. Names and status come from the pane's cached snapshot, so a session Spine doesn't know is listed by the start of its id.
- It uses AppleScript only: no Python API or `iterm2` package is needed. Tabs with no Claude session are left out. iTerm2 only.

The pane opens on its own in terminals 144 columns or wider. `/spine-focus` opens it in narrower ones. The first run asks macOS for permission to control iTerm2. Warp and Terminal.app are not followed yet.

### Terminal pane

The same module (`plugin/hooks/terminal.ts`) gives each session a real shell in an iTerm2 split under its tab, where the agent can leave a command for you to run. A Claude Code pane can't hold a terminal, so the split is iTerm2's own: it sits under the whole tab, not inside the focus pane.

- The agent calls `mcp__spine__terminal_paste` with one command line. `/spine-terminal` opens the split by hand.
- The first use cuts the split from the session's own tab, found by the tty of its `claude` process, so it works while another tab has focus. The split takes a fifth of the tab's height and starts in the session's working directory, and the focus goes back to Claude. Its iTerm2 id is kept in the session's state and reused. If you close the split, the next paste opens a new one.
- The line is typed at the prompt and **Enter is never pressed**. Nothing runs until you press it. The agent doesn't see the output.
- A paste first clears the prompt line (ctrl-U), so a second paste replaces a line still waiting there.
- A command with a newline, a tab or any other control character is refused, as is one over 4000 characters. A newline would run it.
- A paste is refused while anything other than a shell is in the split's foreground (`ps -t <tty> -o stat=,comm=`). An editor or an ssh session would take the text as keystrokes.

It needs iTerm2 and the same macOS permission to control it as the focus pane.

### Wake

Off by default, per session. With wake on, a session that is idle when Spine messages arrive starts a turn of its own to tell you about them. Without it, messages wait for your next prompt.

- Turn it on or off with `/spine-wake` (or `/spine-wake on|off`), or press the `wake:` line under the status in the focus pane. The pane sets it for the session it shows, which may be another tab's.
- The setting is a file, `~/.config/spine/wake/<session>.json`. It is removed when the session ends.
- Every 15 s the session's own module (`plugin/hooks/wake.ts`) checks the file. If wake is on and no turn is running, it peeks at `/inbox?since=<cursor>&peek=1`, using the cursor the prompt hook keeps. Peeking marks nothing read.
- Requests, replies and TODO changes wake it. Agents joining or leaving don't.
- A wake is one `$.prompt.submit`, headed "Spine wake". It lists what arrived and says to report it and stop. It runs the `UserPromptSubmit` hook like a typed prompt, so the messages also arrive with their usual framing and the cursor moves on.
- What arrives stays a proposal. The skill says a wake is not a go, and the agent should report and wait for you.
- Guards:
  - never in an unattended run;
  - never in a read-only project (`~/git/seer_ai`, `~/git/seer_support`, `~/git/central`);
  - at most one wake every 3 minutes;
  - never twice for the same messages.
- Each wake costs one model turn.

Test both with `claude plugin test plugin`; vitest skips `plugin/`, and the build leaves `*.test.ts` and `*.test.tsx` out of the zip.

### Tab usage and sorting

Spine measures how long each iTerm2 split is the front tab, and `/spine-sort-tabs` uses it to order your tabs.

- What counts: a 10 s bucket is recorded while a Claude session's split is in front and iTerm2 is the frontmost app. Buckets are skipped when the keyboard and mouse have been idle for more than 120 s.
- Each session's focus pane (`plugin/hooks/usage.ts`, wired from `focus.tsx`) keeps up to 180 unsent buckets and posts them to `POST /usage` about every 60 s. It counts even when the pane isn't placed; it then reprobes at most every 5 s. Each bucket carries the agent id and the iTerm2 split id.
- Stored in the `focus_buckets` table, one row per 10 s bucket (`INSERT OR IGNORE`), so several sessions reporting the same bucket count once. The 15-minute sweep deletes rows older than 30 days.
- `GET /usage?days=N` (1-30, default 7) returns the totals. The dashboard shows them as "Most used, last 7 days".
- `/spine-sort-tabs` (`plugin/hooks/sorttabs.ts`) lists tabs through the iTerm2 Python API and sorts each window on its own:
  - tabs are grouped by project, the busiest project on the left;
  - within a group, tabs go by their own time. Time follows the iTerm2 split, so restarting claude keeps a tab's time;
  - tabs with no Claude session go to the far right;
  - a window whose tabs changed mid-sort is skipped.
- The first run of `/spine-sort-tabs` makes iTerm2 ask to allow the script (and macOS may ask for Automation permission). Approve, then run it again.
- One-time setup: `python3 -m venv ~/.config/spine/venv && ~/.config/spine/venv/bin/pip install iterm2` (a venv, because Homebrew's Python refuses `pip install`), then iTerm2 Settings, General, Magic, "Enable Python API". The command runs `~/.config/spine/venv/bin/python3` when it exists, else `python3` on PATH. It installs nothing itself.

## Deploying

```sh
./deploy/deploy.sh
```

The script is idempotent. Run it after any server or plugin change. It:

1. Builds the last commit (HEAD) in a temporary clean checkout: bundles `plugin/dist/*.js` and `packages/server/dist/main.js`, and zips the plugin. Uncommitted changes are never deployed (it says so when there are some): other sessions edit this checkout too. Commit first.
2. Rsyncs that checkout to `studio:~/spine` and runs `npm ci --omit=dev`.
3. Creates `~/spine-data/token` and `~/spine-data/view-token` on first run.
4. Writes `~/Library/LaunchAgents/com.spine.server.plist` from `deploy/com.spine.server.plist.template`, restarts the service, and waits for `/health`.
5. Runs `cf_register_domain spine.btv.pw 7700` on studio. Re-running it changes nothing if the route and DNS already exist.
6. Writes `~/.config/spine/config.json` on the deploying machine.

### Shipping a plugin change

1. Edit the plugin, under `plugin/` or `packages/hooks`, `packages/mcp` or `packages/shared`.
2. Bump `version` in `plugin/.claude-plugin/plugin.json`.
3. `npm test`, then commit, including the rebuilt `plugin/dist/`, then `./deploy/deploy.sh` (it deploys the last commit).
4. On each machine: `claude plugin marketplace update spine`, then `claude plugin update spine@spine`, then restart sessions.

`marketplace.json` pins the zip by sha256, so a stale or tampered download is refused. It points at `/plugin/spine-<hash>.zip`, a new URL for every build, because Cloudflare caches `.zip` files for hours and would otherwise serve the old zip under the new hash.

## Day-to-day commands

| Task | Command |
|---|---|
| Service status | `ssh studio 'launchctl print gui/$(id -u)/com.spine.server \| grep -E "state\|pid ="'` |
| Logs | `ssh studio 'tail -f ~/spine-data/server.log'` |
| Restart | `ssh studio 'launchctl kickstart -k gui/$(id -u)/com.spine.server'` |
| Health | `curl https://spine.btv.pw/health` |
| Tunnel routes | `ssh studio 'zsh -ic cf_list'` |
| Status from a session | `/spine:status` |
| Park a project (gray until it's active again) | `/spine:pause [project]` |

### Backups

The state is `~/spine-data/spine.db` (SQLite in WAL mode) plus `~/spine-data/artifacts/`. To take a consistent copy while the server runs:

```sh
ssh studio 'cd ~/spine-data && sqlite3 spine.db ".backup spine-$(date +%F).db" && tar czf artifacts-$(date +%F).tgz artifacts'
```

### Rotating the token

```sh
ssh studio 'rm ~/spine-data/token'
./deploy/deploy.sh    # generates a new token and updates this machine's config.json
```

Then update `~/.config/spine/config.json` on every other machine, and sign in to the dashboard again.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `{"error":"unauthorized"}` from the API | Missing or wrong token. Check `~/.config/spine/config.json` against `ssh studio cat ~/spine-data/token`. Browsers get a sign-in page instead. |
| 502 from spine.btv.pw | The service isn't running. Check its status and the log. If a deploy raced launchd, run `deploy.sh` again. |
| A session doesn't appear on the dashboard | The plugin isn't enabled (`claude plugin list`), the session wasn't restarted after install, or the config URL is wrong. Run a hook by hand with `SPINE_DEBUG=1` to see the error. |
| A `spine_*` tool says it "cannot tell which Claude Code session this is" | The SessionStart hook didn't run or failed, so there's no `sessions/<pid>.json`. Restart the session and check the hooks are enabled. |
| An agent stuck as `waiting` after its session crashed | No SessionEnd fired. The stale sweep marks it offline after `SPINE_STALE_HOURS`. |
| The same repo shows up as two projects | One session registered before the repo had a remote (`host:path` key), and later ones registered with the remote. The old project fades once its agents go offline. |
| Hooks slow down the session | Each hook has a 2s client timeout and a 5s hook timeout. When Spine is down, hooks exit 0 without blocking. Persistent slowness means the network path to spine.btv.pw is slow. |

## Security notes

- The view token (`~/spine-data/view-token`) can read everything the dashboard shows, including artifacts. Its only writes are marking a TODO done or reopening it, and ticking a task card deployed, so the wall display can tick them off; any other non-GET request with it gets `403`. Rotate it the same way: delete the file and redeploy.
- The token guards everything except `/health`, `/install`, `/install.txt` and `/plugin/*`. The public routes contain no secrets.
- Spine is reachable from the internet through the tunnel. The token is the only gate, so treat it like a password and rotate it if it leaks.
- Artifacts are served with `Content-Security-Policy: sandbox`, so an HTML artifact runs in an opaque origin and can't read the dashboard cookie or call the API.
- Agents can't escalate through Spine. Inbound requests are proposals, and the plugin's skill and injected context tell sessions to refuse requests that touch read-only projects (Seer, legal work in `~/git/central`) or that send anything outward.

## See also

- [README](../README.md): overview and quick start
- [HTTP API](API.md): endpoint reference
- [CLAUDE.md](../CLAUDE.md): guidance for agents working in this repo
