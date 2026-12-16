import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { claudeJsonPath, connectorName, disabledHere, offName, pluginStates, projectKey, waitLine, waitQueue, withPluginOff, inFilter, mcpLabel, withConnectorOff, withConnectors, mcpLines, mcpServers, mcpTools, moveCommands, moveTargets, openLines, scoped, serverScopes, skillGroups, skillLines, toolNames, useLine, usedLines } from './focus'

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


type World = { front: string; tty: string | null; termId?: string; idleNs?: number; ps: string; sessions: Record<string, string>; placed?: boolean; claudeJson?: unknown; env?: Record<string, string>; list?: string; psAll?: string }

const files: Record<string, string> = {}
let probes = 0
const patches: { url: string; session?: string; body?: string }[] = []
const requests: string[] = []
const usage: { buckets: unknown[] }[] = []
/** The commands a move ran, with where it ran them. */
const ran: { argv: readonly string[]; cwd?: string }[] = []
/** The splits a jump selected, by iTerm2's id. */
const selected: string[] = []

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
  usage.length = 0
  mock.env(on, { HOME: '/home/me', ...w.env })
  on('command.register', () => ({ value: { command: 'spine-focus' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'spine-focus', title: 'Spine focus', isShown: true, isFocused: false, isPlaced: w.placed ?? true }] }))
  on('fs.write', (_, e) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  ran.length = 0
  selected.length = 0
  on('process.run', (_, e) => {
    // The mod's own mkdir of ~/.config/spine/mcp is not a move.
    const isMove = e.argv[0] === 'claude' || e.argv[0] === 'mv' || e.argv[0] === '/usr/bin/trash' || (e.argv[0] === 'mkdir' && !!e.argv[2]?.endsWith('/.claude/skills'))
    if (isMove) ran.push({ argv: e.argv, cwd: e.init?.cwd })
    if (e.argv[0] === 'rm' && e.argv[1] === '-f') delete files[e.argv[2]]
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'sh') return ok(`"LSDisplayName"="${w.front}"`)
    // The Sessions scan and a jump: iTerm2's splits, then the select of one by its id.
    if (e.argv[0] === 'osascript' && e.argv[3]) {
      if (!w.list?.includes(`|${e.argv[3]}|`)) return ok('gone')
      selected.push(e.argv[3])
      return ok('ok')
    }
    if (e.argv[0] === 'osascript' && e.argv[2]?.includes('set out to')) return ok(w.list ?? '')
    if (e.argv[0] === 'ps' && e.argv.includes('tty=,pid=,comm=')) return ok(w.psAll ?? '')
    if (e.argv[0] === 'osascript') probes++
    if (e.argv[0] === 'osascript') return w.tty ? ok(`${w.tty} ${w.termId ?? 'TERM-1'}`) : ok('')
    if (e.argv[0] === 'ioreg') return ok(`"HIDIdleTime" = ${w.idleNs ?? 1_000_000_000}`)
    if (e.argv[0] === 'ps') return ok(w.ps)
    return ok('')
  })
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.root', () => ({ value: '/work/app' }))
  on('fs.read', (_, e) => {
    if (e.path === '/work/app/.mcp.json') return { value: JSON.stringify({ mcpServers: { blender: {} } }) }
    if (e.path === `${w.env?.CLAUDE_CONFIG_DIR ?? '/home/me'}/.claude.json`) return { value: JSON.stringify(w.claudeJson ?? { mcpServers: { blender: {} }, projects: { '/other': { mcpServers: { 'plugin_spine_spine': {} } } } }) }
    if (e.path === '/home/me/.config/spine/config.json') return { value: JSON.stringify({ url: 'https://spine.test', token: 't' }) }
    if (files[e.path]) return { value: files[e.path] }
    const m = /sessions\/(\d+)\.json$/.exec(e.path)
    if (m && w.sessions[m[1]]) return { value: JSON.stringify({ session_id: w.sessions[m[1]] }) }
    // A missing file: the mod reads it as no session.
    throw new Error('ENOENT')
  })
  on('http.fetch', (_, e) => {
    if (e.url.endsWith('/usage')) {
      usage.push(JSON.parse(e.init?.body ?? '{}') as { buckets: unknown[] })
      return { value: { status: 200, ok: true, headers: {}, text: '{"accepted":1}' } }
    }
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

async function texts($: Engine, rows?: number) {
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', ...(rows ? { viewport: { columns: 160, rows, isFullscreen: true } } : {}) })
  // A server or skill row is a Button; the rest is Text.
  const all = (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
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
})

test('a pane not placed reprobes at most every 5 s', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' }, placed: false })
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500)
  await clock.settle()
  const first = probes
  expect(first).toBeGreaterThan(0)
  await clock.advance(4000)
  expect(probes).toBe(first)
  await clock.advance(1500)
  expect(probes).toBeGreaterThan(first)
})

test('counts with the pane not placed', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' }, placed: false, termId: 'SPLIT-9' })
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // Past one bucket (10 s) and one flush (60 s).
  await clock.advance(70_000)
  await clock.settle()
  const sent = usage.flatMap(u => u.buckets) as { agent_id: string; term_id: string }[]
  expect(sent.length).toBeGreaterThan(0)
  expect(sent[0]).toMatchObject({ agent_id: 'agent-a', term_id: 'SPLIT-9' })
  // Nothing was drawn.
  expect(await texts($)).not.toContain('hud work')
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

test('/spine-objective sets the line under the name, and no text clears it', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' } })
  on('session.id', () => ({ value: 'agent-a' }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500)
  await clock.settle()

  const run = (args: string) => $.command.run({ command: 'spine-objective', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } })
  expect((await run('  Wake:   design the guards ')).text).toBe('Objective set: Wake: design the guards')
  expect(patches.at(-1)).toEqual({ url: 'https://spine.test/agents/self', session: 'agent-a', body: JSON.stringify({ objective: 'Wake: design the guards' }) })
  // Right under the big name, before the gap and the plain one.
  expect(await texts($)).toMatch(/[█▀▄]\S*\s*\nWake: design the guards\n \nhud work\n/)
  // Other panes read it from the shared snapshot cache.
  await clock.advance(500)
  expect(await texts($)).toContain('Wake: design the guards')

  expect((await run('')).text).toBe('Objective cleared.')
  expect(patches.at(-1)?.body).toBe(JSON.stringify({ objective: null }))
  expect(await texts($)).not.toContain('Wake: design the guards')
  expect((await run('x'.repeat(201))).text).toContain('too long')
})

