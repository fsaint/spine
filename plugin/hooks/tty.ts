import type { EngineInterface as $ } from 'claude-code'

// The Claude session running on a tty: ps names the claude pid, and
// ~/.config/spine/sessions/<pid>.json names its session. ps is asked every time:
// a session file outlives a claude that crashed, and ttys are dealt out again
// after a restart, so a remembered pairing can name a dead session.

async function sh($: $, argv: string[]): Promise<string | null> {
  try {
    const r = await $.process.run(argv, { timeoutMs: 2000 })
    return r.exitCode === 0 ? r.stdout.trim() || null : null
  } catch {
    return null
  }
}

/** `tty` is like `ttys003`, without `/dev/`. */
export async function sessionOnTty($: $, home: string, tty: string): Promise<string | null> {
  const ps = await sh($, ['ps', '-t', tty, '-o', 'pid=,comm='])
  for (const line of (ps ?? '').split('\n')) {
    const p = /^\s*(\d+)\s+(.+)$/.exec(line)
    if (!p || !(p[2].trim().split('/').pop() ?? '').startsWith('claude')) continue
    try {
      const id = (JSON.parse(await $.fs.read(`${home}/.config/spine/sessions/${p[1]}.json`)) as { session_id?: unknown }).session_id
      if (typeof id === 'string') return id
    } catch {
      // no session file for this pid
    }
  }
  return null
}
