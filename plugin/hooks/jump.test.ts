import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { claudePids, jumpLines, jumpRows, matchRows, parseSplits } from './jump'
import type { JumpRow, SnapshotCache } from '../types'

const agent = (id: string, name: string, project: string, extra: object = {}) => ({
  id, project_id: project, project_name: project, session_name: name, cwd: `/w/${project}`, git_toplevel: null, branch: null,
  status: 'online', waiting_reason: null, waiting_since: null, current_task: null, last_progress: null,
  terminal_app: 'iTerm2', terminal_tab: null, last_seen: new Date(0).toISOString(), ...extra,
})
const NOW = Date.parse('2026-12-01T12:00:00Z')
const SNAP: SnapshotCache = {
  at: NOW,
  agents: [
    agent('agent-a', 'fix-login', 'spine'),
    agent('agent-b', 'billing', 'helm', { status: 'waiting', waiting_since: '2026-12-01T11:56:00Z', objective: 'Stripe webhooks' }),
  ],
  artifacts: [],
  projects: {},
  extra: {},
}
const split = (win: number, tab: number, termId: string, agentId: string) => ({ win, tab, termId, tty: `ttys00${tab}`, agentId })

test('parseSplits reads one split per line and drops what is not one', () => {
  expect(parseSplits('1|1|AAA|/dev/ttys003\n1|2|BBB|/dev/ttys004\n\ngarbage\n2|1|CCC|/dev/ttys010\n')).toEqual([
    { win: 1, tab: 1, termId: 'AAA', tty: 'ttys003' },
    { win: 1, tab: 2, termId: 'BBB', tty: 'ttys004' },
    { win: 2, tab: 1, termId: 'CCC', tty: 'ttys010' },
  ])
})

test('claudePids keeps only claude processes, by tty', () => {
  const ps = 'ttys003    101 -zsh\nttys003    202 claude\nttys004    303 /opt/bin/claude\n??         404 claude\nttys005    505 vim\n'
  const pids = claudePids(ps)
  expect(pids.get('ttys003')).toEqual(['202'])
  expect(pids.get('ttys004')).toEqual(['303'])
  expect(pids.has('ttys005')).toBe(false)
})

test('jumpRows lists sessions in tab order with their names and status', () => {
  const rows = jumpRows([split(1, 4, 'B', 'agent-b'), split(1, 2, 'A', 'agent-a'), split(1, 7, 'X', 'unknown-session-id')], SNAP, NOW)
  expect(rows.map(r => [r.where, r.name, r.project, r.status])).toEqual([
    ['tab 2', 'fix-login', 'spine', 'online'],
    ['tab 4', 'billing', 'helm', 'waiting 4m'],
    // Not in the snapshot: still listed, by the start of its id.
    ['tab 7', 'unknown-', null, null],
  ])
  // With two windows the window is named too.
  expect(jumpRows([split(1, 1, 'A', 'agent-a'), split(2, 1, 'B', 'agent-b')], SNAP, NOW).map(r => r.where)).toEqual(['w1 tab 1', 'w2 tab 1'])
})

const ROWS: JumpRow[] = jumpRows([split(1, 2, 'A', 'agent-a'), split(1, 4, 'B', 'agent-b'), split(1, 7, 'X', 'unknown-session-id')], SNAP, NOW)

test('jumpLines numbers and aligns the rows, and cuts them to the width', () => {
  expect(jumpLines(ROWS)).toEqual(['1  tab 2  fix-login  spine · online', '2  tab 4  billing    helm · waiting 4m', '3  tab 7  unknown-'])
  expect(jumpLines(ROWS, 20)[1]).toBe('2  tab 4  billing  …')
})

test('matchRows takes a number, an exact name, or a part of the name, project or objective', () => {
  expect(matchRows(ROWS, '2').map(r => r.name)).toEqual(['billing'])
  expect(matchRows(ROWS, '9')).toEqual([])
  expect(matchRows(ROWS, 'FIX').map(r => r.name)).toEqual(['fix-login'])
  expect(matchRows(ROWS, 'helm').map(r => r.name)).toEqual(['billing'])
  expect(matchRows(ROWS, 'stripe').map(r => r.name)).toEqual(['billing'])
  expect(matchRows(ROWS, 'i').map(r => r.name)).toEqual(['fix-login', 'billing'])
  expect(matchRows(ROWS, '  ')).toEqual([])
})