test("shows the focused session's MCP servers, published by that session", async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' } })
  on('session.id', () => ({ value: 'agent-a' }))
  const tool = (name: string, mcp = true) => ({ name, description: '', mcp })
  on('tool.list', () => ({
    value: [tool('Bash', false), tool('mcp__plugin_spine_spine__spine_whoami'), tool('mcp__plugin_spine_spine__spine_inbox'), tool('mcp__claude_ai_Seer_Helm__whoami'), tool('mcp__blender__render'), tool('mcp__plugin_context7_context7__authenticate'), tool('mcp__plugin_context7_context7__complete_authentication')],
  }))
  let n = 0
  const skill = (source: string, pluginName?: string) => ({ name: pluginName ? `${pluginName}:s${++n}` : `s${++n}`, source, tokens: 1, ...(pluginName ? { pluginName } : {}) })
  on('session.usage', () => ({
    value: { context: { breakdown: { skills: { totalSkills: 7, includedSkills: 6, tokens: 6, skillFrontmatter: [skill('plugin', 'posthog'), skill('userSettings'), skill('plugin', 'posthog'), skill('projectSettings'), skill('built-in'), skill('plugin', 'posthog')] } } } } as never,
  }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500)
  await clock.settle()

  // The session wrote its own list where any pane can read it.
  expect(JSON.parse(files['/home/me/.config/spine/mcp/agent-a.json'] ?? '{}').servers).toEqual([
    { name: 'plugin_spine_spine', tools: 2, scope: 'plugin', display: 'plugin:spine:spine', list: ['spine_whoami', 'spine_inbox'] },
    { name: 'claude_ai_Seer_Helm', tools: 1, scope: 'claude.ai', display: 'claude.ai Seer Helm', list: ['whoami'] },
    // In the project's .mcp.json: the project's own, though user settings name it too. Its key moves it.
    { name: 'blender', tools: 1, scope: 'project', key: 'blender', display: 'blender', list: ['render'] },
    // Only its sign-in tools: waiting on authentication.
    { name: 'plugin_context7_context7', tools: 0, needsAuth: true, scope: 'plugin', display: 'plugin:context7:context7' },
  ])
  await clock.advance(500)
  const shown = await texts($, 40)
  expect(shown).toContain('MCP servers · 4 (1 project, 1 sign in)')
  // The project's own first, the one to sign in to last; the counts in one column, then each one's scope.
  expect(shown).toContain('▸ blender    1  project\n▸ spine      2  plugin\n▸ Seer Helm  1  claude.ai\n▸ context7   –  plugin · sign in')
  // The skills under them, by where they come from: the project's own first, then the largest.
  expect(JSON.parse(files['/home/me/.config/spine/mcp/agent-a.json'] ?? '{}').skills.total).toBe(7)
  expect(shown).toContain('Skills · 7\n▸ project   1\n▸ posthog   3  plugin\n▸ user      1\n▸ built-in  1')
  // A short pane cuts both lists and keeps both headings.
  const short = await texts($)
  expect(short).toContain('▸ blender  1  project\n▸ spine    2  plugin\n  +2 more')
  expect(short).toContain('Skills · 7\n▸ project  1\n▸ posthog  3  plugin\n  +2 more')
  // The path and where that session's Claude Code keeps its config close the pane.
  expect(shown.split('\n').slice(-2)).toEqual(['/x', 'CLAUDE_CONFIG_DIR unset · ~/.claude'])
  expect(JSON.parse(files['/home/me/.config/spine/mcp/agent-a.json'] ?? '{}').configDir).toBeNull()

  // A press on a server lists its tools under it; a press on a skill source lists its skills and closes the server.
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const drawn = async () => (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
  await ui.press({ key: 'mcp:plugin_spine_spine' })
  expect(await drawn()).toContain('▾ spine    2  plugin\n  off here\n  spine_whoami, spine_inbox\n  +2 more')
  await ui.press({ key: 'skills:posthog' })
  expect(await drawn()).toContain('▸ spine    2  plugin\n  +2 more')
  // A plugin's skills drop its prefix.
  expect(await drawn()).toContain('▾ posthog  3  plugin\n  s1, s3, s6\n  +2 more')
  // A second press closes it.
  await ui.press({ key: 'skills:posthog' })
  expect(await drawn()).not.toContain('s1, s3, s6')
  // +N more draws the whole list, in a short pane too.
  await ui.press({ key: 'mcp:more' })
  expect(await drawn()).toContain('▸ blender    1  project\n▸ spine      2  plugin\n▸ Seer Helm  1  claude.ai\n▸ context7   –  plugin · sign in')
  // A server waiting on a sign-in has no tools to name.
  await ui.press({ key: 'mcp:plugin_context7_context7' })
  expect(await drawn()).toContain('▾ context7   –  plugin · sign in\n  off here\n  not listed by that session yet')
  // A press on a heading filters both lists: the project's own, then what follows the user everywhere.
  await ui.press({ key: 'filter:mcp' })
  // (A heading is a Button around its bold Text: the list here holds both.)
  expect(await drawn()).toContain('MCP servers · here 1/4 (1 project, 1 sign in)\n▸ blender  1  project\n')
  expect(await drawn()).toContain('Skills · here 1/7\n▸ project  1\n')
  expect(await drawn()).not.toContain('posthog')
  await ui.press({ key: 'filter:skills' })
  expect(await drawn()).toContain('MCP servers · global 3/4')
  expect(await drawn()).not.toContain('blender')
  await ui.press({ key: 'filter:mcp' })
  expect(await drawn()).toContain('MCP servers · 4 (1 project, 1 sign in)')
  await ui.unmount()
})

test('a session whose pane is not drawn still publishes its MCP servers', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' }, placed: false })
  on('session.id', () => ({ value: 'agent-b' }))
  on('tool.list', () => ({ value: [{ name: 'mcp__blender__render', description: '', mcp: true }] }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500)
  await clock.settle()
  expect(JSON.parse(files['/home/me/.config/spine/mcp/agent-b.json'] ?? '{}').servers).toEqual([{ name: 'blender', tools: 1, scope: 'project', key: 'blender', display: 'blender', list: ['render'] }])
})

test('MCP names and lines, on their own', () => {
  expect(mcpServers(['Read', 'mcp__a__x', 'mcp__b__y', 'mcp__a__z__w'])).toEqual([{ name: 'a', tools: 2 }, { name: 'b', tools: 1 }])
  expect(mcpLabel('claude_ai_Claude_Docs')).toBe('Claude Docs')
  expect(mcpLabel('plugin_posthog_posthog')).toBe('posthog')
  expect(mcpLabel('plugin_helm_helm-root')).toBe('helm-root')
  expect(mcpLabel('plugin_github_api')).toBe('github_api')
  expect(mcpLabel('helm-personal')).toBe('helm-personal')

  const some = [{ name: 'a', tools: 3 }, { name: 'claude_ai_B', tools: 1 }, { name: 'c', tools: 12 }, { name: 'd', tools: 2 }]
  expect(mcpLines([], 5)).toEqual([])
  const text = (max: number, list = some) => mcpLines(list, max).map(l => l.text)
  // The counts sit in one column, right-aligned.
  expect(text(5)).toEqual(['a   3', 'B   1', 'c  12', 'd   2'])
  // Out of rows: the last line says how many are missing.
  expect(text(3)).toEqual(['a  3', 'B  1', '+2 more'])
  // A name too long for the pane is cut, and the column holds.
  expect(mcpLines([{ name: 'a-very-long-server-name', tools: 5 }, { name: 'b', tools: 120 }], 5, 14).map(l => l.text)).toEqual(['a-very-l…    5', 'b          120'])
  // Waiting on a sign-in: last, marked off, no count.
  expect(mcpServers(['mcp__g__authenticate', 'mcp__g__complete_authentication', 'mcp__h__authenticate', 'mcp__h__search'])).toEqual([{ name: 'g', tools: 0, needsAuth: true }, { name: 'h', tools: 2 }])
  expect(mcpLines([{ name: 'g', tools: 0, needsAuth: true }, { name: 'h', tools: 2 }], 5)).toEqual([
    { text: 'h  2', isProject: false, isOff: false, name: 'h' },
    { text: 'g  –  sign in', isProject: false, isOff: true, name: 'g' },
  ])
  // The tools by server, as an opened row lists them; a tool's own __ stays.
  expect(mcpTools(['Read', 'mcp__a__x', 'mcp__b__y', 'mcp__a__z__w'])).toEqual({ a: ['x', 'z__w'], b: ['y'] })
  expect(openLines(['one', 'two', 'three', 'four'], 12, 2)).toEqual(['  one, two,', '  three,…'])
  expect(openLines([], 12, 2)).toEqual(['  none'])
  expect(openLines(toolNames({ name: 'a', tools: 3, list: ['x', 'y', 'z'], used: { z: 2 } }), 40, 2)).toEqual(['  z ×2, x, y'])
  expect(useLine({ at: new Date(2026, 0, 2, 8, 3, 9).getTime(), kind: 'tool', name: 'mcp__claude_ai_Seer_Helm__whoami' })).toBe('08:03:09  Seer Helm · whoami')
  expect(openLines(undefined, 40, 2)).toEqual(['  not listed by that session yet'])

  // Each server's scope: user (~/.claude.json), project (.mcp.json), local (the project's entry in ~/.claude.json), plugins by install scope.
  const scopes = serverScopes(
    ['/work/app'],
    [{ mcpServers: { 'my server': {}, both: {} } }, null],
    {
      mcpServers: { a: { env: { KEY: 'x' } }, both: {}, c: {} },
      projects: { '/work/app': { mcpServers: { c: { headers: {} } } }, '/elsewhere': { mcpServers: { d: {} } } },
    },
    {
      plugins: {
        'feature-dev@official': [{ scope: 'local', projectPath: '/work/app' }],
        'lint@official': [{ scope: 'project', projectPath: '/work/app' }],
        'spine@spine': [{ scope: 'user' }],
        'x@y': [{ scope: 'local', projectPath: '/elsewhere' }],
      },
    },
  )
  const names = [...some, { name: 'my_server', tools: 1 }, { name: 'both', tools: 1 }, { name: 'plugin_feature-dev_lsp', tools: 1 }, { name: 'plugin_lint_l', tools: 1 }, { name: 'plugin_spine_spine', tools: 1 }, { name: 'plugin_x_x', tools: 1 }]
  const by = Object.fromEntries(scoped(names, scopes).map(m => [m.name, m]))
  // The nearest scope wins, as in Claude Code: local over project over user.
  expect(Object.fromEntries(Object.entries(by).map(([n, m]) => [n, m.scope]))).toEqual({
    a: 'user', claude_ai_B: 'claude.ai', c: 'local', d: 'other', my_server: 'project', both: 'project',
    'plugin_feature-dev_lsp': 'plugin·local', plugin_lint_l: 'plugin·project', plugin_spine_spine: 'plugin', plugin_x_x: 'plugin',
  })
  // The config key moves it, spelled as the file spells it; env flags a move into .mcp.json, empty headers don't.
  expect(by.my_server).toMatchObject({ key: 'my server' })
  expect(by.a).toMatchObject({ key: 'a', secrets: true })
  expect(by.c?.secrets).toBeUndefined()
  expect(by.plugin_spine_spine?.key).toBeUndefined()
  expect(text(9, scoped(some, scopes))).toEqual(['c  12  local', 'a   3  user', 'B   1  claude.ai', 'd   2'])
  // A file an earlier version wrote has no scope: drawn as global, no tag.
  expect(mcpLines(some, 9).every(l => !l.isProject)).toBe(true)
  expect(mcpLines([{ name: 'z', tools: 1, scope: 'global' }, { name: 'y', tools: 1, scope: 'project' }], 9).map(l => l.text)).toEqual(['y  1  project', 'z  1'])
})

test('skill groups and lines, on their own', () => {
  const some = skillGroups(
    [{ source: 'plugin', pluginName: 'helm' }, { source: 'syncedSkills' }, { source: 'plugin', pluginName: 'feature-dev' }, { source: 'plugin', pluginName: 'helm' }, { source: 'mcp' }],
    5,
    new Map([['plugin_feature-dev_', { scope: 'plugin·project' as const }]]),
  )
  expect(some).toEqual({
    total: 5,
    groups: [
      { name: 'helm', count: 2, scope: 'plugin' },
      { name: 'claude.ai', count: 1, scope: 'claude.ai' },
      { name: 'feature-dev', count: 1, scope: 'plugin·project' },
      { name: 'mcp', count: 1, scope: 'mcp' },
    ],
  })
  // A group named for its scope says it already; a plugin's says how it was installed.
  expect(skillLines(some, 9).map(l => l.text)).toEqual(['feature-dev  1  plugin·project', 'helm         2  plugin', 'claude.ai    1', 'mcp          1'])
  expect(skillLines(some, 3).map(l => l.text)).toEqual(['feature-dev  1  plugin·project', 'helm         2  plugin', '+2 more'])
  expect(skillGroups([{ source: 'userSettings' }, { source: 'projectSettings' }, { source: 'policySettings' }, { source: 'bundled' }], 4).groups.map(g => g.scope)).toEqual(['user', 'project', 'policy', 'built-in'])
  // The session's count wins when the listing left some out.
  expect(skillGroups([{ source: 'userSettings' }], 40).total).toBe(40)
  expect(skillLines(null, 9)).toEqual([])
})

test('counts the calls to each MCP server and the runs of each skill', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' } })
  on('session.id', () => ({ value: 'agent-a' }))
  on('tool.list', () => ({ value: [{ name: 'mcp__blender__render', description: '', mcp: true }, { name: 'mcp__plugin_spine_spine__spine_whoami', description: '', mcp: true }] }))
  on('tool.call', () => ({ result: {} }))
  on('skill.prompt', (_, e) => ({ text: e.text }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__blender__render' })
  await $.tool.call({ tool: 'mcp__blender__render' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.skill.prompt({ skill: 'humanizer', text: 'x' })
  await clock.advance(500)
  await clock.settle()

  const cache = JSON.parse(files['/home/me/.config/spine/mcp/agent-a.json'] ?? '{}')
  expect(cache.servers).toEqual([{ name: 'blender', tools: 1, scope: 'project', key: 'blender', display: 'blender', uses: 2, used: { render: 2 }, list: ['render'] }, { name: 'plugin_spine_spine', tools: 1, scope: 'plugin', display: 'plugin:spine:spine', list: ['spine_whoami'] }])
  expect(cache.skills.used).toEqual([{ name: 'humanizer', count: 1 }])
  await clock.advance(500)
  const shown = await texts($, 40)
  // The calls in a column of their own, before the tag.
  expect(shown).toContain('▸ blender  1  ×2  project\n▸ spine    1')
  expect(shown).toContain('Skills\nused: humanizer ×1')
  // What it just used, newest first, a built-in tool among them.
  expect(cache.recent.map((u: { name: string }) => u.name)).toEqual(['humanizer', 'Bash', 'mcp__blender__render', 'mcp__blender__render'])
  expect(shown.replace(/\d\d:\d\d:\d\d  /g, '')).toContain('Just used\nskill humanizer\nBash\nblender · render\nblender · render\n')

  // The next use is in the pane within a poll, not at the next ten-second publish.
  await $.tool.call({ tool: 'mcp__plugin_spine_spine__spine_whoami' })
  await clock.advance(500)
  await clock.settle()
  await clock.advance(500)
  expect((await texts($, 40)).replace(/\d\d:\d\d:\d\d  /g, '')).toContain('Just used\nspine · spine_whoami\nskill humanizer')
  // An opened server names the tools called first, with their counts.
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 160, rows: 40, isFullscreen: true } })
  await ui.press({ key: 'mcp:blender' })
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toContain('  render ×2')
  await ui.unmount()
})

test('used skills, on their own', () => {
  const skills = { total: 3, groups: [], used: [{ name: 'superpowers:brainstorming', count: 2 }, { name: 'humanizer', count: 11 }] }
  expect(usedLines(skills, 60, 2)).toEqual(['used: superpowers:brainstorming ×2, humanizer ×11'])
  // A count is not parted from its name.
  expect(usedLines(skills, 40, 2)).toEqual(['used: superpowers:brainstorming ×2,', 'humanizer ×11'])
  expect(usedLines({ total: 3, groups: [] }, 60, 2)).toEqual([])
  expect(mcpLines([{ name: 'a', tools: 3, uses: 12 }, { name: 'bb', tools: 10, scope: 'project' }, { name: 'c', tools: 1, uses: 4 }], 9).map(l => l.text)).toEqual(['bb  10       project', 'a    3  ×12', 'c    1   ×4'])
})

test('scope filters and moves, on their own', () => {
  expect(['local', 'project', 'plugin·project', 'plugin·local'].every(s => inFilter(s as never, 'here'))).toBe(true)
  expect(['user', 'plugin', 'claude.ai', 'global', undefined].every(s => inFilter(s as never, 'global') && !inFilter(s as never, 'here'))).toBe(true)
  expect(inFilter('project', 'global')).toBe(false)
  expect(inFilter(undefined, 'all')).toBe(true)

  // Servers move between local, project and user; skills between project and user; nothing else moves.
  expect(moveTargets('mcp', 'user')).toEqual(['local', 'project'])
  expect(moveTargets('skills', 'project')).toEqual(['user'])
  expect(moveTargets('mcp', 'plugin')).toEqual([])
  expect(moveTargets('skills', 'claude.ai')).toEqual([])
  expect(moveTargets('mcp', undefined)).toEqual([])

  // A server: added where it goes, then removed where it was, each from its own project.
  const config = { type: 'stdio', command: 'echo', args: ['hi'] }
  expect(moveCommands({ kind: 'mcp', name: 'my server', from: 'local', to: 'user' }, config, '/work/app', '/work/app/sub', '/home/me')).toEqual([
    { argv: ['claude', 'mcp', 'add-json', '-s', 'user', 'my server', JSON.stringify(config)], cwd: '/work/app' },
    { argv: ['claude', 'mcp', 'remove', '-s', 'local', 'my server'], cwd: '/work/app/sub' },
  ])
  expect(moveCommands({ kind: 'mcp', name: 'gone', from: 'user', to: 'project' }, undefined, '/work/app', '/work/app', '/home/me')).toBe('gone not found in the user config')
  expect(moveCommands({ kind: 'mcp', name: 'a', from: 'user', to: 'user' }, config, '/w', '/w', '/h')).toBe("can't move user to user")
  expect(moveCommands({ kind: 'mcp', name: 'a', from: 'plugin', to: 'user' }, config, '/w', '/w', '/h')).toBe("can't move plugin to user")
  // A skill: its folder, never over one already there, never a path.
  expect(moveCommands({ kind: 'skills', name: 'humanizer', from: 'user', to: 'project' }, undefined, '/work/app', '/work/app', '/home/me')).toEqual([
    { argv: ['mkdir', '-p', '/work/app/.claude/skills'], cwd: '/work/app' },
    { argv: ['mv', '-n', '/home/me/.claude/skills/humanizer', '/work/app/.claude/skills/humanizer'], cwd: '/work/app' },
  ])
  expect(moveCommands({ kind: 'skills', name: '../etc', from: 'user', to: 'project' }, undefined, '/w', '/w', '/h')).toBe("can't move a skill named ../etc")
  expect(moveCommands({ kind: 'skills', name: 'x', from: 'user', to: 'local' }, undefined, '/w', '/w', '/h')).toBe("can't move user to local")
  // Removing: the CLI for a server, the Trash for a skill; nothing a pane can't move can be removed.
  expect(moveCommands({ kind: 'mcp', name: 'a', from: 'local', to: 'remove' }, config, '/w', '/w/sub', '/h')).toEqual([{ argv: ['claude', 'mcp', 'remove', '-s', 'local', 'a'], cwd: '/w/sub' }])
  expect(moveCommands({ kind: 'skills', name: 'x', from: 'project', to: 'remove' }, undefined, '/w', '/w', '/h')).toEqual([{ argv: ['/usr/bin/trash', '/w/.claude/skills/x'], cwd: '/w' }])
  expect(moveCommands({ kind: 'mcp', name: 'a', from: 'claude.ai', to: 'remove' }, config, '/w', '/w', '/h')).toBe("can't remove from claude.ai")
  expect(moveCommands({ kind: 'skills', name: '..', from: 'user', to: 'remove' }, undefined, '/w', '/w', '/h')).toBe("can't move a skill named ..")
})

test('a move takes two presses, then runs the CLI and says so', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' } })
  on('session.id', () => ({ value: 'agent-a' }))
  on('tool.list', () => ({ value: [{ name: 'mcp__blender__render', description: '', mcp: true }] }))
  on('session.usage', () => ({
    value: { context: { breakdown: { skills: { totalSkills: 1, includedSkills: 1, tokens: 1, skillFrontmatter: [{ name: 'humanizer', source: 'userSettings', tokens: 1 }] } } } } as never,
  }))
  on('fs.exists', (_, e) => ({ value: e.path === '/home/me/.claude/skills/humanizer' }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500)
  await clock.settle()
  await clock.advance(500)
  await clock.settle()
  expect(JSON.parse(files['/home/me/.config/spine/mcp/agent-a.json'] ?? '{}').dirs).toEqual(['/work/app'])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 160, rows: 40, isFullscreen: true } })
  const drawn = async () => (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
  // A project server can go to local or user.
  await ui.press({ key: 'mcp:blender' })
  expect(await drawn()).toContain('▾ blender  1  project\n  off here\n  move to local\n  move to user\n  remove\n  render')
  // The first press only arms it.
  await ui.press({ key: 'move:mcp:blender:user' })
  expect(await drawn()).toContain('  press again: move blender project → user')
  expect(ran).toEqual([])
  await ui.press({ key: 'move:mcp:blender:user' })
  await clock.settle()
  expect(ran).toEqual([
    { argv: ['claude', 'mcp', 'add-json', '-s', 'user', 'blender', '{}'], cwd: '/work/app' },
    { argv: ['claude', 'mcp', 'remove', '-s', 'project', 'blender'], cwd: '/work/app' },
  ])
  expect(await drawn()).toContain('  moved to user; new sessions pick it up')
  // Every session reads its scopes again after a move.
  expect(JSON.parse(files['/home/me/.config/spine/scopes.json'] ?? '{}').at).toBeGreaterThan(0)

  // A user skill moves on its own, into the project.
  ran.length = 0
  await ui.press({ key: 'skills:user' })
  expect(await drawn()).toContain('▾ user  1\n  humanizer  → project\n  humanizer  remove')
  await ui.press({ key: 'move:skills:humanizer:project' })
  await ui.press({ key: 'move:skills:humanizer:project' })
  await clock.settle()
  expect(ran).toEqual([
    { argv: ['mkdir', '-p', '/work/app/.claude/skills'], cwd: '/work/app' },
    { argv: ['mv', '-n', '/home/me/.claude/skills/humanizer', '/work/app/.claude/skills/humanizer'], cwd: '/work/app' },
  ])
  expect(await drawn()).toContain('  moved to project; new sessions pick it up')

  // Removing a server keeps its config first, then takes it out with the CLI.
  ran.length = 0
  await ui.press({ key: 'mcp:blender' })
  await ui.press({ key: 'move:mcp:blender:remove' })
  expect(await drawn()).toContain('  press again: remove blender from project')
  expect(ran).toEqual([])
  await ui.press({ key: 'move:mcp:blender:remove' })
  await clock.settle()
  expect(ran).toEqual([{ argv: ['claude', 'mcp', 'remove', '-s', 'project', 'blender'], cwd: '/work/app' }])
  expect(JSON.parse(files['/home/me/.config/spine/removed-mcp.json'] ?? '[]')).toMatchObject([{ name: 'blender', scope: 'project', dir: '/work/app', config: {} }])
  expect(await drawn()).toContain('  removed; its config is kept in ~/.config/spine/removed-mcp.json')

  // Removing a skill sends its folder to the Trash.
  ran.length = 0
  await ui.press({ key: 'skills:user' })
  await ui.press({ key: 'move:skills:humanizer:remove' })
  await ui.press({ key: 'move:skills:humanizer:remove' })
  await clock.settle()
  expect(ran).toEqual([{ argv: ['/usr/bin/trash', '/home/me/.claude/skills/humanizer'], cwd: '/work/app' }])
  expect(await drawn()).toContain('  removed; its folder is in the Trash')
  await ui.unmount()
})

