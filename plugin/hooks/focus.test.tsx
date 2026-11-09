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

const AGENTS: Record<string, object> = {
  'agent-a': {
    id: 'agent-a', project_id: 'p1', project_name: 'spine', session_name: 'hud work', cwd: '/x', branch: 'master',
    status: 'waiting', waiting_reason: 'needs your go', waiting_since: new Date().toISOString(), current_task: 'Redesign HUD',
    last_progress: 'drafted layout', terminal_app: 'iTerm2', terminal_tab: 'win 1 · tab 3', last_seen: new Date().toISOString(),
  },
  'agent-b': {
    id: 'agent-b', project_id: 'p2', project_name: 'helm', session_name: 'mail sweep', cwd: '/y', branch: 'main',
    status: 'online', waiting_reason: null, waiting_since: null, current_task: 'Triage inbox', last_progress: null,
    terminal_app: 'iTerm2', terminal_tab: 'win 1 · tab 4', last_seen: new Date().toISOString(),
  },
}

function world(on: On, w: World) {
  for (const k of Object.keys(files)) delete files[k]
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
    const a = /\/agents\/([\w-]+)$/.exec(e.url)
    const body = a
      ? AGENTS[a[1]] ? { agent: AGENTS[a[1]] } : null
      : { artifacts: [{ id: 'f1', agent_id: 'agent-a', name: 'hud-mock.png', mime: 'image/png', size: 1, created_at: new Date().toISOString() }] }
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
  const w: World = { front: 'iTerm2', tty: '/dev/ttys003', ps: '  101 -zsh\n  202 claude\n', sessions: { '202': 'agent-a', '303': 'agent-b' } }
  world(on, w)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await clock.advance(1500)
  let shown = await texts($)
  expect(shown).toContain('hud work')
  expect(shown).toContain('waiting')
  expect(shown).toContain('needs your go')
  expect(shown).toContain('hud-mock.png')
  // The name in lights: a 3-row half-block banner of the session name.
  expect(shown).toContain('█')

  // Another tab takes focus.
  w.tty = '/dev/ttys004'
  w.ps = '  303 /usr/local/bin/claude\n'
  await clock.advance(1500)
  shown = await texts($)
  expect(shown).toContain('mail sweep')
  expect(shown).toContain('Triage inbox')

  // A probe younger than 1.2s, written by another session, is reused.
  const before = probes
  w.ps = '  202 claude\n'
  files['/home/me/.config/spine/focus.json'] = JSON.stringify({ ...JSON.parse(files['/home/me/.config/spine/focus.json']), probedAt: clock.now() + 1500 })
  await clock.advance(1500)
  expect(probes).toBe(before)
  expect(await texts($)).toContain('mail sweep')

  // iTerm2 loses the front: keep the session, say so.
  w.front = 'Safari'
  await clock.advance(1500)
  shown = await texts($)
  expect(shown).toContain('mail sweep')
  expect(shown).toContain('iTerm2 not frontmost')

  // A plain shell tab.
  w.front = 'iTerm2'
  w.ps = '  555 -zsh\n'
  await clock.advance(1500)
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
  await clock.advance(1500)
  expect(await texts($)).toContain('hud work')

  await $.command.run({ command: 'rename', args: 'SPINE' })
  expect(patches.at(-1)).toEqual({ url: 'https://spine.test/agents/self', session: 'agent-a', body: JSON.stringify({ session_name: 'SPINE' }) })
  const shown = await texts($)
  expect(shown).toContain('SPINE')
  expect(shown).not.toContain('hud work')
})
