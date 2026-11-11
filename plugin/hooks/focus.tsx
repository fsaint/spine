import { atom, read, update } from 'claude-code'
import type { EngineInterface as $, Register } from 'claude-code'

import type { Focus, FocusAgent, FocusArtifact, FocusCache, SnapshotCache } from '../types'
import { bannerLines, bannerName } from './banner'

// The focus pane: follows the focused iTerm2 tab and shows its Spine session
// and the newest artifacts in its project.
//
// Tab tty (AppleScript) -> the claude process on that tty (ps) -> the session
// file the SessionStart hook wrote -> the Spine agent. Every session runs this
// module, so they share two caches under ~/.config/spine/:
//   focus.json     which agent is focused; reprobed when older than PROBE_MS
//   snapshot.json  agents and artifacts from /api/snapshot; refreshed every SNAP_MS
// Whoever finds a cache stale refreshes it, the rest just read it. A switch is
// drawn from snapshot.json, so no request sits between a tab switch and the
// pane. A session whose pane is not drawn does nothing. Every step fails
// quiet; nothing here blocks a turn.

const PANE = 'spine-focus'
const POLL_MS = 500
/** A probe younger than this is reused as is. */
const PROBE_MS = 400
/** The snapshot is refreshed at most this often... */
const SNAP_MS = 4000
/** ...or after this long when it lacks the focused agent. */
const MISS_MS = 1000
const EMPTY: Focus = { agent: null, artifacts: [], note: null, updatedAt: null }

// Change the tag when Focus's fields change: it declines what an earlier version stored.
const focus = atom({ plugin: 'spine', key: 'focus' } as const, EMPTY, { shape: 'focus-1' })

let probing = false
let fetching = false
let config: { url: string; token: string } | null = null
let homeDir: string | null = null

async function sh($: $, argv: string[]): Promise<string | null> {
  try {
    const r = await $.process.run(argv, { timeoutMs: 2000 })
    return r.exitCode === 0 ? r.stdout.trim() || null : null
  } catch {
    return null
  }
}

async function home($: $): Promise<string | null> {
  homeDir ??= (await $.env.get('HOME')) ?? null
  return homeDir
}

async function readJson<T>($: $, path: string): Promise<T | null> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return null
  }
}

async function writeJson($: $, path: string, value: unknown) {
  try {
    await $.fs.write(path, JSON.stringify(value))
  } catch {
    // another session will write it
  }
}

async function loadConfig($: $) {
  if (config) return config
  const h = await home($)
  const c = h ? await readJson<{ url?: unknown; token?: unknown }>($, `${h}/.config/spine/config.json`) : null
  if (c && typeof c.url === 'string' && typeof c.token === 'string') config = { url: c.url.replace(/\/+$/, ''), token: c.token }
  return config
}

async function sessionOf($: $, h: string, pid: string): Promise<string | null> {
  const id = (await readJson<{ session_id?: unknown }>($, `${h}/.config/spine/sessions/${pid}.json`))?.session_id
  return typeof id === 'string' ? id : null
}

/**
 * Probes which agent is focused. The tty is resolved through ps every time: a
 * session file outlives a claude that crashed, and ttys are dealt out again
 * after a restart, so a remembered tty -> session pairing can name a dead one.
 */
async function probe($: $, h: string, prev: FocusCache | null, now: number): Promise<FocusCache> {
  const done = (targetId: string | null, note: string | null): FocusCache => ({ probedAt: now, targetId, note })
  const front = await sh($, ['sh', '-c', 'lsappinfo info -only name "$(lsappinfo front)"'])
  if (!front || !/"iTerm2"/.test(front)) return done(prev?.targetId ?? null, 'iTerm2 not frontmost')
  const tty = await sh($, ['osascript', '-e', 'tell application "iTerm2" to get tty of current session of current window'])
  const m = tty && /^\/dev\/(ttys\d+)$/.exec(tty)
  if (!m) return done(null, 'no Claude session in this tab')
  const ps = await sh($, ['ps', '-t', m[1], '-o', 'pid=,comm='])
  for (const line of (ps ?? '').split('\n')) {
    const p = /^\s*(\d+)\s+(.+)$/.exec(line)
    if (!p || !(p[2].trim().split('/').pop() ?? '').startsWith('claude')) continue
    const id = await sessionOf($, h, p[1])
    if (id) return done(id, null)
  }
  return done(null, 'no Claude session in this tab')
}

