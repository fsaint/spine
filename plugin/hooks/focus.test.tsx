import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'spine',
  component: 'Pane',
  requestId: 'spine-focus',
  props: {
    title: 'Spine focus',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const


type World = { front: string; tty: string | null; ps: string; sessions: Record<string, string>; placed?: boolean }

const files: Record<string, string> = {}
let probes = 0
const patches: { url: string; session?: string; body?: string }[] = []
const requests: string[] = []

// Far more than three pane lines of summary.
const LONG = Array.from({ length: 60 }, (_, i) => `word${String(i + 1).padStart(2, '0')}`).join(' ')

const AGENTS: Record<string, { id: string; project_id: string } & Record<string, unknown>> = {
  'agent-a': {
    id: 'agent-a', project_id: 'p1', project_name: 'spine', session_name: 'hud work', cwd: '/x', branch: 'master',
    status: 'waiting', waiting_reason: 'needs your go', waiting_since: new Date().toISOString(), current_task: 'Redesign HUD',
    last_progress: 'drafted layout', terminal_app: 'iTerm2', terminal_tab: 'win 1 · tab 3', last_seen: new Date().toISOString(),
  },
  'agent-b': {
    id: 'agent-b', project_id: 'p2', project_name: 'helm', session_name: 'mail sweep', cwd: '/home/me/git/helm', branch: 'main',
    status: 'online', waiting_reason: null, waiting_since: null, current_task: 'Triage inbox', last_progress: LONG,
    terminal_app: 'iTerm2', terminal_tab: 'win 1 · tab 4', last_seen: new Date().toISOString(),
  },
  // Offline: not in the snapshot, only behind /agents/:id.
  'agent-c': {
    id: 'agent-c', project_id: 'p1', project_name: 'spine', session_name: 'old run', cwd: '/x', branch: 'master',
    status: 'offline', waiting_reason: null, waiting_since: null, current_task: null, last_progress: null,
    terminal_app: 'iTerm2', terminal_tab: 'win 1 · tab 5', last_seen: new Date().toISOString(),
  },
}

const SNAPSHOT = {
  agents: [AGENTS['agent-a'], AGENTS['agent-b']],
  artifacts: [
    { id: 'f1', agent_id: 'agent-a', name: 'hud-mock.png', mime: 'image/png', size: 1, created_at: new Date().toISOString() },
    { id: 'f2', agent_id: 'agent-b', name: 'inbox.md', mime: 'text/markdown', size: 1, created_at: new Date().toISOString() },
  ],
  directory: Object.values(AGENTS).map(a => ({ id: a.id, project_id: a.project_id })),
}

function world(on: On, w: World) {
  for (const k of Object.keys(files)) delete files[k]
  requests.length = 0
  mock.env(on, { HOME: '/home/me' })
  on('command.register', () => ({ value: { command: 'spine-focus' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'spine-focus', title: 'Spine focus', isShown: true, isFocused: false, isPlaced: w.placed ?? true }] }))
  on('fs.write', (_, e) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'sh') return ok(`"LSDisplayName"="${w.front}"`)
    if (e.argv[0] === 'osascript') probes++
    if (e.argv[0] === 'osascript') return w.tty ? ok(w.tty) : ok('')
    if (e.argv[0] === 'ps') return ok(w.ps)
    return ok('')
  })
  on('fs.read', (_, e) => {
    if (e.path === '/home/me/.config/spine/config.json') return { value: JSON.stringify({ url: 'https://spine.test', token: 't' }) }
    if (files[e.path]) return { value: files[e.path] }
    const m = /sessions\/(\d+)\.json$/.exec(e.path)
    if (m && w.sessions[m[1]]) return { value: JSON.stringify({ session_id: w.sessions[m[1]] }) }
    // A missing file: the mod reads it as no session.
    throw new Error('ENOENT')
  })
  on('http.fetch', (_, e) => {
    if (e.init?.method === 'PATCH') {
      patches.push({ url: e.url, session: e.init.headers?.['x-spine-session'], body: e.init.body })
      return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
    }
    requests.push(e.url.replace('https://spine.test', ''))
    const a = /\/agents\/([\w-]+)$/.exec(e.url)
    const body = e.url.endsWith('/api/snapshot') ? SNAPSHOT : a && AGENTS[a[1]] ? { agent: AGENTS[a[1]] } : null
    return { value: { status: body ? 200 : 404, ok: !!body, headers: {}, text: JSON.stringify(body) } }
  })
}