test('claude.ai connectors, off and on for one project, on their own', () => {
  expect(connectorName('claude_ai_Seer_Helm')).toBe('claude.ai Seer Helm')
  expect(connectorName('claude_ai_helm-root')).toBe('claude.ai helm-root')
  expect(connectorName('playwright')).toBeUndefined()
  const claudeJson = { projects: { '/w': { disabledMcpServers: ['claude.ai Gmail', 'notion', 'claude.ai Seer Helm'] }, '/other': { disabledMcpServers: ['claude.ai X'] } } }
  expect(disabledHere(['/w'], claudeJson)).toEqual(['claude.ai Gmail', 'notion', 'claude.ai Seer Helm'])
  expect(disabledHere(['/nowhere'], claudeJson)).toEqual([])
  // Off and not connected: a row of its own. Off but still connected (turned off while running): marked off. Not a connector: no row.
  expect(withConnectors([{ name: 'claude_ai_Seer_Helm', tools: 3, scope: 'claude.ai' }, { name: 'claude_ai_ORM', tools: 2, scope: 'claude.ai' }], disabledHere(['/w'], claudeJson))).toEqual([
    { name: 'claude_ai_Seer_Helm', tools: 3, scope: 'claude.ai', display: 'claude.ai Seer Helm', off: true },
    { name: 'claude_ai_ORM', tools: 2, scope: 'claude.ai', display: 'claude.ai ORM' },
    { name: 'claude_ai_Gmail', tools: 0, scope: 'claude.ai', display: 'claude.ai Gmail', off: true },
  ])
  // Off rows last, dim, no count.
  expect(mcpLines([{ name: 'claude_ai_Gmail', tools: 0, scope: 'claude.ai', off: true }, { name: 'a', tools: 1, scope: 'user' }], 9)).toEqual([
    { text: 'a      1  user', isProject: false, isOff: false, name: 'a' },
    { text: 'Gmail  –  claude.ai · off here', isProject: false, isOff: true, name: 'claude_ai_Gmail' },
  ])
  // Toggling changes only that project's list, and keeps everything else in the file.
  const file = { numStartups: 3, projects: { '/w': { allowedTools: ['x'], disabledMcpServers: ['notion'] }, '/other': { a: 1 } } }
  expect(withConnectorOff(file, '/w', 'claude.ai ORM', true)).toEqual({ numStartups: 3, projects: { '/w': { allowedTools: ['x'], disabledMcpServers: ['notion', 'claude.ai ORM'] }, '/other': { a: 1 } } })
  expect(withConnectorOff(withConnectorOff(file, '/w', 'claude.ai ORM', true), '/w', 'claude.ai ORM', false)).toEqual(file)
  // Twice off is once off.
  expect(withConnectorOff(withConnectorOff(file, '/w', 'claude.ai ORM', true), '/w', 'claude.ai ORM', true)?.projects).toEqual({ '/w': { allowedTools: ['x'], disabledMcpServers: ['notion', 'claude.ai ORM'] }, '/other': { a: 1 } })
  expect(withConnectorOff(file, '/nowhere', 'claude.ai ORM', true)).toBeNull()
})

