import type { EngineInterface as $, On } from 'claude-code'

import { sessionOnTty } from './tty'

// /spine-sort-tabs: reorders the iTerm2 tabs of every window. Tabs are grouped
// by project, the most used project (time in front, last 7 days, from
// GET /usage) on the left; inside a group, by the tab's own time; tabs with no
// known agent go to the far right. iTerm2 is driven through its Python API
// (Spine's venv python, or python3, + the `iterm2` package) in one short script. Runs only when asked.

export type ListedTab = { tabId: string; splits: { id: string; tty: string }[] }
export type ListedWindow = { windowId: string; tabs: ListedTab[] }

// The same shape as Usage in @spine/shared; the plugin doesn't depend on it.
type Usage = {
  projects: { project_id: string; name: string; seconds: number }[]
  terms: { term_id: string; seconds: number }[]
}
type Config = { url: string; token: string }

/** New tab order for one window; returns null when it equals the current order. */
export function rankTabs(win: ListedWindow, agentsOfTab: Record<string, string[]>, projectOf: Record<string, string>, usage: Usage): string[] | null {
  const projectSecs = new Map(usage.projects.map(p => [p.project_id, p.seconds]))
  const termSecs = new Map(usage.terms.map(t => [t.term_id, t.seconds]))
  const rows = win.tabs.map((t, index) => {
    let project: string | null = null
    for (const a of agentsOfTab[t.tabId] ?? []) {
      const p = projectOf[a]
      if (p && (project === null || (projectSecs.get(p) ?? 0) > (projectSecs.get(project) ?? 0))) project = p
    }
    return { id: t.tabId, index, project, seconds: t.splits.reduce((n, s) => n + (termSecs.get(s.id) ?? 0), 0) }
  })
  // A group sits where its busiest project does; equal projects keep their first tab's place.
  const first = new Map<string, number>()
  for (const r of rows) if (r.project && !first.has(r.project)) first.set(r.project, r.index)
  const sorted = [...rows].sort((a, b) => {
    if (!a.project || !b.project) return a.project ? -1 : b.project ? 1 : a.index - b.index
    if (a.project !== b.project) {
      return (projectSecs.get(b.project) ?? 0) - (projectSecs.get(a.project) ?? 0) || first.get(a.project)! - first.get(b.project)!
    }
    return b.seconds - a.seconds || a.index - b.index
  })
  const order = sorted.map(r => r.id)
  return order.every((id, i) => id === win.tabs[i].tabId) ? null : order
}

export const SORT_PY = `import sys, json
try:
    import iterm2
except ImportError:
    sys.exit(2)
async def main(conn):
    app = await iterm2.async_get_app(conn)
    if sys.argv[1] == 'list':
        out = []
        for w in app.windows:
            tabs = []
            for t in w.tabs:
                tabs.append({'tabId': t.tab_id, 'splits': [
                    {'id': s.session_id, 'tty': await s.async_get_variable('tty')} for s in t.sessions]})
            out.append({'windowId': w.window_id, 'tabs': tabs})
        print(json.dumps(out))
    else:
        want = json.loads(sys.argv[2])
        done = []
        for w in app.windows:
            order = want.get(w.window_id)
            by = {t.tab_id: t for t in w.tabs}
            if not order or sorted(order) != sorted(by):
                continue  # absent, or tabs changed since list
            await w.async_set_tabs([by[i] for i in order])
            done.append(w.window_id)
        print(json.dumps({'windows': len(done), 'applied': done}))
try:
    iterm2.run_until_complete(main)
except Exception:
    sys.exit(3)
`

/** Spine's own Python, so the iterm2 package needn't go into a Homebrew-managed one (PEP 668 refuses that). */
export const VENV = '.config/spine/venv'
const PIP = `Sort tabs needs the iterm2 Python package. Run once: \`python3 -m venv ~/${VENV} && ~/${VENV}/bin/pip install iterm2\``
const API = 'Sort tabs could not reach iTerm2: turn on Settings > General > Magic > Enable Python API, then try again.'

