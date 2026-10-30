import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_DIR } from './config.js';

/**
 * Which Claude Code session is this process part of?
 *
 * Hooks get session_id on stdin; the MCP server does not. Two agents can share
 * one cwd, so cwd can't tell them apart. Instead both find their ancestor
 * `claude` process: the SessionStart hook records `<claude_pid> -> session_id`,
 * and the MCP server (a child of the same claude process) reads it. The file is
 * rewritten on /clear, which starts a new session in the same process, so it
 * wins over CLAUDE_CODE_SESSION_ID, which is fixed at process start.
 */
const SESSIONS_DIR = join(CONFIG_DIR, 'sessions');

/**
 * True for unattended runs (`claude -p`, the SDK, scheduled jobs). Claude Code
 * sets CLAUDE_CODE_SESSION_ATTENDED=0 and an sdk-* entrypoint for those.
 */
export function isHeadless(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.CLAUDE_CODE_SESSION_ATTENDED === '0') return true;
  return (env.CLAUDE_CODE_ENTRYPOINT ?? '').startsWith('sdk');
}

export function findClaudePid(): number | null {
  const fromEnv = Number(process.env.CLAUDE_PID);
  if (fromEnv) return fromEnv;
  let pid = process.ppid;
  for (let i = 0; i < 8 && pid > 1; i++) {
    let out: string;
    try {
      out = execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 1000 }).trim();
    } catch {
      return null;
    }
    const m = /^(\d+)\s+(.*)$/.exec(out);
    if (!m) return null;
    const comm = m[2]!.split('/').pop()!;
    if (comm === 'claude' || comm.startsWith('claude')) return pid;
    pid = Number(m[1]);
  }
  return null;
}

export function writeSessionFile(claudePid: number, sessionId: string) {
  mkdirSync(SESSIONS_DIR, { recursive: true });
  writeFileSync(join(SESSIONS_DIR, `${claudePid}.json`), JSON.stringify({ session_id: sessionId, at: new Date().toISOString() }));
}

export function removeSessionFile(claudePid: number, sessionId: string) {
  // Only remove if it still points at this session (a /clear may have replaced it).
  if (readSessionFile(claudePid) === sessionId) rmSync(join(SESSIONS_DIR, `${claudePid}.json`), { force: true });
}

export function readSessionFile(claudePid: number): string | null {
  try {
    return JSON.parse(readFileSync(join(SESSIONS_DIR, `${claudePid}.json`), 'utf8')).session_id ?? null;
  } catch {
    return null;
  }
}

/** For processes that don't receive session_id directly (the MCP server). */
export function resolveSessionId(): string | null {
  const pid = findClaudePid();
  return (pid && readSessionFile(pid)) || process.env.CLAUDE_CODE_SESSION_ID || null;
}

// Inbox cursors, so UserPromptSubmit only injects what is new.
const CURSORS_DIR = join(CONFIG_DIR, 'cursors');

export function readCursor(sessionId: string): number | undefined {
  try {
    return JSON.parse(readFileSync(join(CURSORS_DIR, `${sessionId}.json`), 'utf8')).cursor;
  } catch {
    return undefined;
  }
}

export function writeCursor(sessionId: string, cursor: number) {
  mkdirSync(CURSORS_DIR, { recursive: true });
  writeFileSync(join(CURSORS_DIR, `${sessionId}.json`), JSON.stringify({ cursor }));
}

export function removeCursor(sessionId: string) {
  rmSync(join(CURSORS_DIR, `${sessionId}.json`), { force: true });
}

// Local "marked waiting" flag. A permission prompt marks the agent waiting, but
// approving it fires no UserPromptSubmit, so PostToolUse clears the flag. The
// flag lets that hook skip the network call on every other tool use.
const WAITING_DIR = join(CONFIG_DIR, 'waiting');

export function setWaitingFlag(sessionId: string) {
  mkdirSync(WAITING_DIR, { recursive: true });
  writeFileSync(join(WAITING_DIR, sessionId), '');
}

export function hasWaitingFlag(sessionId: string): boolean {
  return existsSync(join(WAITING_DIR, sessionId));
}

export function clearWaitingFlag(sessionId: string) {
  rmSync(join(WAITING_DIR, sessionId), { force: true });
}

// Subagents this session has running. A background subagent outlives the turn
// that launched it, so at Stop a non-empty set means the session is waiting on
// its own agents, not on Felipe. `delegating` records that Stop reported it.
const SUBAGENTS_DIR = join(CONFIG_DIR, 'subagents');
// A subagent killed without a SubagentStop must not pin the session forever.
const SUBAGENT_TTL_MS = 2 * 60 * 60 * 1000;

interface SubagentState {
  agents: Record<string, number>;
  delegating?: boolean;
}

function subagentFile(sessionId: string) {
  return join(SUBAGENTS_DIR, `${sessionId}.json`);
}

function readSubagents(sessionId: string): SubagentState {
  try {
    const s = JSON.parse(readFileSync(subagentFile(sessionId), 'utf8')) as SubagentState;
    const cutoff = Date.now() - SUBAGENT_TTL_MS;
    for (const [id, at] of Object.entries(s.agents ?? {})) if (at < cutoff) delete s.agents[id];
    return { agents: s.agents ?? {}, delegating: !!s.delegating };
  } catch {
    return { agents: {} };
  }
}

function writeSubagents(sessionId: string, s: SubagentState) {
  mkdirSync(SUBAGENTS_DIR, { recursive: true });
  writeFileSync(subagentFile(sessionId), JSON.stringify(s));
}

export function addSubagent(sessionId: string, agentId: string) {
  const s = readSubagents(sessionId);
  s.agents[agentId] = Date.now();
  writeSubagents(sessionId, s);
}

/** Drops one subagent. Returns how many are left and whether Stop had reported delegating. */
export function removeSubagent(sessionId: string, agentId: string): { running: number; delegating: boolean } {
  const s = readSubagents(sessionId);
  delete s.agents[agentId];
  const running = Object.keys(s.agents).length;
  const delegating = !!s.delegating;
  if (!running) s.delegating = false;
  writeSubagents(sessionId, s);
  return { running, delegating };
}

export function runningSubagents(sessionId: string): number {
  return Object.keys(readSubagents(sessionId).agents).length;
}

export function setDelegating(sessionId: string, on: boolean) {
  const s = readSubagents(sessionId);
  if (!!s.delegating === on) return;
  s.delegating = on;
  writeSubagents(sessionId, s);
}

export function clearSubagents(sessionId: string) {
  rmSync(subagentFile(sessionId), { force: true });
}