test('off here writes the project entry of ~/.claude.json, and on here takes it back', async ($, on) => {
  const claudeJson = { numStartups: 3, projects: { '/work/app': { allowedTools: [], disabledMcpServers: ['claude.ai Gmail'] } } }
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' }, claudeJson })
  on('session.id', () => ({ value: 'agent-a' }))
  on('tool.list', () => ({ value: [{ name: 'mcp__claude_ai_ORM__search', description: '', mcp: true }] }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500); await clock.settle(); await clock.advance(500); await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 160, rows: 40, isFullscreen: true } })
  const drawn = async () => (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
  // The one already off is listed though it gave no tools, after the rest.
  expect(await drawn()).toContain('(1 off here)')
  expect(await drawn()).toContain('▸ ORM    1  claude.ai\n▸ Gmail  –  claude.ai · off here')
  await ui.press({ key: 'mcp:claude_ai_ORM' })
  expect(await drawn()).toContain('▾ ORM    1  claude.ai\n  off here\n  search')
  // One press: written to a temporary file, then renamed over ~/.claude.json.
  await ui.press({ key: 'toggle:claude_ai_ORM' })
  await clock.settle()
  expect(JSON.parse(files['/home/me/.claude.json.spine-tmp'] ?? '{}')).toEqual({ numStartups: 3, projects: { '/work/app': { allowedTools: [], disabledMcpServers: ['claude.ai Gmail', 'claude.ai ORM'] } } })
  expect(ran).toContainEqual({ argv: ['mv', '-f', '/home/me/.claude.json.spine-tmp', '/home/me/.claude.json'], cwd: undefined })
  expect(await drawn()).toContain('  off here; new sessions in this project skip it (or /mcp now)')
  // The one off already turns back on.
  await ui.press({ key: 'mcp:claude_ai_Gmail' })
  expect(await drawn()).toContain("▾ Gmail  –  claude.ai · off here\n  on here\n  off for this project: new sessions here don't load it")
  await ui.press({ key: 'toggle:claude_ai_Gmail' })
  await clock.settle()
  expect(JSON.parse(files['/home/me/.claude.json.spine-tmp'] ?? '{}').projects['/work/app'].disabledMcpServers).toEqual([])
  expect(await drawn()).toContain('  on here; new sessions in this project load it (or /mcp now)')
  await ui.unmount()
})