async function get<T>($: $, path: string): Promise<T | null> {
  const c = await loadConfig($)
  if (!c) return null
  try {
    const r = await $.http.fetch(c.url + path, { headers: { authorization: `Bearer ${c.token}` } })
    return r.ok ? (JSON.parse(r.text) as T) : null
  } catch {
    return null
  }
}

/** One /api/snapshot, kept to what the pane draws; plus the focused agent if the snapshot lacks it. */
async function fetchSnapshot($: $, path: string, targetId: string | null, now: number) {
  const snap = await get<{ agents: FocusAgent[]; artifacts: FocusArtifact[]; directory: { id: string; project_id: string }[] }>($, '/api/snapshot')
  if (!snap) return
  const next: SnapshotCache = {
    at: now,
    agents: snap.agents,
    artifacts: snap.artifacts,
    projects: Object.fromEntries(snap.directory.map(d => [d.id, d.project_id])),
    extra: {},
  }
  if (targetId && !next.agents.some(a => a.id === targetId)) {
    // Offline, or registered after the snapshot was taken.
    const one = (await get<{ agent: FocusAgent }>($, `/agents/${encodeURIComponent(targetId)}`))?.agent
    if (one) next.extra[one.id] = one
  }
  await writeJson($, path, next)
}

function compose(f: FocusCache, snap: SnapshotCache | null): Focus {
  const id = f.targetId
  const agent = (id && (snap?.agents.find(a => a.id === id) ?? snap?.extra[id])) || null
  const artifacts = agent && snap ? snap.artifacts.filter(x => x.agent_id && snap.projects[x.agent_id] === agent.project_id).slice(0, 8) : []
  const note = f.note ?? (id && !agent && snap ? 'session not known to Spine' : null)
  return { agent, artifacts, note, updatedAt: new Date().toISOString() }
}

async function show($: $, next: Focus) {
  await update($, focus, prev => {
    const same = JSON.stringify({ ...prev, updatedAt: null }) === JSON.stringify({ ...next, updatedAt: null })
    return same ? prev : next
  })
}

/** A stamp from the future (clock skew, a stale file) counts as stale too. */
function stale(at: number | undefined, now: number, ms: number): boolean {
  return typeof at !== 'number' || now - at > ms || at > now
}

/**
 * After a /rename: tell Spine now rather than at the next prompt, and patch the
 * name into the snapshot cache, so every pane picks it up at once.
 */
