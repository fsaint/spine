import { atom, read, update } from 'claude-code'
import type { EngineInterface as $, On } from 'claude-code'

import type { FocusAgent, Jump, JumpRow, SnapshotCache } from '../types'

// /spine-jump: the Claude sessions running in iTerm2 tabs, as a list in the
// focus pane, and a jump to the one picked.
//
// One AppleScript lists every split with its tty, one ps names the claude
// process on each tty, and the session file the SessionStart hook wrote names
// its Spine agent; the names come from the snapshot the pane already caches.
// A jump selects the split's window, tab and split by iTerm2's id of the split.
// The list is scanned when asked for and, while it is open, every SCAN_MS.
// Nothing here runs unless the person opens the list or types the command.

/** While the list is open it is scanned again this often; one scan takes about 2 s with 30 tabs. */
export const SCAN_MS = 10_000

// Change the tag when Jump's fields change. focus.tsx draws from the same value through an atom of its
// own (a drawing reads only an atom written in its own file), made from these two.
export const JUMP_SHAPE = 'jump-1'
export const JUMP_EMPTY: Jump = { open: false, at: null, rows: [], note: null }
const jumpList = atom({ plugin: 'spine', key: 'jump' } as const, JUMP_EMPTY, { shape: JUMP_SHAPE })

/** One line per split: `window|tab|id|tty`, windows and tabs counted from 1. */
const LIST = `tell application "iTerm2"
  set out to ""
  set wi to 0
  repeat with w in windows
    set wi to wi + 1
    set ti to 0
    repeat with t in tabs of w
      set ti to ti + 1
      repeat with s in sessions of t
        set out to out & wi & "|" & ti & "|" & (id of s) & "|" & (tty of s) & linefeed
      end repeat
    end repeat
  end repeat
  return out
end tell`

/** argv: the split's id. Brings its window, tab and split to the front; "gone" when no split has the id. */
const SELECT = `on run argv
  set theId to item 1 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if (id of s as text) is theId then
            tell w to select
            tell t to select
            tell s to select
            activate
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "gone"
end run`

export type Split = { win: number; tab: number; termId: string; tty: string }

/** The splits LIST printed; `tty` without `/dev/`. */
export function parseSplits(out: string): Split[] {
  const splits: Split[] = []
  for (const line of out.split('\n')) {
    const m = /^(\d+)\|(\d+)\|([^|]+)\|\/dev\/(\S+)$/.exec(line.trim())
    if (m) splits.push({ win: Number(m[1]), tab: Number(m[2]), termId: m[3]!, tty: m[4]! })
  }
  return splits
}

/** tty -> the pids of the claude processes on it, from `ps -ax -o tty=,pid=,comm=`. */
export function claudePids(ps: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const line of ps.split('\n')) {
    const m = /^\s*(\S+)\s+(\d+)\s+(.+)$/.exec(line)
    if (!m || !(m[3]!.trim().split('/').pop() ?? '').startsWith('claude')) continue
    out.set(m[1]!, [...(out.get(m[1]!) ?? []), m[2]!])
  }
  return out
}