test('the wake line turns wake on and off for the session shown', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' } })
  on('session.id', () => ({ value: 'agent-b' }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500); await clock.settle(); await clock.advance(500); await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 160, rows: 40, isFullscreen: true } })
  const drawn = async () => (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
  expect(await drawn()).toContain('wake: off')
  // The pane shows agent-a, not this session: the setting is agent-a's.
  await ui.press({ key: 'wake' })
  expect(JSON.parse(files['/home/me/.config/spine/wake/agent-a.json'])).toEqual({ on: true })
  expect(files['/home/me/.config/spine/wake/agent-b.json']).toBeUndefined()
  expect(await drawn()).toContain('wake: on · reports Spine messages when idle')
  // Still on after the next poll reads the file back.
  await clock.advance(500); await clock.settle()
  expect(await drawn()).toContain('wake: on · reports Spine messages when idle')
  await ui.press({ key: 'wake' })
  expect(files['/home/me/.config/spine/wake/agent-a.json']).toBeUndefined()
  await clock.advance(500); await clock.settle()
  expect(await drawn()).toContain('wake: off')
  await ui.unmount()
})

test('off the terminal the pane shows its own session and leaves iTerm2 alone', async ($, on) => {
  // iTerm2 is in front with another session focused: a Desktop pane ignores it.
  world(on, { front: 'iTerm2', tty: '/dev/ttys004', ps: '  303 claude\n', sessions: { '303': 'agent-b' } })
  on('session.id', () => ({ value: 'agent-a' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  const clock = mock.clock(on)
  probes = 0
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(70_000)
  await clock.settle()
  const shown = await texts($)
  expect(shown).toContain('hud work')
  expect(shown).not.toContain('mail sweep')
  expect(probes).toBe(0)
  expect(files['/home/me/.config/spine/focus.json']).toBeUndefined()
  expect(usage.flatMap(u => u.buckets)).toEqual([])
})

test('any server turns off for one project, by the name /mcp lists it under', () => {
  expect(offName({ name: 'claude_ai_Seer_Helm' })).toBe('claude.ai Seer Helm')
  // A server from a config file: its key there, spelled as the file spells it.
  expect(offName({ name: 'my_server', key: 'my server' })).toBe('my server')
  // A plugin's: plugin:<plugin>:<server>. The installed plugins say where a name with a _ in it splits.
  expect(offName({ name: 'plugin_posthog_posthog' })).toBe('plugin:posthog:posthog')
  expect(offName({ name: 'plugin_helm_helm-root' }, ['helm'])).toBe('plugin:helm:helm-root')
  expect(offName({ name: 'plugin_my_tools_api' }, ['my', 'my_tools'])).toBe('plugin:my_tools:api')
  // Neither: a server the pane can't name, so can't turn off.
  expect(offName({ name: 'spine' })).toBeUndefined()

  const scopes = serverScopes(['/w'], [null], { mcpServers: { playwright: {}, gone: {} } }, null)
  const off = ['playwright', 'plugin:posthog:posthog', 'plugin:uninstalled:x', 'notion']
  expect(withConnectors(scoped([{ name: 'gone', tools: 2 }, { name: 'plugin_helm_helm-root', tools: 1 }], scopes), off, scopes, ['posthog', 'helm'])).toEqual([
    { name: 'gone', tools: 2, scope: 'user', key: 'gone', display: 'gone' },
    { name: 'plugin_helm_helm-root', tools: 1, scope: 'plugin', display: 'plugin:helm:helm-root' },
    // Off, so not connected: a row each, for a user server and an installed plugin's. A name nothing sets up gets none.
    { name: 'playwright', tools: 0, scope: 'user', key: 'playwright', display: 'playwright', off: true },
    { name: 'plugin_posthog_posthog', tools: 0, scope: 'plugin', display: 'plugin:posthog:posthog', off: true },
  ])
  // A project is keyed by its git root: a session in a folder of the repo is under the repo's entry.
  const keyed = { projects: { '/biz': {}, '/biz/old/sub': {}, '/other': {} } }
  expect(projectKey(keyed, '/biz/Unholster', '/biz')).toBe('/biz')
  expect(projectKey(keyed, '/biz/old/sub', '/biz')).toBe('/biz')
  // No git root to go by: the folder's own entry, then the nearest above it.
  expect(projectKey(keyed, '/biz/old/sub/deep', null)).toBe('/biz/old/sub')
  expect(projectKey(keyed, '/biz/Unholster', null)).toBe('/biz')
  expect(projectKey(keyed, '/nowhere/x', '/nowhere')).toBeNull()
  expect(claudeJsonPath('/home/me', null)).toBe('/home/me/.claude.json')
  expect(claudeJsonPath('/home/me', '/cfg')).toBe('/cfg/.claude.json')
})

test('a global server goes off here, in the .claude.json of that session\'s CLAUDE_CONFIG_DIR', async ($, on) => {
  const claudeJson = { mcpServers: { playwright: {}, higgsfield: {} }, projects: { '/work/app': { disabledMcpServers: ['higgsfield'] } } }
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' }, claudeJson, env: { CLAUDE_CONFIG_DIR: '/cfg' } })
  on('session.id', () => ({ value: 'agent-a' }))
  on('tool.list', () => ({ value: [{ name: 'mcp__playwright__click', description: '', mcp: true }] }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500); await clock.settle(); await clock.advance(500); await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 160, rows: 40, isFullscreen: true } })
  const drawn = async () => (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
  expect(JSON.parse(files['/home/me/.config/spine/mcp/agent-a.json'] ?? '{}').configDir).toBe('/cfg')
  expect((await drawn()).split('\n').pop()).toBe('CLAUDE_CONFIG_DIR /cfg')
  // The user server already off here is listed, last; off, it has nothing to move.
  expect(await drawn()).toContain('▸ playwright  1  user\n▸ higgsfield  –  user · off here')
  await ui.press({ key: 'mcp:higgsfield' })
  expect(await drawn()).toContain("▾ higgsfield  –  user · off here\n  on here\n  off for this project: new sessions here don't load it")
  // Off here sits above the moves; one press writes that config directory's file.
  await ui.press({ key: 'mcp:playwright' })
  expect(await drawn()).toContain('▾ playwright  1  user\n  off here\n  move to local\n  move to project\n  remove everywhere\n  click')
  // Removing a user server takes it from every project, and the second press says so.
  await ui.press({ key: 'move:mcp:playwright:remove' })
  expect(await drawn()).toContain('  press again: remove playwright from user (every project; off here drops it from this one only)')
  expect(ran).toEqual([])
  await ui.press({ key: 'toggle:playwright' })
  await clock.settle()
  expect(JSON.parse(files['/cfg/.claude.json.spine-tmp'] ?? '{}').projects['/work/app'].disabledMcpServers).toEqual(['higgsfield', 'playwright'])
  expect(ran).toContainEqual({ argv: ['mv', '-f', '/cfg/.claude.json.spine-tmp', '/cfg/.claude.json'], cwd: undefined })
  expect(await drawn()).toContain('  off here; new sessions in this project skip it (or /mcp now)')
  await ui.unmount()
})

test('plugins off and on for one project, on their own', () => {
  const user = { enabledPlugins: { 'posthog@posthog': true, 'spine@spine': true, 'old@x': false } }
  // Local settings win over the project's committed ones, and those over the user's.
  expect(pluginStates(user, [{ enabledPlugins: { 'spine@spine': false, 'team@x': true } }], [{ enabledPlugins: { 'posthog@posthog': false, 'spine@spine': true } }])).toEqual([
    { id: 'old@x', off: 'user' },
    { id: 'posthog@posthog', off: 'here' },
    { id: 'spine@spine' },
    { id: 'team@x' },
  ])
  expect(pluginStates(null, [null], [null])).toEqual([])
  // Off: one key, the rest kept. On again: the key goes, and enabledPlugins with it when empty.
  const local = { permissions: { allow: ['x'] } }
  const off = withPluginOff(local, 'posthog@posthog', true, true)
  expect(off).toEqual({ permissions: { allow: ['x'] }, enabledPlugins: { 'posthog@posthog': false } })
  expect(withPluginOff(off, 'posthog@posthog', true, false)).toEqual(local)
  // Off under it already (the user's or the project's settings): on here has to say so.
  expect(withPluginOff(null, 'old@x', false, false)).toEqual({ enabledPlugins: { 'old@x': true } })
  expect(withPluginOff({ enabledPlugins: { 'old@x': true, 'a@b': false } }, 'old@x', false, true)).toEqual({ enabledPlugins: { 'a@b': false } })
})

test('a whole plugin goes off here, in the project\'s local settings', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' } })
  files['/home/me/.claude/settings.json'] = JSON.stringify({ enabledPlugins: { 'posthog@posthog': true, 'spine@spine': true } })
  files['/work/app/.claude/settings.local.json'] = JSON.stringify({ permissions: { allow: ['Bash(ls:*)'] }, enabledPlugins: { 'spine@spine': false } })
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('session.id', () => ({ value: 'agent-a' }))
  on('tool.list', () => ({ value: [{ name: 'mcp__plugin_posthog_posthog__exec', description: '', mcp: true }] }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500); await clock.settle(); await clock.advance(500); await clock.settle()
  expect(JSON.parse(files['/home/me/.config/spine/mcp/agent-a.json'] ?? '{}').plugins).toEqual([{ id: 'posthog@posthog' }, { id: 'spine@spine', off: 'here' }])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 160, rows: 40, isFullscreen: true } })
  const drawn = async () => (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
  // Closed until its heading is pressed.
  expect(await drawn()).toContain('▸ Plugins · 2 (1 off here)')
  expect(await drawn()).not.toContain('▸ posthog\n')
  await ui.press({ key: 'plugins' })
  expect(await drawn()).toContain('▾ Plugins · 2 (1 off here)\n▸ posthog\n▸ spine  off here')
  // A row opens to one button; a press writes the local settings, the rest of the file kept.
  await ui.press({ key: 'plugin:posthog@posthog' })
  expect(await drawn()).toContain('▾ posthog\n  off here\n  posthog@posthog · its hooks, skills, commands and servers')
  await ui.press({ key: 'toggle:plugin:posthog@posthog' })
  await clock.settle()
  expect(JSON.parse(files['/work/app/.claude/settings.local.json.spine-tmp'] ?? '{}')).toEqual({ permissions: { allow: ['Bash(ls:*)'] }, enabledPlugins: { 'spine@spine': false, 'posthog@posthog': false } })
  expect(ran).toContainEqual({ argv: ['mv', '-f', '/work/app/.claude/settings.local.json.spine-tmp', '/work/app/.claude/settings.local.json'], cwd: undefined })
  expect(await drawn()).toContain('  off here; new sessions in this project skip it (or /reload-plugins now)')
  // On again: the key is taken out, since the user settings already have it on.
  await ui.press({ key: 'plugin:spine@spine' })
  expect(await drawn()).toContain("▾ spine  off here\n  on here\n  spine@spine · off for this project: new sessions here don't load it")
  await ui.press({ key: 'toggle:plugin:spine@spine' })
  await clock.settle()
  expect(JSON.parse(files['/work/app/.claude/settings.local.json.spine-tmp'] ?? '{}')).toEqual({ permissions: { allow: ['Bash(ls:*)'] } })
  expect(await drawn()).toContain('  on here; new sessions in this project load it (or /reload-plugins now)')
  await ui.unmount()
})