async function renamed($: $, name: string) {
  const self = await $.session.id()
  const c = await loadConfig($)
  if (c) {
    try {
      await $.http.fetch(`${c.url}/agents/self`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${c.token}`, 'x-spine-session': self, 'content-type': 'application/json' },
        body: JSON.stringify({ session_name: name }),
      })
    } catch {
      // the hooks sync it at the next prompt anyway
    }
  }
  const h = await home($)
  const path = h ? `${h}/.config/spine/snapshot.json` : null
  const snap = path ? await readJson<SnapshotCache>($, path) : null
  if (path && snap) {
    const patch = (a: FocusAgent) => (a.id === self ? { ...a, session_name: name } : a)
    await writeJson($, path, {
      ...snap,
      agents: snap.agents.map(patch),
      extra: Object.fromEntries(Object.entries(snap.extra).map(([k, a]) => [k, patch(a)])),
    })
  }
  await update($, focus, f => (f.agent?.id === self ? { ...f, agent: { ...f.agent, session_name: name } } : f))
}

async function poll($: $) {
  if (probing) return
  probing = true
  try {
    const pane = (await $.ui.panes()).find(p => p.id === PANE)
    if (!pane?.isPlaced) return
    const h = await home($)
    if (!h) return
    const focusPath = `${h}/.config/spine/focus.json`
    const snapPath = `${h}/.config/spine/snapshot.json`
    const now = await $.clock.now()
    let f = await readJson<FocusCache>($, focusPath)
    if (!f || stale(f.probedAt, now, PROBE_MS)) {
      f = await probe($, h, f, now)
      await writeJson($, focusPath, f)
    }
    // Draw from what is cached first; fetch after, off the switch path.
    const snap = await readJson<SnapshotCache>($, snapPath)
    await show($, compose(f, snap))
    const missing = !!f.targetId && !snap?.agents.some(a => a.id === f!.targetId) && !snap?.extra[f.targetId]
    if (!fetching && (!snap || stale(snap.at, now, missing ? MISS_MS : SNAP_MS))) {
      fetching = true
      const target = f.targetId
      void fetchSnapshot($, snapPath, target, now)
        .then(async () => {
          const fresh = await readJson<SnapshotCache>($, snapPath)
          const latest = (await readJson<FocusCache>($, focusPath)) ?? f!
          await show($, compose(latest, fresh))
        })
        .catch(() => undefined)
        .finally(() => {
          fetching = false
        })
    }
  } finally {
    probing = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'spine-focus', description: 'Show the Spine session in the focused iTerm2 tab' })
    void $.ui.open({ id: PANE, title: 'Spine focus' })
    $.clock.every(POLL_MS, () => void poll($))
    return next(e)
  })

  on('command.run', { command: 'spine-focus' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Spine focus' })
    return { text: 'Spine focus pane opened.' }
  })

  on('command.run', { command: 'rename' }, async ($, e, next) => {
    const done = await next(e)
    const name = e.args.trim().slice(0, 120)
    if (name) await renamed($, name)
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const f = await read($, focus)
    const a = f.agent
    const rows = Math.max(4, (e.viewport?.rows ?? 24) - 2)

    if (!a) {
      return (
        <Box flexDirection="column">
          <Text dimColor>{f.note ?? 'Focus an iTerm2 tab running Claude Code.'}</Text>
        </Box>
      )
    }

    const where = [a.terminal_app, a.terminal_tab].filter(Boolean).join(' · ')
    const status = a.status === 'waiting' && a.waiting_since ? `waiting ${age(a.waiting_since)}` : a.status
    const color = STATUS_COLOR[a.status] ?? 'subtle'
    const big = bannerLines(bannerName(a), Math.max(10, e.props.bodyColumns - 1)) ?? []
    const path = shortPath(a.cwd, homeDir, Math.max(10, e.props.bodyColumns - 1))
    const progress = a.last_progress ? wrapLines(a.last_progress, Math.max(10, e.props.bodyColumns - 3), 3) : []
    const room = Math.max(0, rows - 10 - (big.length ? big.length + 1 : 0) - Math.max(0, progress.length - 1))

    return (
      <Box flexDirection="column">
        {big.map(line => (
          <Text color="claude" bold>
            {line || ' '}
          </Text>
        ))}
        {big.length > 0 && <Text> </Text>}
        <Text bold wrap="truncate-end">{a.session_name ?? a.id.slice(0, 8)}</Text>
        <Text dimColor wrap="truncate-end">
          {a.project_name}
          {a.branch ? ` · ${a.branch}` : ''}
          {where ? ` · ${where}` : ''}
        </Text>
        <Text color={color} bold>
          ● {status}
        </Text>
        {a.status === 'waiting' && a.waiting_reason && <Text wrap="truncate-end">  {a.waiting_reason}</Text>}
        {a.current_task && <Text wrap="truncate-end">Task: {a.current_task}</Text>}
        {progress.map((line, i) => (
          <Text dimColor>
            {i ? '  ' : '↳ '}
            {line}
          </Text>
        ))}
        {f.note && <Text color="warning" wrap="truncate-end">({f.note})</Text>}
        <Text> </Text>
        <Text bold>Artifacts · {a.project_name}</Text>
        {f.artifacts.length === 0 && <Text dimColor>none yet</Text>}
        {f.artifacts.slice(0, room).map(x => (
          <Text wrap="truncate-end" dimColor={x.agent_id !== a.id}>
            {pad(age(x.created_at), 4)} {x.name}
          </Text>
        ))}
        <Text> </Text>
        <Text dimColor>{path}</Text>
      </Box>
    )
  })
}

/** `text` word-wrapped to `columns`, at most `max` lines; the last one ends in … when more was left. */
export function wrapLines(text: string, columns: number, max: number): string[] {
  const out: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word
    if (joined.length <= columns) {
      line = joined
      continue
    }
    if (line) out.push(line)
    // A word wider than the pane is broken across lines.
    for (; word.length > columns; word = word.slice(columns)) out.push(word.slice(0, columns))
    line = word
  }
  if (line) out.push(line)
  if (out.length <= max) return out
  const last = out[max - 1]
  return [...out.slice(0, max - 1), `${last.length >= columns ? last.slice(0, columns - 1).trimEnd() : last}…`]
}

/** `cwd` with the home folder as ~, cut from the left to fit `columns`: the last folders say the most. */
export function shortPath(cwd: string, home: string | null, columns: number): string {
  const p = home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd
  return p.length > columns ? `…${p.slice(p.length - columns + 1)}` : p
}

const STATUS_COLOR: Record<string, string> = {
  online: 'success',
  waiting: 'warning',
  delegating: 'suggestion',
  idle: 'subtle',
  offline: 'inactive',
}

function age(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.round(s / 60)}m`
  if (s < 86400) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86400)}d`
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : ' '.repeat(n - s.length) + s
}