async function texts($: Engine) {
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
  await ui.unmount()
  return all
}

test('follows the focused tab to its Spine session', async ($, on) => {
  const w: World = { front: 'iTerm2', tty: '/dev/ttys003', ps: '  101 -zsh\n  202 claude\n', sessions: { '202': 'agent-a', '303': 'agent-b', '404': 'agent-c' } }
  world(on, w)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await clock.advance(500)
  await clock.settle()
  let shown = await texts($)
  expect(shown).toContain('hud work')
  expect(shown).toContain('waiting')
  expect(shown).toContain('needs your go')
  expect(shown).toContain('hud-mock.png')
  // The session's path closes the pane.
  expect(shown.split('\n').pop()).toBe('/x')
  expect(shown).not.toContain('inbox.md')
  // The name in lights: a 3-row half-block banner of the session name.
  expect(shown).toContain('█')
  expect(requests).toEqual(['/api/snapshot'])

  // Another tab takes focus: drawn on the next tick, from the snapshot, with no request.
  w.tty = '/dev/ttys004'
  w.ps = '  303 /usr/local/bin/claude\n'
  await clock.advance(500)
  shown = await texts($)
  expect(shown).toContain('mail sweep')
  expect(shown).toContain('Triage inbox')
  expect(shown.split('\n').pop()).toBe('~/git/helm')
  // A long summary takes three lines, the third ending in an ellipsis.
  const summary = shown.split('\n').filter(l => l.includes('word'))
  expect(summary.length).toBe(3)
  expect(summary[0].startsWith('↳ word01')).toBe(true)
  expect(summary[2].endsWith('…')).toBe(true)
  expect(summary.every(l => l.length <= 59)).toBe(true)
  expect(shown).toContain('inbox.md')
  expect(requests).toEqual(['/api/snapshot'])

  // After a crash the ttys are dealt out again while the old session files
  // remain: the tab shows the claude running on it now, not the one from before.
  w.tty = '/dev/ttys003'
  await clock.advance(500)
  expect(await texts($)).toContain('mail sweep')

  // Back to the first session.
  w.ps = '  202 claude\n'
  await clock.advance(500)
  expect(await texts($)).toContain('hud work')

  // A probe younger than 400ms, written by another session, is reused.
  const before = probes
  w.tty = '/dev/ttys004'
  files['/home/me/.config/spine/focus.json'] = JSON.stringify({ ...JSON.parse(files['/home/me/.config/spine/focus.json']), probedAt: clock.now() + 500 })
  await clock.advance(500)
  expect(probes).toBe(before)
  expect(await texts($)).toContain('hud work')

  // An offline session is not in the snapshot: fetched on its own.
  w.tty = '/dev/ttys005'
  w.ps = '  404 claude\n'
  await clock.advance(1500)
  await clock.settle()
  shown = await texts($)
  expect(shown).toContain('old run')
  expect(requests).toContain('/agents/agent-c')

  // iTerm2 loses the front: keep the session, say so.
  w.front = 'Safari'
  await clock.advance(500)
  shown = await texts($)
  expect(shown).toContain('old run')
  expect(shown).toContain('iTerm2 not frontmost')

  // The session in a remembered tab ended (its session file is gone): a plain shell now.
  w.front = 'iTerm2'
  w.tty = '/dev/ttys004'
  w.ps = '  555 -zsh\n'
  delete w.sessions['303']
  await clock.advance(500)
  shown = await texts($)
  expect(shown).toContain('no Claude session in this tab')
  expect(shown).not.toContain('mail sweep')

  // A pane that isn't drawn does no work.
  w.placed = false
  const idle = probes
  await clock.advance(4500)
  expect(probes).toBe(idle)
})

test('a /rename reaches Spine and the pane at once', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' } })
  on('session.id', () => ({ value: 'agent-a' }))
  on('command.run', () => ({ text: '' }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500)
  await clock.settle()
  expect(await texts($)).toContain('hud work')

  await $.command.run({ command: 'rename', args: 'SPINE', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } })
  expect(patches.at(-1)).toEqual({ url: 'https://spine.test/agents/self', session: 'agent-a', body: JSON.stringify({ session_name: 'SPINE' }) })
  let shown = await texts($)
  expect(shown).toContain('SPINE')
  expect(shown).not.toContain('hud work')
  // Other panes read it from the shared snapshot cache.
  await clock.advance(500)
  shown = await texts($)
  expect(shown).toContain('SPINE')
})
