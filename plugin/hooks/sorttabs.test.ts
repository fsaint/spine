import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { SORT_PY, rankTabs } from './sorttabs'
import type { ListedWindow } from './sorttabs'

const usage = {
  days: 7,
  projects: [
    { project_id: 'spine', name: 'spine', seconds: 600 },
    { project_id: 'helm', name: 'helm', seconds: 300 },
  ],
  agents: [],
  terms: [
    { term_id: 'S1', seconds: 400 },
    { term_id: 'S2', seconds: 100 },
    { term_id: 'H1', seconds: 300 },
  ],
}
const projectOf = { as1: 'spine', as2: 'spine', ah1: 'helm', anew: 'spine' }
const tab = (tabId: string, ...ids: string[]) => ({ tabId, splits: ids.map(id => ({ id, tty: `/dev/tty-${id}` })) })
const win = (...tabs: ReturnType<typeof tab>[]): ListedWindow => ({ windowId: 'w1', tabs })

test('groups by project, busiest first, then by split time', () => {
  const w = win(tab('H', 'H1'), tab('S2', 'S2'), tab('X', 'X'), tab('S1', 'S1'))
  const agents = { H: ['ah1'], S2: ['as2'], S1: ['as1'] }
  expect(rankTabs(w, agents, projectOf, usage)).toEqual(['S1', 'S2', 'H', 'X'])
})

test('a split tab joins its busiest project and sums its splits', () => {
  const w = win(tab('H', 'H1'), tab('M', 'S2', 'H1'), tab('S1', 'S1'))
  const agents = { H: ['ah1'], M: ['as2', 'ah1'], S1: ['as1'] }
  // M is in spine (600 over 300) with 100 + 300 = 400 seconds: ties S1 at 400, so M, being first, stays first.
  expect(rankTabs(w, agents, projectOf, usage)).toEqual(['M', 'S1', 'H'])
})

test('ties and unknown tabs keep their current order', () => {
  const u = { ...usage, terms: [] }
  const w = win(tab('H', 'H1'), tab('X1', 'X'), tab('S1', 'S1'), tab('X2', 'Y'), tab('S2', 'S2'))
  const agents = { H: ['ah1'], S1: ['as1'], S2: ['as2'] }
  expect(rankTabs(w, agents, projectOf, u)).toEqual(['S1', 'S2', 'H', 'X1', 'X2'])
})

test('a session with no time still joins its project', () => {
  const w = win(tab('X', 'X'), tab('N', 'NEW'), tab('S1', 'S1'))
  const agents = { N: ['anew'], S1: ['as1'] }
  expect(rankTabs(w, agents, projectOf, usage)).toEqual(['S1', 'N', 'X'])
})

test('rankTabs keeps the order when nothing ranks', () => {
  expect(rankTabs(win(tab('A', 'A'), tab('B', 'B')), {}, {}, usage)).toBeNull()
  expect(rankTabs(win(tab('S1', 'S1'), tab('S2', 'S2')), { S1: ['as1'], S2: ['as2'] }, projectOf, usage)).toBeNull()
})

test('SORT_PY reads its order from argv, not stdin', () => {
  expect(SORT_PY).toContain('sys.argv[2]')
  expect(SORT_PY).not.toContain('sys.stdin')
})

// Command tests: $.process.run stands in for python3, ps and the session files.
const VENV_PY = '/home/me/.config/spine/venv/bin/python3'
let venv = false
const pyBins: string[] = []
let pyExit = 0
let listed: ListedWindow[] = []
const applied: string[] = []
let config: string | null = null
let applyOut: string | null = null
let usageBody: unknown = usage
let directory: unknown[] = []

