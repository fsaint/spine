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
  iTerm2: 'iTerm2',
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

/** tmux's session and window, from the tmux the session runs under. */
function tmuxTab(env: NodeJS.ProcessEnv): string | null {
  if (!env.TMUX) return null;
  const out = run('tmux', ['display-message', '-p', '#S\t#I'], 500);
  const m = out && /^(.{1,30})\t(\d+)$/.exec(out);
  return m ? `${m[1]} · window ${m[2]}` : null;
}

/** Terminals that say who they are in their own variable, not in TERM_PROGRAM (mostly on Linux). */
function appFromEnv(env: NodeJS.ProcessEnv): string | null {
  if (env.KITTY_WINDOW_ID) return 'kitty';
  if (env.ALACRITTY_WINDOW_ID || env.ALACRITTY_SOCKET) return 'Alacritty';
  if (env.KONSOLE_VERSION) return 'Konsole';
  if (env.WEZTERM_PANE) return 'WezTerm';
  if (env.TILIX_ID) return 'Tilix';
  if (env.TERMINATOR_UUID) return 'Terminator';
  if (env.GNOME_TERMINAL_SCREEN) return 'GNOME Terminal';
  if (env.VTE_VERSION) return 'VTE terminal';
  if (env.WT_SESSION) return 'Windows Terminal';
  if (env.TERMINAL_EMULATOR === 'JetBrains-JediTerm') return 'JetBrains';
  return null;
}

/**
 * A session reached over ssh. iTerm2 sets LC_TERMINAL, and ssh sends LC_* by default, so the
 * Mac's terminal is still known; its tab too if the Mac sends LC_ITERM_SESSION_ID (see
 * docs/OPERATIONS.md). Otherwise it says ssh and where the connection came from.
 */
function sshTerminal(env: NodeJS.ProcessEnv): Terminal | null {
  if (!env.SSH_CONNECTION && !env.SSH_TTY && !env.SSH_CLIENT) return null;
  const via = env.LC_TERMINAL ? (APPS[env.LC_TERMINAL] ?? env.LC_TERMINAL).slice(0, 34) : null;
  if (via) {
    const tab = via === 'iTerm2' ? itermTab(env.LC_ITERM_SESSION_ID ?? env.ITERM_SESSION_ID) : null;
    return { app: `${via} · ssh`, tab, url: null };
  }
  const from = (env.SSH_CONNECTION ?? env.SSH_CLIENT ?? '').split(' ')[0];
  return { app: 'ssh', tab: from && /^[\w.:%-]{1,50}$/.test(from) ? `from ${from}` : null, url: null };
}

export function detectTerminal(claudePid: number | null, env: NodeJS.ProcessEnv = process.env): Terminal | null {
  const program = env.TERM_PROGRAM;
  if (!program || program === 'tmux') {
    // tmux sets TERM_PROGRAM=tmux over whatever it runs in; ssh forwards no TERM_PROGRAM at all.
    const outer = sshTerminal(env) ?? (appFromEnv(env) ? { app: appFromEnv(env)!, tab: null, url: null } : null);
    if (program !== 'tmux') return outer;
    const tab = tmuxTab(env);
    return { app: outer ? `tmux · ${outer.app}`.slice(0, 40) : 'tmux', tab: tab ?? outer?.tab ?? null, url: null };
  }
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