// API advice plus the first line of stderr, so a missing python3 or a traceback shows.
function apiAdvice(stderr: string): string {
  const line = stderr.split('\n').map((l) => l.trim()).find(Boolean)
  return line ? `${API} (${line.slice(0, 120)})` : API
}

/** Spine's venv Python when it exists, else the python3 on PATH. */
async function python($: $, home: string): Promise<string> {
  const venv = `${home}/${VENV}/bin/python3`
  return (await $.fs.exists(venv).catch(() => false)) ? venv : 'python3'
}

async function py($: $, bin: string, ...args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const r = await $.process.run([bin, '-c', SORT_PY, ...args], { timeoutMs: 10_000 })
  return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? '' }
}

async function get<T>($: $, c: Config, path: string): Promise<T> {
  const r = await $.http.fetch(c.url.replace(/\/+$/, '') + path, { headers: { authorization: `Bearer ${c.token}` } })
  if (!r.ok) throw new Error(`${path}: ${r.status}`)
  return JSON.parse(r.text) as T
}

// Read here, not passed in from focus.tsx: the engine refuses a $ handed to a function value, and focus.tsx can't be imported (cycle).
async function loadConfig($: $, home: string): Promise<Config | null> {
  try {
    const c = JSON.parse(await $.fs.read(`${home}/.config/spine/config.json`)) as { url?: unknown; token?: unknown }
    return typeof c.url === 'string' && typeof c.token === 'string' ? { url: c.url, token: c.token } : null
  } catch {
    return null
  }
}

async function sortTabs($: $): Promise<string> {
  const home = await $.env.get('HOME')
  const c = home ? await loadConfig($, home) : null
  if (!home || !c) return "Spine isn't configured: run the Spine install first."
  const bin = await python($, home)
  const listed = await py($, bin, 'list')
  if (listed.exitCode === 2) return PIP
  if (listed.exitCode !== 0) return apiAdvice(listed.stderr)
  const windows = JSON.parse(listed.stdout) as ListedWindow[]
  const [usage, snap] = await Promise.all([get<Usage>($, c, '/usage?days=7'), get<{ directory?: { id: string; project_id: string }[] }>($, c, '/api/snapshot')])
  const projectOf: Record<string, string> = {}
  for (const a of snap.directory ?? []) projectOf[a.id] = a.project_id

  const orders: Record<string, string[]> = {}
  for (const w of windows) {
    const agentsOfTab: Record<string, string[]> = {}
    for (const t of w.tabs) {
      const ids = await Promise.all(t.splits.map(s => sessionOnTty($, home, (s.tty ?? '').replace('/dev/', ''))))
      agentsOfTab[t.tabId] = ids.filter((x): x is string => !!x)
    }
    const order = rankTabs(w, agentsOfTab, projectOf, usage)
    if (order) {
      orders[w.windowId] = order
    }
  }
  const n = Object.keys(orders).length
  if (!n) return 'Tabs already in order'
  const applied = await py($, bin, 'apply', JSON.stringify(orders))
  if (applied.exitCode === 2) return PIP
  if (applied.exitCode !== 0) return apiAdvice(applied.stderr)
  // Count what iTerm2 says it moved: a window whose tabs changed since the list is skipped.
  let done: string[] = []
  try {
    done = ((JSON.parse(applied.stdout) as { applied?: unknown }).applied as string[]).filter(id => id in orders)
  } catch {
    // unreadable: report nothing moved
  }
  if (!done.length) return 'Tabs changed while sorting; run it again'
  const moved = done.reduce((t, id) => t + orders[id].length, 0)
  return `Sorted ${moved} tab${moved === 1 ? '' : 's'} in ${done.length} window${done.length === 1 ? '' : 's'}`
}

export function registerSortTabs(on: On): void {
  on('command.run', { command: 'spine-sort-tabs' }, async $ => {
    try {
      return { text: await sortTabs($) }
    } catch {
      return { text: 'Sort tabs failed: Spine or iTerm2 did not answer.' }
    }
  })
}