test('the queue of sessions waiting on the person, on its own', () => {
  const a = (id: string, extra: object) => ({ ...AGENTS['agent-b'], id, session_name: id, project_name: 'p', ...extra })
  const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
  const queue = waitQueue(
    [
      a('done-old', { status: 'waiting', waiting_since: at(50), waiting_reason: 'Shipped the fix; tests pass.' }),
      a('asks', { status: 'waiting', waiting_since: at(2), waiting_reason: 'Claude needs your permission to use Bash' }),
      a('shown', { status: 'waiting', waiting_since: at(9), waiting_reason: 'x' }),
      a('busy', { status: 'online' }),
      a('subagents', { status: 'delegating', waiting_since: at(1), waiting_reason: 'waiting on 2 subagents' }),
      a('asks-old', { status: 'waiting', waiting_since: at(7), waiting_reason: 'needs your attention' }),
      a('done', { status: 'waiting', waiting_since: at(3), waiting_reason: null }),
    ],
    'shown',
  )
  // Blocked mid-turn first, then turns that ended; the longest waiting first in each. Not the one shown, not one waiting on subagents.
  expect(queue.map(w => [w.id, w.blocked])).toEqual([['asks-old', true], ['asks', true], ['done-old', false], ['done', false]])
  expect(waitLine(queue[1]!, 80)).toBe('!  2m  asks · p  Claude needs your permission to use Bash')
  expect(waitLine(queue[2]!, 80)).toBe('· 50m  done-old · p  Shipped the fix; tests pass.')
  expect(waitLine(queue[2]!, 24)).toBe('· 50m  done-old · p  Sh…')
  expect(waitLine(queue[3]!, 80)).toBe('·  3m  done · p')
})

