import { atom, read, update } from 'claude-code'
import type { EngineInterface as $, Register } from 'claude-code'

import type { Focus, FocusAgent, FocusArtifact, FocusCache } from '../types'
import { bannerLines, bannerName } from './banner'

// The focus pane: follows the focused iTerm2 tab and shows its Spine session
// and the newest artifacts in its project.
//
// Tab tty (AppleScript) -> the claude process on that tty (ps) -> the session
// file the SessionStart hook wrote -> the Spine agent. Every session runs this
// module, so they share one probe through ~/.config/spine/focus.json: whoever
// finds it stale refreshes it, the rest just read it. A session whose pane is
// not drawn does nothing. Every step fails quiet; nothing here blocks a turn.

const PANE = 'spine-focus'
const POLL_MS = 1500
/** A probe younger than this is reused as is. */
const PROBE_MS = 1200
/** The same agent is refetched at most this often. */
const REFETCH_MS = 5000
const EMPTY: Focus = { agent: null, artifacts: [], note: null, updatedAt: null }

// Change the tag when Focus's fields change: it declines what an earlier version stored.
const focus = atom({ plugin: 'spine', key: 'focus' } as const, EMPTY, { shape: 'focus-1' })

let busy = false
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

async function loadConfig($: $) {
  if (config) return config
  const h = await home($)
  const c = h ? await readJson<{ url?: unknown; token?: unknown }>($, `${h}/.config/spine/config.json`) : null
  if (c && typeof c.url === 'string' && typeof c.token === 'string') config = { url: c.url.replace(/\/+$/, ''), token: c.token }
  return config
}

/** The Spine agent id of the session in the focused iTerm2 tab; null for none, undefined when iTerm2 isn't in front. */
async function focusedAgentId($: $, h: string): Promise<string | null | undefined> {
  const front = await sh($, ['sh', '-c', 'lsappinfo info -only name "$(lsappinfo front)"'])
  if (!front || !/"iTerm2"/.test(front)) return undefined
  const tty = await sh($, ['osascript', '-e', 'tell application "iTerm2" to get tty of current session of current window'])
  const m = tty && /^\/dev\/(ttys\d+)$/.exec(tty)
  if (!m) return null
  const ps = await sh($, ['ps', '-t', m[1], '-o', 'pid=,comm='])
  if (!ps) return null
  for (const line of ps.split('\n')) {
    const p = /^\s*(\d+)\s+(.+)$/.exec(line)
    if (!p || !(p[2].trim().split('/').pop() ?? '').startsWith('claude')) continue
    const id = (await readJson<{ session_id?: unknown }>($, `${h}/.config/spine/sessions/${p[1]}.json`))?.session_id
    if (typeof id === 'string') return id
  }
  return null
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

async function show($: $, next: Focus) {
  await update($, focus, prev => {
    const same = JSON.stringify({ ...prev, updatedAt: null }) === JSON.stringify({ ...next, updatedAt: null })
    return same ? prev : next
  })
}

/** Probes focus and fetches its agent, reusing what the cache still holds. */
async function refresh($: $, h: string, cache: FocusCache | null, now: number): Promise<FocusCache> {
  const found = await focusedAgentId($, h)
  let note: string | null = null
  let target = cache?.agent?.id ?? null
  if (found === undefined) note = 'iTerm2 not frontmost'
  else if (found === null) {
    target = null
    note = 'no Claude session in this tab'
  } else target = found

  let { agent, artifacts, fetchedAt } = cache ?? { ...EMPTY, fetchedAt: 0 }
  if (!target) {
    agent = null
    artifacts = []
  } else if (target !== agent?.id || now - fetchedAt > REFETCH_MS) {
    agent = (await get<{ agent: FocusAgent }>($, `/agents/${encodeURIComponent(target)}`))?.agent ?? null
    artifacts = []
    if (agent) {
      const a = await get<{ artifacts: FocusArtifact[] }>($, `/artifacts?project=${encodeURIComponent(agent.project_id)}`)
      artifacts = (a?.artifacts ?? []).slice(0, 8)
    } else note = 'session not known to Spine'
    fetchedAt = now
  }
  return { agent, artifacts, note, updatedAt: new Date().toISOString(), probedAt: now, fetchedAt }
}

/**
 * After a /rename: tell Spine now rather than at the next prompt, and patch the
 * name wherever this session is on show, so every pane picks it up at once.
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
  const path = h ? `${h}/.config/spine/focus.json` : null
  const cache = path ? await readJson<FocusCache>($, path) : null
  if (path && cache?.agent?.id === self) {
    try {
      await $.fs.write(path, JSON.stringify({ ...cache, agent: { ...cache.agent, session_name: name } }))
    } catch {
      // next refetch has it
    }
  }
  await update($, focus, f => (f.agent?.id === self ? { ...f, agent: { ...f.agent, session_name: name } } : f))
}

async function poll($: $) {
  if (busy) return
  busy = true
  try {
    const pane = (await $.ui.panes()).find(p => p.id === PANE)
    if (!pane?.isPlaced) return
    const h = await home($)
    if (!h) return
    const path = `${h}/.config/spine/focus.json`
    const now = await $.clock.now()
    let cache = await readJson<FocusCache>($, path)
    // A stamp from the future (clock skew, a stale file) counts as stale too.
    if (!cache || typeof cache.probedAt !== 'number' || now - cache.probedAt > PROBE_MS || cache.probedAt > now) {
      cache = await refresh($, h, cache, now)
      try {
        await $.fs.write(path, JSON.stringify(cache))
      } catch {
        // another session will write it
      }
    }
    const { probedAt: _p, fetchedAt: _f, ...shown } = cache
    await show($, shown)
  } finally {
    busy = false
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
    const room = Math.max(0, rows - 8 - (big.length ? big.length + 1 : 0))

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
        {a.last_progress && <Text dimColor wrap="truncate-end">↳ {a.last_progress}</Text>}
        {f.note && <Text color="warning" wrap="truncate-end">({f.note})</Text>}
        <Text> </Text>
        <Text bold>Artifacts · {a.project_name}</Text>
        {f.artifacts.length === 0 && <Text dimColor>none yet</Text>}
        {f.artifacts.slice(0, room).map(x => (
          <Text wrap="truncate-end" dimColor={x.agent_id !== a.id}>
            {pad(age(x.created_at), 4)} {x.name}
          </Text>
        ))}
      </Box>
    )
  })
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
