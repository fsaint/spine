import { atom, read, update } from 'claude-code'
import type { EngineInterface as $, On } from 'claude-code'

import type { Terminal } from '../types'

// The companion terminal: a real shell in an iTerm2 split under this session's
// tab, where the agent can leave a command for the user to run.
//
// The agent's tool types one line at the shell's prompt and never presses
// Enter: nothing runs until the user does. So the text may not carry a newline
// or any other control character, and it is refused while something other
// than a shell holds the terminal (an editor would take it as keystrokes).

export const TOOL = 'mcp__spine__terminal_paste'
const SHELLS = new Set(['zsh', 'bash', 'fish', 'sh', 'dash', 'ksh', 'tcsh', 'csh', 'nu', 'xonsh', 'pwsh', 'elvish'])
const MAX = 4000

// Change the tag when Terminal's fields change.
const terminal = atom({ plugin: 'spine', key: 'terminal' } as const, null as Terminal | null, { shape: 'terminal-1' })

/** The tty of the claude process this module runs in: the nearest ancestor that has one. */
export const OWN_TTY = `p=$PPID
while [ "\${p:-0}" -gt 1 ]; do
  t=$(ps -o tty= -p "$p" | tr -d ' ')
  case "$t" in ttys*) echo "$t"; exit 0;; esac
  p=$(ps -o ppid= -p "$p" | tr -d ' ')
done
exit 1`

/**
 * argv: this session's tty, the split's id from last time (or ""), the folder to start in.
 * Answers "open|id|tty" or "new|id|tty", or "nohost" when no iTerm2 session has the tty.
 * A new split starts in the folder, and the focus goes back to the session it was cut from.
 */
const ENSURE = `on run argv
  set theTty to item 1 of argv
  set savedId to item 2 of argv
  set theDir to item 3 of argv
  tell application "iTerm2"
    if savedId is not "" then
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (id of s as text) is savedId then return "open|" & (id of s) & "|" & (tty of s)
          end repeat
        end repeat
      end repeat
    end if
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if (tty of s as text) is theTty then
            tell s to set theNew to (split horizontally with same profile)
            -- A fifth of the tab's height. Where the window shrinks with the split, restoring
            -- its size scales both panes, so the split is first cut to an eighth: (T/8) / (T/2 + T/8) = 1/5.
            try
              set theBounds to bounds of w
              set total to (rows of s) + (rows of theNew)
              if total >= 20 then
                set rows of theNew to round (total * 0.2)
                delay 0.2
                if (bounds of w) is not theBounds then
                  set rows of theNew to round (total * 0.125)
                  delay 0.1
                  set bounds of w to theBounds
                end if
              end if
            end try
            tell theNew to write text "cd " & quoted form of theDir & " && clear"
            tell s to select
            return "new|" & (id of theNew) & "|" & (tty of theNew)
          end if
        end repeat
      end repeat
    end repeat
    return "nohost"
  end tell
end run`

/** argv: the split's id, the line. Clears what is at the prompt (ctrl-U), then types the line; no Enter. */
const PASTE = `on run argv
  set theId to item 1 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if (id of s as text) is theId then
            tell s to write text ((character id 21) & (item 2 of argv)) newline NO
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "gone"
end run`

async function run($: $, argv: string[], timeoutMs = 5000): Promise<string | null> {
  try {
    const r = await $.process.run(argv, { timeoutMs })
    return r.exitCode === 0 ? r.stdout.trim() : null
  } catch {
    return null
  }
}

/** Why `text` can't be pasted, or null when it can. */
export function refusal(text: string): string | null {
  if (!text.trim()) return 'Nothing to paste: the command is empty.'
  if (text.length > MAX) return `The command is too long (${text.length} characters; ${MAX} at most). Put it in a script file and paste the line that runs it.`
  // A newline would press Enter; a tab would complete; an escape could do anything.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text))
    return 'The command must be one line with no control characters (a newline would run it). Join steps with && or ; or put them in a script file.'
  return null
}

/** What holds the terminal besides a shell (`vim`, `ssh`, ...), or null at a prompt. From `ps -o stat=,comm=`. */
export function foreground(ps: string): string | null {
  for (const line of ps.split('\n')) {
    const m = /^\s*(\S+)\s+(.+)$/.exec(line)
    // A + in STAT: the process is in the terminal's foreground group.
    const [, stat = '', comm = ''] = m ?? []
    if (!stat.includes('+')) continue
    const name = (comm.trim().split('/').pop() ?? '').replace(/^-/, '')
    if (!SHELLS.has(name)) return name
  }
  return null
}