test('a waiting session is queued under Sessions, and a press jumps to its tab', async ($, on) => {
  // agent-b is in front; agent-a waits in another tab.
  const w: World = { front: 'iTerm2', tty: '/dev/ttys003', ps: '  303 claude\n', sessions: { '202': 'agent-a', '303': 'agent-b' }, list: '1|2|A|/dev/ttys002\n1|3|B|/dev/ttys003\n', psAll: 'ttys002  202 claude\nttys003  303 claude\n' }
  world(on, w)
  on('session.id', () => ({ value: 'agent-b' }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500); await clock.settle(); await clock.advance(500); await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 160, rows: 40, isFullscreen: true } })
  const drawn = async () => (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
  expect((await drawn()).replace(/ +\d+s  /, ' 1s  ')).toContain('▸ Sessions\n \nWaiting on you · 1\n· 1s  hud work · spine  needs your go')
  await ui.press({ key: 'wait:agent-a' })
  await clock.settle()
  expect(selected).toEqual(['A'])
  expect(await drawn()).not.toContain('finding hud work')
  // Its tab is gone from iTerm2: the press says so.
  w.list = '1|3|B|/dev/ttys003\n'
  w.psAll = 'ttys003  303 claude\n'
  selected.length = 0
  await ui.press({ key: 'wait:agent-a' })
  await clock.settle()
  expect(selected).toEqual([])
  expect(await drawn()).toContain('  hud work: not in an iTerm2 tab on this Mac')
  await ui.unmount()
})

