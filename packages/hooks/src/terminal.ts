/**
 * Which terminal app a session runs in, and which tab, so the HUD can say "Warp · tab 4".
 * Best effort and fast: every probe has a short timeout and any failure just drops the tab.
 */
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Terminal } from '@spine/shared';

const APPS: Record<string, string> = {
  Apple_Terminal: 'Terminal',
  WarpTerminal: 'Warp',
  'iTerm.app': 'iTerm2',
  vscode: 'VS Code',
  ghostty: 'Ghostty',
  WezTerm: 'WezTerm',
  tmux: 'tmux',
};

const WARP_DB = join(
  homedir(),
  'Library/Group Containers/2BBY89MBSN.dev.warp/Library/Application Support/dev.warp.Warp-Stable/warp.sqlite',
);

function run(cmd: string, args: string[], timeout: number): string | null {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

function place(win: number, wins: number, tab: number): string {
  return (wins > 1 ? `win ${win} · ` : '') + `tab ${tab}`;
}

/** Warp saves its window/tab/pane layout in SQLite; tabs are stored in on-screen order. */
function warpTab(uuid: string | undefined): string | null {
  if (!uuid || !/^[0-9a-f]{32}$/i.test(uuid)) return null;
  const out = run(
    'sqlite3',
    [
      '-readonly',
      WARP_DB,
      `SELECT (SELECT count(*) FROM windows w WHERE w.id <= t.window_id),
              (SELECT count(*) FROM windows),
              (SELECT count(*) FROM tabs t2 WHERE t2.window_id = t.window_id AND t2.id <= t.id)
         FROM terminal_panes tp JOIN pane_nodes pn ON pn.id = tp.id JOIN tabs t ON t.id = pn.tab_id
        WHERE hex(tp.uuid) = '${uuid.toUpperCase()}'`,
    ],
    800,
  );
  const m = out && /^(\d+)\|(\d+)\|(\d+)$/.exec(out);
  return m ? place(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

/** iTerm2 puts the position in the env: ITERM_SESSION_ID=w0t2p0:<uuid>. */
function itermTab(id: string | undefined): string | null {
  const m = id && /^w(\d+)t(\d+)p\d+:/.exec(id);
  return m ? `win ${Number(m[1]) + 1} · tab ${Number(m[2]) + 1}` : null;
}

/** Terminal.app: find the tab whose tty is the claude process's tty. */
function appleTerminalTab(claudePid: number | null): string | null {
  if (!claudePid) return null;
  const tty = run('ps', ['-o', 'tty=', '-p', String(claudePid)], 500);
  if (!tty || !/^ttys\d+$/.test(tty)) return null;
  const out = run(
    'osascript',
    [
      '-e', 'on run argv',
      '-e', 'tell application "Terminal"',
      '-e', 'set n to count windows',
      '-e', 'repeat with w from 1 to n',
      '-e', 'repeat with t from 1 to count tabs of window w',
      '-e', 'if tty of tab t of window w is item 1 of argv then return (w as text) & "|" & n & "|" & t',
      '-e', 'end repeat',
      '-e', 'end repeat',
      '-e', 'end tell',
      '-e', 'end run',
      `/dev/${tty}`,
    ],
    1500,
  );
  const m = out && /^(\d+)\|(\d+)\|(\d+)$/.exec(out);
  // Terminal numbers windows front to back, which changes as you click around; the tab number doesn't.
  return m ? `tab ${m[3]}` : null;
}

export function detectTerminal(claudePid: number | null, env: NodeJS.ProcessEnv = process.env): Terminal | null {
  const program = env.TERM_PROGRAM;
  if (!program) return null;
  const app = APPS[program] ?? program.slice(0, 40);
  switch (program) {
    case 'WarpTerminal': {
      const url = env.WARP_FOCUS_URL;
      return { app, tab: warpTab(env.WARP_TERMINAL_SESSION_UUID), url: url && /^warp:\/\/[\w./-]+$/.test(url) ? url : null };
    }
    case 'iTerm.app':
      return { app, tab: itermTab(env.ITERM_SESSION_ID), url: null };
    case 'Apple_Terminal':
      return { app, tab: appleTerminalTab(claudePid), url: null };
    default:
      return { app, tab: null, url: null };
  }
}