type Opened = { ok: true; terminal: Terminal; isNew: boolean } | { ok: false; reason: string }

/** Finds this session's split, or cuts one under its tab. */
export async function open($: $): Promise<Opened> {
  const tty = await run($, ['sh', '-c', OWN_TTY], 2000)
  if (!tty) return { ok: false, reason: 'This session has no terminal of its own to split.' }
  const saved = await read($, terminal)
  const cwd = await $.session.cwd().catch(() => '')
  const out = await run($, ['osascript', '-e', ENSURE, `/dev/${tty}`, saved?.id ?? '', cwd || '.'])
  if (out === null) return { ok: false, reason: 'iTerm2 did not answer. The terminal split needs iTerm2, and macOS permission for Claude Code to control it.' }
  const [state, id, at] = out.split('|')
  if (state === 'nohost' || !id || !at) return { ok: false, reason: 'This session is not running in an iTerm2 tab. The terminal split is iTerm2 only.' }
  const next: Terminal = { id, tty: at.replace(/^\/dev\//, '') }
  await update($, terminal, () => next)
  return { ok: true, terminal: next, isNew: state === 'new' }
}

/** Types `text` at the split's prompt, unsubmitted. Answers what to tell the model. */
export async function paste($: $, text: string): Promise<{ ok: boolean; text: string }> {
  const no = refusal(text)
  if (no) return { ok: false, text: no }
  const opened = await open($)
  if (!opened.ok) return { ok: false, text: opened.reason }
  const { tty, id } = opened.terminal
  // A new shell is busy for a moment with its startup files and the cd.
  let busy: string | null = null
  for (let i = 0; i < (opened.isNew ? 8 : 1); i++) {
    if (i) await $.clock.sleep(250)
    const ps = await run($, ['ps', '-t', tty, '-o', 'stat=,comm='], 2000)
    busy = ps === null ? 'something' : foreground(ps)
    if (!busy) break
  }
  if (busy) return { ok: false, text: `Not pasted: ${busy} is running in the terminal pane, and would take the text as keystrokes. Ask the user to finish or quit it, then try again.` }
  const out = await run($, ['osascript', '-e', PASTE, id, text])
  if (out !== 'ok') return { ok: false, text: 'Not pasted: the terminal pane closed. Try again to open a new one.' }
  return {
    ok: true,
    text: `Pasted at the prompt of the terminal pane${opened.isNew ? ' (just opened under this tab)' : ''}. It has NOT run: the user reviews it and presses Enter. Tell them it is there and what it does. You cannot read its output; ask the user for it if you need it.`,
  }
}

/** Declares the command and the tool; called from the module's one session.start hook. */
export async function declareTerminal($: $) {
  await $.command.register({ name: 'spine-terminal', description: 'Open a terminal pane under this tab (iTerm2) that the agent can paste commands into' })
  await $.tool.register({
    name: 'terminal_paste',
    description:
      "Types one command line at the prompt of the user's terminal pane, an iTerm2 split under this session's tab, WITHOUT pressing Enter. " +
      'The user reads it and runs it themselves. Use it to hand over a command the user should run in their own shell: an interactive login, ' +
      'something needing sudo or their credentials, a long-running dev server, or a command they asked to run themselves. ' +
      'Do not use it for commands you can run with your own tools. One line only, no newlines. Pasting again replaces a line still waiting at the prompt. ' +
      'You do not see the output. Opens the pane if it is not there.',
    inputSchema: {
      type: 'object',
      properties: { command: { type: 'string', description: 'The command line, exactly as it should appear at the prompt. One line.' } },
      required: ['command'],
    },
  })
}

export function registerTerminal(on: On) {
  on('command.run', { command: 'spine-terminal' }, async $ => {
    const opened = await open($)
    if (!opened.ok) return { text: opened.reason }
    return { text: opened.isNew ? 'Terminal pane opened under this tab.' : 'The terminal pane is already open.' }
  })

  on('tool.run', { tool: TOOL }, async ($, e) => {
    const command = typeof e.command === 'string' ? e.command.replace(/[\r\n]+$/, '') : ''
    const done = await paste($, command)
    return done.ok ? { result: done.text } : { deny: done.text }
  })
}