/** What a row says of its session's state: `waiting 4m`, else the status. */
function statusOf(a: FocusAgent, now: number): string {
  if (a.status !== 'waiting' || !a.waiting_since) return a.status
  const s = Math.max(0, Math.round((now - Date.parse(a.waiting_since)) / 1000))
  return `waiting ${s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`}`
}

/** One row per split with a Claude session, in tab order; names and status from the snapshot when it has them. */
export function jumpRows(found: readonly (Split & { agentId: string })[], snap: SnapshotCache | null, now: number): JumpRow[] {
  const wins = new Set(found.map(f => f.win)).size
  return [...found]
    .sort((a, b) => a.win - b.win || a.tab - b.tab)
    .map(f => {
      const a = snap?.agents.find(x => x.id === f.agentId) ?? snap?.extra[f.agentId]
      return {
        termId: f.termId,
        agentId: f.agentId,
        where: `${wins > 1 ? `w${f.win} ` : ''}tab ${f.tab}`,
        name: a?.session_name ?? f.agentId.slice(0, 8),
        project: a?.project_name ?? null,
        status: a ? statusOf(a, now) : null,
        objective: a?.objective ?? null,
      }
    })
}

/** The rows as aligned lines, numbered from 1: ` 3  tab 12  fix-login  spine · waiting 4m`. */
export function jumpLines(rows: readonly JumpRow[], columns = 100): string[] {
  const n = String(rows.length).length
  const where = Math.max(0, ...rows.map(r => r.where.length))
  const name = Math.min(Math.max(1, ...rows.map(r => r.name.length)), 32)
  return rows.map((r, i) => {
    const label = r.name.length > name ? `${r.name.slice(0, name - 1)}…` : r.name.padEnd(name)
    const rest = [r.project, r.status].filter(Boolean).join(' · ')
    const line = `${String(i + 1).padStart(n)}  ${r.where.padEnd(where)}  ${label}  ${rest}`.trimEnd()
    return line.length > columns ? `${line.slice(0, Math.max(1, columns - 1))}…` : line
  })
}

/** The rows `/spine-jump <what>` names: a row's number, else every row whose name, project or objective holds the text. */
export function matchRows(rows: readonly JumpRow[], what: string): JumpRow[] {
  const q = what.trim().toLowerCase()
  if (!q) return []
  if (/^\d+$/.test(q)) {
    const row = rows[Number(q) - 1]
    return row ? [row] : []
  }
  const exact = rows.filter(r => r.name.toLowerCase() === q)
  if (exact.length) return exact
  return rows.filter(r => [r.name, r.project ?? '', r.objective ?? ''].some(s => s.toLowerCase().includes(q)))
}

async function run($: $, argv: string[], timeoutMs: number): Promise<string | null> {
  try {
    const r = await $.process.run(argv, { timeoutMs })
    return r.exitCode === 0 ? r.stdout.trim() : null
  } catch {
    return null
  }
}

async function readJson<T>($: $, path: string): Promise<T | null> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return null
  }
}

let scanning = false

/** Lists the sessions now, into the atom the pane draws. Never throws; a failed scan leaves a note. */
export async function scan($: $): Promise<Jump> {
  if (scanning) return read($, jumpList)
  scanning = true
  try {
    const now = await $.clock.now()
    const home = await $.env.get('HOME')
    const listed = home ? await run($, ['osascript', '-e', LIST], 8000) : null
    if (!home || listed === null) return await update($, jumpList, j => ({ ...j, at: now, rows: [], note: "couldn't list iTerm2's tabs" }))
    const splits = parseSplits(listed)
    const pids = claudePids((await run($, ['ps', '-ax', '-o', 'tty=,pid=,comm='], 3000)) ?? '')
    const found: (Split & { agentId: string })[] = []
    for (const s of splits) {
      for (const pid of pids.get(s.tty) ?? []) {
        const id = (await readJson<{ session_id?: unknown }>($, `${home}/.config/spine/sessions/${pid}.json`))?.session_id
        if (typeof id !== 'string') continue
        found.push({ ...s, agentId: id })
        break
      }
    }
    const rows = jumpRows(found, await readJson<SnapshotCache>($, `${home}/.config/spine/snapshot.json`), now)
    return await update($, jumpList, j => ({ ...j, at: now, rows, note: rows.length ? null : 'no Claude sessions in iTerm2 tabs' }))
  } catch {
    return read($, jumpList)
  } finally {
    scanning = false
  }
}

/** Called from the pane's poll: scans again while the list is open and its rows are older than SCAN_MS. */
export async function refreshJump($: $, now: number) {
  const j = await read($, jumpList)
  if (j.open && (j.at === null || now - j.at > SCAN_MS || j.at > now)) void scan($)
}

/** Opens or closes the list in the pane; opening scans. */
export async function toggleJump($: $) {
  const j = await update($, jumpList, x => ({ ...x, open: !x.open, note: null }))
  if (j.open) await scan($)
}

/** Brings a row's tab to the front and closes the list; what came of it, in a few words. */
export async function jumpTo($: $, row: JumpRow): Promise<string> {
  const out = await run($, ['osascript', '-e', SELECT, row.termId], 8000)
  if (out === 'ok') {
    await update($, jumpList, j => ({ ...j, open: false, note: null }))
    return `Jumped to ${row.name} (${row.where})`
  }
  const note = out === 'gone' ? `${row.name}: that tab is closed` : "couldn't reach iTerm2"
  await update($, jumpList, j => ({ ...j, note, rows: out === 'gone' ? j.rows.filter(r => r.termId !== row.termId) : j.rows }))
  return note
}

/**
 * Jumps to the tab a session runs in, by its Spine id: from the rows already listed when
 * they have it, else after one scan. What came of it, in a few words.
 */
export async function jumpToAgent($: $, agentId: string, name: string): Promise<string> {
  const known = (await read($, jumpList)).rows.find(r => r.agentId === agentId)
  if (known) {
    const out = await jumpTo($, known)
    if (out.startsWith('Jumped')) return out
  }
  // Not listed yet, or its tab was moved or closed since: look again.
  const row = (await scan($)).rows.find(r => r.agentId === agentId)
  return row ? jumpTo($, row) : `${name}: not in an iTerm2 tab on this Mac`
}

const HOW = 'Press one in the Spine pane, or /spine-jump <number or name>.'

export function registerJump(on: On): void {
  on('command.run', { command: 'spine-jump' }, async ($, e) => {
    const j = await scan($)
    const display = { isTextDisplayOnly: true as const }
    if (!j.rows.length) return { text: `Jump: ${j.note ?? 'no Claude sessions in iTerm2 tabs'}.`, ...display }
    const what = e.args.trim()
    if (!what) {
      await update($, jumpList, x => ({ ...x, open: true }))
      // The pane's id and title as focus.tsx opens it; focus.tsx can't be imported (cycle).
      await $.ui.open({ id: 'spine-focus', title: 'Spine focus' }).catch(() => undefined)
      return { text: [`${j.rows.length} Claude session${j.rows.length === 1 ? '' : 's'} in iTerm2. ${HOW}`, ...jumpLines(j.rows)].join('\n'), ...display }
    }
    const hits = matchRows(j.rows, what)
    if (hits.length === 1) return { text: await jumpTo($, hits[0]!), ...display }
    if (!hits.length) return { text: [`No session matches "${what}".`, ...jumpLines(j.rows)].join('\n'), ...display }
    // Numbered as in the whole list, so the number typed next names the same row.
    const all = jumpLines(j.rows)
    return { text: [`${hits.length} sessions match "${what}"; say which by number:`, ...hits.map(h => all[j.rows.indexOf(h)]!)].join('\n'), ...display }
  })
}
