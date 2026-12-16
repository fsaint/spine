import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { resetPainted, tabColorEscape } from './tabcolor'

/** Every tty written to, with the escape. */
const writes: { seq: string; tty: string }[] = []
/** The plugin's store. */
const stored: Record<string, unknown> = {}
/** PATCHes sent to Spine. */
const patches: { session: unknown; body: unknown }[] = []

type World = {
  /** This session's tty, or null outside a terminal. */
  tty: string | null
  /** Snapshot: session id -> project id. */
  projects?: Record<string, string>
  /** `ps -ax -o tty=,pid=,comm=`. */
  psAll?: string
  /** pid -> session id. */
  sessions?: Record<string, string>
  /** What the store holds already. */
  store?: Record<string, unknown>
  /** The project color Spine answers for this session; undefined: Spine does not know it. */
  spineColor?: string | null
}

function world(on: On, w: World) {
  writes.length = 0
  patches.length = 0
  resetPainted()
  mock.env(on, { HOME: '/home/me' })
  on('http.fetch', (_, e) => {
    if (e.init?.method === 'PATCH') {
      patches.push({ session: e.init.headers?.['x-spine-session'], body: JSON.parse(e.init.body ?? '{}') })
      return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
    }
    if (e.url.endsWith('/agents/self') && w.spineColor !== undefined) {
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ agent: { id: 'me' }, project: { id: 'p1', color: w.spineColor } }) } }
    }
    return { value: { status: 404, ok: false, headers: {}, text: '{}' } }
  })
  for (const k of Object.keys(stored)) delete stored[k]
  Object.assign(stored, w.store ?? {})
  on('store.get', (_, e) => ({ value: stored[e.key] }))
  on('store.set', (_, e) => {
    stored[e.key] = e.value
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    delete stored[e.key]
    return { value: undefined }
  })
  // What the focus pane's session.start does before it tints.
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'narrow' } }))
  on('ui.panes', () => ({ value: [] }))
  on('session.id', () => ({ value: 'me' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.read', (_, e) => {
    if (e.path === '/home/me/.config/spine/config.json') return { value: JSON.stringify({ url: 'https://spine.test', token: 't' }) }
    if (e.path === '/home/me/.config/spine/snapshot.json' && w.projects) return { value: JSON.stringify({ at: 0, agents: [], artifacts: [], projects: w.projects, extra: {} }) }
    const m = /sessions\/(\d+)\.json$/.exec(e.path)
    if (m && w.sessions?.[m[1]!]) return { value: JSON.stringify({ session_id: w.sessions[m[1]!] }) }
    throw new Error('ENOENT')
  })
  on('process.run', (_, e) => {
    const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const [cmd, , script = '', , seq = '', ...ttys] = e.argv
    if (cmd === 'sh' && script.includes('printf')) {
      for (const tty of ttys) writes.push({ seq, tty })
      return ok('')
    }
    if (cmd === 'sh') return w.tty ? ok(`${w.tty}\n`) : ok('', 1)
    if (cmd === 'ps') return ok(w.psAll ?? '')
    return ok('')
  })
  // The built-in /color stands in here as a command that answers.
  on('command.run', { command: 'color' }, () => ({ text: 'Session color set' }))
}

const run = (args: string) => ({ command: 'color', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } })
const settle = () => new Promise(res => setTimeout(res, 20))
const ttysOf = () => writes.map(w => w.tty).sort()

const PS = [
  'ttys001  101 claude', // me
  'ttys002  102 claude', // same project
  'ttys003  103 /usr/local/bin/claude', // other project
  'ttys004  104 zsh', // not claude
  'ttys005  105 claude', // same project, second tab
  '??       106 claude', // no tty
].join('\n')
const SESSIONS = { '101': 'me', '102': 'mate', '103': 'stranger', '105': 'mate2', '106': 'mate3' }
const PROJECTS = { me: 'p1', mate: 'p1', mate2: 'p1', mate3: 'p1', stranger: 'p2' }

test('/color tints every tab of the same project, keeps the color, and /color still answers', async ($: Engine, on) => {
  world(on, { tty: 'ttys001', psAll: PS, sessions: SESSIONS, projects: PROJECTS })
  const r = await $.command.run(run('pink'))
  expect(r.text).toContain('Session color set')
  await settle()
  expect(ttysOf()).toEqual(['ttys001', 'ttys002', 'ttys005'])
  expect(writes.every(w => w.seq === tabColorEscape('pink'))).toBe(true)
  expect(stored['tab-color:p1']).toBe('pink')
})