test('the session shown is not in its own queue', async ($, on) => {
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' } })
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500); await clock.settle(); await clock.advance(500); await clock.settle()
  expect(await texts($, 40)).not.toContain('Waiting on you')
})

test('off here finds the project under its git root when the session started in a folder of it', async ($, on) => {
  // The session runs in /work/app; Claude Code keeps the project under /work.
  const claudeJson = { mcpServers: { playwright: {}, higgsfield: {} }, projects: { '/work': { disabledMcpServers: ['higgsfield'] } } }
  world(on, { front: 'iTerm2', tty: '/dev/ttys003', ps: '  202 claude\n', sessions: { '202': 'agent-a' }, claudeJson })
  on('session.id', () => ({ value: 'agent-a' }))
  on('tool.list', () => ({ value: [{ name: 'mcp__playwright__click', description: '', mcp: true }] }))
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(500); await clock.settle(); await clock.advance(500); await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 160, rows: 40, isFullscreen: true } })
  const drawn = async () => (await ui.findAll({})).filter(t => t.type === 'Text' || t.type === 'Button').map(t => t.text).join('\n')
  // What is off under /work is off here too.
  expect(await drawn()).toContain('▸ higgsfield  –  user · off here')
  await ui.press({ key: 'mcp:playwright' })
  await ui.press({ key: 'toggle:playwright' })
  await clock.settle()
  expect(JSON.parse(files['/home/me/.claude.json.spine-tmp'] ?? '{}').projects).toEqual({ '/work': { disabledMcpServers: ['higgsfield', 'playwright'] } })
  expect(await drawn()).toContain('  off here; new sessions in this project skip it (or /mcp now)')
  await ui.unmount()
})
