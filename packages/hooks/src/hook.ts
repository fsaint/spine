/**
 * Spine lifecycle hook. One entry point for every Claude Code hook event:
 *   node hook.js <session-start|prompt-submit|tool-used|notification|stop|subagent-start|subagent-stop|session-end>
 *
 * Fails open: if Spine is unreachable or anything throws, exit 0 with no
 * output, so a Spine outage never blocks a session.
 */
import { execFileSync } from 'node:child_process';
import { hostname } from 'node:os';
import { basename } from 'node:path';
import {
  SpineClient,
  addSubagent,
  clearSubagents,
  clearWaitingFlag,
  findClaudePid,
  hasWaitingFlag,
  isHeadless,
  readCursor,
  removeCursor,
  removeSessionFile,
  removeSubagent,
  runningSubagents,
  setDelegating,
  setWaitingFlag,
  writeCursor,
  writeSessionFile,
} from '@spine/shared';
import { formatInbox } from './format.js';
import { readCustomTitle } from './title.js';
import { summarizeTurn } from './summary.js';
import { detectTerminal } from './terminal.js';

interface HookInput {
  session_id: string;
  cwd?: string;
  hook_event_name?: string;
  source?: string;
  reason?: string;
  message?: string;
  /** Notification: e.g. permission_prompt, idle_prompt. */
  notification_type?: string;
  transcript_path?: string;
  /** Stop: Claude's final message of the turn. */
  last_assistant_message?: string;
  /** SubagentStart/SubagentStop: the subagent's id. */
  agent_id?: string;
}

const TIMEOUT_MS = Number(process.env.SPINE_HOOK_TIMEOUT_MS || 2000);

const delegatingReason = (n: number) => `waiting on ${n} subagent${n === 1 ? '' : 's'}`;

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

async function readStdin(): Promise<HookInput> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function emitContext(event: string, context: string | null) {
  if (!context) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: context } }));
}

async function main() {
  const event = process.argv[2];
  const input = await readStdin();
  if (!input.session_id) return;
  const spine = new SpineClient({ sessionId: input.session_id, timeoutMs: TIMEOUT_MS });
  const cwd = input.cwd || process.cwd();

  switch (event) {
    case 'session-start': {
      const toplevel = git(cwd, ['rev-parse', '--show-toplevel']);
      // Worktrees share the main checkout's remotes, so they land in the same project.
      const firstRemote = git(cwd, ['remote'])?.split('\n')[0];
      const remote =
        git(cwd, ['remote', 'get-url', 'origin']) ?? (firstRemote ? git(cwd, ['remote', 'get-url', firstRemote]) : null);
      const branch = git(cwd, ['branch', '--show-current']);
      const host = hostname().replace(/\.local$/, '');
      const pid = findClaudePid();
      const headless = isHeadless();
      await spine.register({
        session_id: input.session_id,
        host,
        cwd,
        git_remote: remote,
        git_toplevel: toplevel,
        branch,
        // A /rename (e.g. on a resumed session) beats SPINE_AGENT_NAME, which beats repo@branch.
        session_name:
          readCustomTitle(input.transcript_path, input.session_id) ||
          process.env.SPINE_AGENT_NAME ||
          `${basename(toplevel || cwd)}${branch ? `@${branch}` : ''}`,
        kind: headless ? 'claude-code-headless' : 'claude-code',
        terminal: headless ? null : detectTerminal(pid),
      });
      if (pid) writeSessionFile(pid, input.session_id);
      const inbox = await spine.inbox();
      writeCursor(input.session_id, inbox.cursor);
      emitContext('SessionStart', formatInbox(inbox, true, spine.url));
      break;
    }

    case 'prompt-submit': {
      clearWaitingFlag(input.session_id);
      setDelegating(input.session_id, false);
      // /rename runs no hook of its own, so pick the new name up on the next prompt or turn end.
      const title = readCustomTitle(input.transcript_path, input.session_id);
      await spine.patchSelf({ waiting: null, ...(title ? { session_name: title } : {}) });
      const since = readCursor(input.session_id);
      const inbox = await spine.inbox(since);
      writeCursor(input.session_id, inbox.cursor);
      emitContext('UserPromptSubmit', formatInbox(inbox, since === undefined, spine.url));
      break;
    }

    case 'tool-used': {
      // Runs after every tool call; only talks to Spine if a permission prompt marked us waiting.
      if (!hasWaitingFlag(input.session_id)) break;
      clearWaitingFlag(input.session_id);
      await spine.patchSelf({ waiting: null });
      break;
    }

    case 'notification': {
      if (isHeadless()) break; // nobody to wait on
      setWaitingFlag(input.session_id);
      // The idle reminder ("Claude is waiting for your input") says less than the Stop hook's
      // summary of the turn, so keep that. A permission prompt replaces it: it's what blocks now.
      const idle = input.notification_type === 'idle_prompt' || /waiting for your input/i.test(input.message ?? '');
      await spine.patchSelf({ waiting: input.message || 'needs your attention', keep_reason: idle });
      break;
    }

    case 'stop': {
      if (isHeadless()) break; // an unattended run never waits on Felipe
      // keep_reason: a specific reason from spine_wait_on_user beats the generic one.
      // Tabs get moved and closed, so re-check where this session sits at every turn end.
      const title = readCustomTitle(input.transcript_path, input.session_id);
      const terminal = detectTerminal(findClaudePid());
      // Background subagents still running: the session waits on them, not on Felipe.
      const running = runningSubagents(input.session_id);
      setDelegating(input.session_id, running > 0);
      await spine.patchSelf({
        ...(running
          ? { delegating: delegatingReason(running) }
          : { waiting: summarizeTurn(input.last_assistant_message) ?? 'turn finished, awaiting your input', keep_reason: true }),
        ...(title ? { session_name: title } : {}),
        ...(terminal ? { terminal } : {}),
      });
      break;
    }

    case 'subagent-start': {
      if (input.agent_id) addSubagent(input.session_id, input.agent_id);
      break;
    }

    case 'subagent-stop': {
      if (!input.agent_id) break;
      const { running, delegating } = removeSubagent(input.session_id, input.agent_id);
      // Only talk to Spine if Stop reported this session as delegating. With none left,
      // the session resumes to read the results, and its own Stop decides what comes next.
      if (delegating) await spine.patchSelf(running ? { delegating: delegatingReason(running) } : { waiting: null });
      break;
    }

    case 'session-end': {
      await spine.end();
      const pid = findClaudePid();
      if (pid) removeSessionFile(pid, input.session_id);
      removeCursor(input.session_id);
      clearWaitingFlag(input.session_id);
      clearSubagents(input.session_id);
      break;
    }
  }
}

main()
  .catch((err) => {
    if (process.env.SPINE_DEBUG) process.stderr.write(`[spine hook] ${err?.stack || err}\n`);
  })
  .finally(() => process.exit(0));