test('/color default resets the project tabs and forgets the color', async ($: Engine, on) => {
  world(on, { tty: 'ttys001', psAll: PS, sessions: SESSIONS, projects: PROJECTS, store: { 'tab-color:p1': 'red' } })
  await $.command.run(run('default'))
  await settle()
  expect(ttysOf()).toEqual(['ttys001', 'ttys002', 'ttys005'])
  expect(stored['tab-color:p1']).toBeUndefined()
})

test('a session Spine has not listed yet tints only its own tab', async ($: Engine, on) => {
  world(on, { tty: 'ttys001', psAll: PS, sessions: SESSIONS, projects: { mate: 'p1' } })
  await $.command.run(run('red'))
  await settle()
  expect(ttysOf()).toEqual(['ttys001'])
})

test('an unknown color writes nothing', async ($: Engine, on) => {
  world(on, { tty: 'ttys001', psAll: PS, sessions: SESSIONS, projects: PROJECTS })
  await $.command.run(run('ping'))
  await settle()
  expect(writes).toEqual([])
})

test('a new session in the project takes its color', async ($: Engine, on) => {
  world(on, { tty: 'ttys009', projects: PROJECTS, store: { 'tab-color:p1': 'cyan' } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await settle()
  expect(writes).toEqual([{ seq: tabColorEscape('cyan')!, tty: 'ttys009' }])
})

test('a new session in a project with no color writes nothing', async ($: Engine, on) => {
  world(on, { tty: 'ttys009', projects: PROJECTS })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await settle()
  expect(writes).toEqual([])
})

test('/color tells Spine the color as this session, default too', async ($: Engine, on) => {
  world(on, { tty: 'ttys001', psAll: PS, sessions: SESSIONS, projects: PROJECTS })
  await $.command.run(run('Pink'))
  await settle()
  expect(patches).toEqual([{ session: 'me', body: { color: 'pink' } }])
  await $.command.run(run('default'))
  await settle()
  expect(patches[1]).toEqual({ session: 'me', body: { color: 'default' } })
})

test('/color tells Spine even before the snapshot lists the session', async ($: Engine, on) => {
  world(on, { tty: 'ttys001', psAll: PS, sessions: SESSIONS, projects: {} })
  await $.command.run(run('red'))
  await settle()
  expect(patches).toEqual([{ session: 'me', body: { color: 'red' } }])
})

test('a tab on Linux (pts) takes the project color Spine has, and keeps it', async ($: Engine, on) => {
  const clock = mock.clock(on)
  world(on, { tty: 'pts/3', spineColor: 'green' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(10_000)
  await clock.settle()
  await settle()
  expect(writes).toEqual([{ seq: tabColorEscape('green')!, tty: 'pts/3' }])
  expect(stored['tab-color:p1']).toBe('green')
  // Unchanged on Spine: nothing more is written.
  await clock.advance(10_000)
  await clock.settle()
  await settle()
  expect(writes).toHaveLength(1)
})

test('a tab follows the project color being cleared, and one never colored is left alone', async ($: Engine, on) => {
  const clock = mock.clock(on)
  world(on, { tty: 'ttys009', projects: PROJECTS, store: { 'tab-color:p1': 'cyan' }, spineColor: null })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await settle()
  await clock.advance(10_000)
  await clock.settle()
  await settle()
  expect(writes).toEqual([
    { seq: tabColorEscape('cyan')!, tty: 'ttys009' },
    { seq: tabColorEscape('default')!, tty: 'ttys009' },
  ])
  expect(stored['tab-color:p1']).toBeUndefined()
})

test('a session with no color anywhere writes nothing', async ($: Engine, on) => {
  const clock = mock.clock(on)
  world(on, { tty: 'ttys009', spineColor: null })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(10_000)
  await clock.settle()
  await settle()
  expect(writes).toEqual([])
})

test('escapes', () => {
  expect(tabColorEscape('red')).toBe('\x1b]6;1;bg;red;brightness;220\x07\x1b]6;1;bg;green;brightness;50\x07\x1b]6;1;bg;blue;brightness;47\x07')
  expect(tabColorEscape(' Default ')).toBe('\x1b]6;1;bg;*;default\x07')
  expect(tabColorEscape('ping')).toBeNull()
})
