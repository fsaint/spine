import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { foreground, refusal, TOOL } from './terminal'

type World = {
  /** This session's tty, or null outside a terminal. */
  tty: string | null
  /** What iTerm2 answers the first open: a new split, or none for the tty. */
  ensure: string
  /** `ps` of the split's tty. */
  ps: string
  /** What the paste script answers. */
  paste?: string
}

/** Every osascript call: the arguments after the script. */
const scripts: { kind: 'ensure' | 'paste'; args: string[] }[] = []
/** The paste script itself, as last run. */
let pasteScript = ''

function world(on: On, w: World) {
  scripts.length = 0
  mock.env(on, { HOME: '/home/me' })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'narrow' } }))
  on('ui.panes', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/work/my repo' }))
  on('process.run', (_, e) => {
    const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const [cmd, , script = '', ...args] = e.argv
    if (cmd === 'sh') return w.tty ? ok(w.tty) : ok('', 1)
    if (cmd === 'ps') return ok(w.ps)
    if (cmd === 'osascript' && script.includes('split horizontally')) {
      scripts.push({ kind: 'ensure', args })
      // The id from last time is found again.
      return ok(args[1] ? `open|${args[1]}|/dev/ttys030` : w.ensure)
    }
    if (cmd === 'osascript') {
      scripts.push({ kind: 'paste', args })
      pasteScript = script
      return ok(w.paste ?? 'ok')
    }
    return ok('')
  })
}

const AT_PROMPT = 'Ss   login\nS+   -zsh\n'

test('pastes one line into a new split, without Enter, and reuses the split', async ($, on) => {
  world(on, { tty: 'ttys021', ensure: 'new|SPLIT-1|/dev/ttys030', ps: AT_PROMPT })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const first = await $.tool.run({ tool: TOOL, tool_use_id: 't1', command: `gcloud auth login && echo "it's done"\n` })
  expect(first.deny).toBeUndefined()
  expect(String(first.result)).toContain('NOT run')
  expect(String(first.result)).toContain('just opened')
  // The split is cut from this session's own tab, in its folder.
  expect(scripts[0]).toEqual({ kind: 'ensure', args: ['/dev/ttys021', '', '/work/my repo'] })
  // The line as given, less the trailing newline that would have run it.
  expect(scripts[1]).toEqual({ kind: 'paste', args: ['SPLIT-1', `gcloud auth login && echo "it's done"`] })

  const second = await $.tool.run({ tool: TOOL, tool_use_id: 't1', command: 'npm run dev' })
  expect(String(second.result)).not.toContain('just opened')
  expect(scripts[2]).toEqual({ kind: 'ensure', args: ['/dev/ttys021', 'SPLIT-1', '/work/my repo'] })
  expect(scripts[3]).toEqual({ kind: 'paste', args: ['SPLIT-1', 'npm run dev'] })
})

test('the paste script never presses Enter', async ($, on) => {
  world(on, { tty: 'ttys021', ensure: 'open|SPLIT-1|/dev/ttys030', ps: AT_PROMPT })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.run({ tool: TOOL, tool_use_id: 't1', command: 'ls' })

  const writes = pasteScript.split('\n').filter(l => l.includes('write text'))
  expect(writes.length).toBe(1)
  expect(writes[0]).toContain('newline NO')
})

test('refuses a command that would run itself, before touching iTerm2', async ($, on) => {
  world(on, { tty: 'ttys021', ensure: 'new|SPLIT-1|/dev/ttys030', ps: AT_PROMPT })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const command of ['rm -rf build\nnpm run build', 'echo a\rb', 'ls \u0003', 'git sta\t', '   ', 'x'.repeat(4001)]) {
    const done = await $.tool.run({ tool: TOOL, tool_use_id: 't1', command })
    expect(typeof done.deny).toBe('string')
  }
  expect(scripts).toEqual([])
})

test('refuses while a program other than a shell holds the split', async ($, on) => {
  world(on, { tty: 'ttys021', ensure: 'open|SPLIT-1|/dev/ttys030', ps: 'Ss   login\nS    -zsh\nS+   /usr/bin/vim\n' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const done = await $.tool.run({ tool: TOOL, tool_use_id: 't1', command: 'ls' })
  expect(done.deny).toContain('vim is running')
  expect(scripts.map(s => s.kind)).toEqual(['ensure'])
})

test('says why when there is no iTerm2 tab to split, or the split closed', async ($, on) => {
  const w: World = { tty: null, ensure: 'nohost', ps: AT_PROMPT }
  world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect((await $.tool.run({ tool: TOOL, tool_use_id: 't1', command: 'ls' })).deny).toContain('no terminal of its own')
  expect(scripts).toEqual([])

  w.tty = 'ttys021'
  expect((await $.tool.run({ tool: TOOL, tool_use_id: 't1', command: 'ls' })).deny).toContain('iTerm2 only')

  w.ensure = 'open|SPLIT-1|/dev/ttys030'
  w.paste = 'gone'
  expect((await $.tool.run({ tool: TOOL, tool_use_id: 't1', command: 'ls' })).deny).toContain('closed')
})

test('/spine-terminal opens the split by hand', async ($, on) => {
  world(on, { tty: 'ttys021', ensure: 'new|SPLIT-1|/dev/ttys030', ps: AT_PROMPT })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect((await $.command.run({ command: 'spine-terminal', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } })).text).toBe('Terminal pane opened under this tab.')
  expect((await $.command.run({ command: 'spine-terminal', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } })).text).toBe('The terminal pane is already open.')
  expect(scripts.every(s => s.kind === 'ensure')).toBe(true)
})

test('refusal and foreground, on their own', () => {
  expect(refusal('ls -la')).toBe(null)
  expect(refusal('echo "héllo wörld" | pbcopy')).toBe(null)
  expect(refusal('a\nb')).toContain('one line')
  expect(foreground(AT_PROMPT)).toBe(null)
  expect(foreground('Ss   login\nS    -zsh\nS+   ssh\n')).toBe('ssh')
  // A background job does not hold the terminal.
  expect(foreground('Ss   login\nS+   -zsh\nS    node\n')).toBe(null)
  expect(foreground('S+   /opt/homebrew/bin/fish\n')).toBe(null)
})