// The command and the pane: osascript stands in for iTerm2.
const PANE = { plugin: 'spine', component: 'Pane', requestId: 'spine-focus', props: { id: 'spine-focus', title: 'Spine focus', bodyColumns: 60 } } as const
const selected: string[] = []
let listOut: string | null = '1|2|A|/dev/ttys002\n1|3|N|/dev/ttys009\n1|4|B|/dev/ttys004\n'
let selectOut = 'ok'
let opened = 0

function world(on: On) {
  selected.length = 0
  listOut = '1|2|A|/dev/ttys002\n1|3|N|/dev/ttys009\n1|4|B|/dev/ttys004\n'
  selectOut = 'ok'
  opened = 0
  mock.clock(on)
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => {
    opened++
    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: [] }))
  on('tool.register', () => ({ value: { tool: 'mcp__spine__terminal_paste' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('fs.read', (_, e) => {
    if (e.path === '/home/me/.config/spine/snapshot.json') return { value: JSON.stringify({ ...SNAP, agents: SNAP.agents.map(a => ({ ...a, waiting_since: null, status: 'online' })) }) }
    const pid = /sessions\/(\d+)\.json$/.exec(e.path)?.[1]
    const id = pid && { 202: 'agent-a', 404: 'agent-b' }[pid]
    if (id) return { value: JSON.stringify({ session_id: id }) }
    throw new Error('ENOENT')
  })
  on('process.run', (_, e) => {
    const out = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'ps') return out('ttys002  202 claude\nttys009  303 -zsh\nttys004  404 claude\n')
    if (e.argv[0] === 'osascript' && e.argv[3]) {
      selected.push(e.argv[3])
      return out(selectOut)
    }
    if (e.argv[0] === 'osascript') return listOut === null ? out('', 1) : out(listOut)
    return out('')
  })
}

const start = ($: { session: { start: (a: { cwd: string; surface: 'terminal'; isInteractive: true }) => Promise<unknown> } }) => $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })

test('/spine-jump lists the sessions, skips tabs without one, and opens the list in the pane', async ($, on) => {
  world(on)
  await start($)
  const before = opened
  const r = await $.command.run({ command: 'spine-jump', args: '' })
  expect(r.text).toBe(['2 Claude sessions in iTerm2. Press one in the Spine pane, or /spine-jump <number or name>.', '1  tab 2  fix-login  spine · online', '2  tab 4  billing    helm · online'].join('\n'))
  expect(r.isTextDisplayOnly).toBe(true)
  expect(opened).toBe(before + 1)
  expect(selected).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const buttons = (await ui.findAll({ type: 'Button' })).map(b => b.text)
  expect(buttons).toContain('▾ Sessions · 2')
  expect(buttons.some(b => b.includes('1  tab 2  fix-login'))).toBe(true)
  // A press on a row jumps to its split and closes the list.
  await ui.press({ key: 'jump:B' })
  expect(selected).toEqual(['B'])
  expect((await ui.findAll({ type: 'Button' })).map(b => b.text)).toContain('▸ Sessions')
  await ui.unmount()
})

test('/spine-jump <number or name> jumps, and asks which when several match', async ($, on) => {
  world(on)
  await start($)
  expect((await $.command.run({ command: 'spine-jump', args: '2' })).text).toBe('Jumped to billing (tab 4)')
  expect((await $.command.run({ command: 'spine-jump', args: 'fix' })).text).toBe('Jumped to fix-login (tab 2)')
  expect(selected).toEqual(['B', 'A'])
  const many = (await $.command.run({ command: 'spine-jump', args: 'i' })).text ?? ''
  expect(many).toContain('2 sessions match "i"')
  expect(many).toContain('2  tab 4  billing')
  expect((await $.command.run({ command: 'spine-jump', args: 'nope' })).text).toContain('No session matches "nope".')
  expect(selected).toEqual(['B', 'A'])
})

test('/spine-jump says why when there is nothing to jump to, or the tab is gone', async ($, on) => {
  world(on)
  await start($)
  selectOut = 'gone'
  expect((await $.command.run({ command: 'spine-jump', args: '1' })).text).toBe('fix-login: that tab is closed')
  listOut = '1|3|N|/dev/ttys009\n'
  expect((await $.command.run({ command: 'spine-jump', args: '' })).text).toBe('Jump: no Claude sessions in iTerm2 tabs.')
  listOut = null
  expect((await $.command.run({ command: 'spine-jump', args: '' })).text).toBe("Jump: couldn't list iTerm2's tabs.")
})