function world(on: On) {
  pyExit = 0
  venv = false
  pyBins.length = 0
  applyOut = null
  applied.length = 0
  config = JSON.stringify({ url: 'https://spine.test/', token: 't' })
  usageBody = usage
  directory = [
    { id: 'as1', project_id: 'spine' },
    { id: 'as2', project_id: 'spine' },
    { id: 'ah1', project_id: 'helm' },
  ]
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'narrow' } }))
  on('ui.panes', () => ({ value: [] }))
  on('tool.register', () => ({ value: { tool: 'mcp__spine__terminal_paste' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('fs.exists', (_, e) => ({ value: venv && e.path === VENV_PY }))
  on('fs.read', (_, e) => {
    if (e.path === '/home/me/.config/spine/config.json' && config) return { value: config }
    const pid = /sessions\/(\d+)\.json$/.exec(e.path)?.[1]
    if (pid) return { value: JSON.stringify({ session_id: { 1: 'as1', 2: 'as2', 3: 'ah1' }[pid] }) }
    throw new Error('ENOENT')
  })
  on('process.run', (_, e) => {
    const out = (stdout: string, exitCode = 0, stderr = '') => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'ps') {
      const n = { 'tty-S1': 1, 'tty-S2': 2, 'tty-H1': 3 }[e.argv[2]]
      return out(n ? `${n} /usr/bin/claude` : '')
    }
    if (e.argv[0] === 'python3' || e.argv[0] === VENV_PY) {
      pyBins.push(e.argv[0])
      if (pyExit) return out('', pyExit, pyExit === 3 ? '\n  python3: command not found\nmore' : '')
      if (e.argv[3] === 'list') return out(JSON.stringify(listed))
      applied.push(e.argv[4])
      return out(applyOut ?? JSON.stringify({ windows: 1, applied: ['w1'] }))
    }
    return out('')
  })
  on('http.fetch', (_, e) => {
    const body = e.url.includes('/usage') ? usageBody : { directory }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(body) } }
  })
}

test('/spine-sort-tabs sorts and reports', async ($, on) => {
  world(on)
  listed = [win(tab('H', 'H1'), tab('S2', 'S2'), tab('X', 'X'), tab('S1', 'S1'))]
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'spine-sort-tabs', args: '' })).text).toBe('Sorted 4 tabs in 1 window')
  expect(JSON.parse(applied[0])).toEqual({ w1: ['S1', 'S2', 'H', 'X'] })
})

test('/spine-sort-tabs says when tabs are already in order, without applying', async ($, on) => {
  world(on)
  listed = [win(tab('S1', 'S1'), tab('S2', 'S2'), tab('H', 'H1'))]
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'spine-sort-tabs', args: '' })).text).toBe('Tabs already in order')
  expect(applied).toEqual([])
})

test('/spine-sort-tabs maps python exit codes to advice', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  pyExit = 2
  expect((await $.command.run({ command: 'spine-sort-tabs', args: '' })).text).toContain('python3 -m venv ~/.config/spine/venv && ~/.config/spine/venv/bin/pip install iterm2')
  pyExit = 3
  expect((await $.command.run({ command: 'spine-sort-tabs', args: '' })).text).toContain('Enable Python API')
  expect((await $.command.run({ command: 'spine-sort-tabs', args: '' })).text).toContain('(python3: command not found)')
})

test('/spine-sort-tabs without config says so', async ($, on) => {
  world(on)
  config = null
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'spine-sort-tabs', args: '' })).text).toContain("Spine isn't configured")
})

test('/spine-sort-tabs reports what apply did, not what was planned', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  listed = [win(tab('H', 'H1'), tab('S1', 'S1'))]
  applyOut = '{"windows":0,"applied":[]}'
  expect((await $.command.run({ command: 'spine-sort-tabs', args: '' })).text).toBe('Tabs changed while sorting; run it again')

  listed = [win(tab('H', 'H1'), tab('S1', 'S1')), { windowId: 'w2', tabs: [tab('H2', 'H1'), tab('S3', 'S2'), tab('S4', 'S1')] }]
  applyOut = '{"windows":1,"applied":["w2"]}'
  expect((await $.command.run({ command: 'spine-sort-tabs', args: '' })).text).toBe('Sorted 3 tabs in 1 window')
})

test('/spine-sort-tabs prefers Spine\'s venv python, else python3 on PATH', async ($, on) => {
  world(on)
  listed = [win(tab('S1', 'S1'), tab('S2', 'S2'), tab('H', 'H1'))]
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'spine-sort-tabs', args: '' })
  expect(pyBins).toEqual(['python3'])
  venv = true
  pyBins.length = 0
  await $.command.run({ command: 'spine-sort-tabs', args: '' })
  expect(pyBins).toEqual([VENV_PY])
})
