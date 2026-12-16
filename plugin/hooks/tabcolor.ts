import type { EngineInterface as $, On } from 'claude-code'

import type { SnapshotCache } from '../types'
import { claudePids } from './jump'

// /color also tints the iTerm2 tabs of every Claude session in the same Spine
// project, with iTerm2's proprietary escape (OSC 6) written to each one's tty.
// Other terminals ignore it. The project comes from the snapshot the focus pane
// caches; the ttys from ps and the session files the SessionStart hook writes.
// The color is kept per project in the plugin's store, and a session started
// in that project later tints its own tab with it.
//
// Spine keeps the project's color too, so the dashboards show it: /color sends it
// with PATCH /agents/self, and every session follows the project's color on the
// server, so a tab on another host (a Linux box over ssh from iTerm2) or one that
// missed the /color comes to match. On Linux the tty is pts/N: iTerm2 still reads
// the escape when it comes back over ssh.

/** This session's tty: the first of its ancestors with one; ttys003 on macOS, pts/3 on Linux. */
export const TAB_TTY = `p=$PPID
while [ "\${p:-0}" -gt 1 ]; do
  t=$(ps -o tty= -p "$p" | tr -d ' ')
  case "$t" in ttys*|pts/*) echo "$t"; exit 0;; esac
  p=$(ps -o ppid= -p "$p" | tr -d ' ')
done
exit 1`

/** Calls Spine as this session (x-spine-session); the parsed body, or null on any failure. */
async function spineCall($: $, method: 'GET' | 'PATCH', path: string, body?: unknown): Promise<unknown> {
  try {
    const home = await $.env.get('HOME')
    const c = home ? await readJson<{ url?: unknown; token?: unknown }>($, `${home}/.config/spine/config.json`) : null
    if (!c || typeof c.url !== 'string' || typeof c.token !== 'string') return null
    const r = await $.http.fetch(c.url.replace(/\/+$/, '') + path, {
      method,
      headers: { authorization: `Bearer ${c.token}`, 'x-spine-session': await $.session.id(), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return r.ok ? (JSON.parse(r.text) as unknown) : null
  } catch {
    return null
  }
}

/** What this session last painted on its own tab; undefined before it painted anything. */
let painted: string | undefined

/** Claude Code's /color names, as RGB for the tab. */
export const TAB_RGB: Readonly<Record<string, readonly [number, number, number]>> = {
  red: [220, 50, 47],
  blue: [38, 139, 210],
  green: [64, 160, 43],
  yellow: [223, 180, 0],
  purple: [136, 57, 239],
  orange: [254, 100, 11],
  pink: [234, 118, 203],
  cyan: [23, 146, 153],
}

/** The escape for a /color argument: `default` resets the tab; null for a name /color refuses. */
export function tabColorEscape(arg: string): string | null {
  const name = arg.trim().toLowerCase()
  if (name === 'default') return '\x1b]6;1;bg;*;default\x07'
  const rgb = TAB_RGB[name]
  if (!rgb) return null
  return (['red', 'green', 'blue'] as const).map((c, i) => `\x1b]6;1;bg;${c};brightness;${rgb[i]}\x07`).join('')
}

/** The project id of a session, from the snapshot the pane caches; null until Spine has listed it. */
export function projectOf(snap: SnapshotCache | null, id: string): string | null {
  return snap?.projects?.[id] ?? snap?.agents?.find(a => a.id === id)?.project_id ?? null
}

async function out($: $, argv: string[]): Promise<string | null> {
  try {
    const r = await $.process.run(argv, { timeoutMs: 3000 })
    return r.exitCode === 0 ? r.stdout : null
  } catch {
    return null
  }
}

async function readJson<T>($: $, path: string): Promise<T | null> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return null
  }
}

/** Writes the escape to each tty in one sh; what it wrote to. */
async function paint($: $, seq: string, ttys: readonly string[]): Promise<string[]> {
  const to = [...new Set(ttys)].filter(t => /^(ttys\d+|pts\/\d+)$/.test(t))
  if (!to.length) return []
  // The escape goes as printf's argument through %s, so nothing in it is read as a format.
  const ok = await out($, ['sh', '-c', 's=$1; shift; for t; do printf "%s" "$s" > "/dev/$t" 2>/dev/null; done; exit 0', 'sh', seq, ...to])
  return ok === null ? [] : to
}

const keyOf = (project: string) => `tab-color:${project}`

/**
 * Tints this session's tab and every tab whose Claude session is in the same Spine
 * project, and keeps the color for the project, so a session started there later
 * picks it up. Quiet on any failure; the ttys written to.
 */
export async function setTabColor($: $, arg: string): Promise<string[]> {
  const seq = tabColorEscape(arg)
  if (!seq) return []
  const name = arg.trim().toLowerCase()
  painted = name
  // Spine finds the project itself, so this goes even when the snapshot has not listed the session yet.
  void spineCall($, 'PATCH', '/agents/self', { color: name })
  try {
    const home = await $.env.get('HOME')
    const self = await $.session.id()
    const own = (await out($, ['sh', '-c', TAB_TTY]))?.trim() ?? ''
    const snap = home ? await readJson<SnapshotCache>($, `${home}/.config/spine/snapshot.json`) : null
    const project = projectOf(snap, self)
    const ttys = own ? [own] : []
    if (home && project) {
      if (name === 'default') await $.store.delete(keyOf(project)).catch(() => undefined)
      else await $.store.set(keyOf(project), name).catch(() => undefined)
      const pids = claudePids((await out($, ['ps', '-A', '-o', 'tty=,pid=,comm='])) ?? '')
      for (const [tty, list] of pids) {
        if (tty === own) continue
        for (const pid of list) {
          const id = (await readJson<{ session_id?: unknown }>($, `${home}/.config/spine/sessions/${pid}.json`))?.session_id
          if (typeof id === 'string' && projectOf(snap, id) === project) {
            ttys.push(tty)
            break
          }
        }
      }
    }
    return await paint($, seq, ttys)
  } catch {
    return []
  }
}

/** At session start (focus.tsx's hook calls it): this tab takes its project's color, if one was set. Waits for Spine to list the session. */
export async function applyProjectColor($: $, tries = 4, gapMs = 5000): Promise<string | null> {
  try {
    const home = await $.env.get('HOME')
    if (!home) return null
    const self = await $.session.id()
    for (let i = 0; i < tries; i++) {
      if (i) await $.clock.sleep(gapMs)
      const project = projectOf(await readJson<SnapshotCache>($, `${home}/.config/spine/snapshot.json`), self)
      if (!project) continue
      const name = await $.store.get(keyOf(project))
      const seq = typeof name === 'string' ? tabColorEscape(name) : null
      if (!seq) return null
      const own = (await out($, ['sh', '-c', TAB_TTY]))?.trim() ?? ''
      if (!(await paint($, seq, [own])).length) return null
      painted ??= name as string
      return name as string
    }
    return null
  } catch {
    return null
  }
}

/**
 * Brings this tab to the project's color on Spine, when that differs from what it
 * last painted. A tab that never painted and whose project has no color is left
 * alone. Keeps the plugin's store in step. What it painted, or null.
 */
export async function followProjectColor($: $): Promise<string | null> {
  try {
    const r = (await spineCall($, 'GET', '/agents/self')) as { project?: { id?: unknown; color?: unknown } } | null
    const project = r?.project
    if (!project || typeof project.id !== 'string') return null
    const want = typeof project.color === 'string' && TAB_RGB[project.color] ? project.color : 'default'
    if (want === (painted ?? 'default')) return null
    const own = (await out($, ['sh', '-c', TAB_TTY]))?.trim() ?? ''
    if (!(await paint($, tabColorEscape(want)!, [own])).length) return null
    painted = want
    if (want === 'default') await $.store.delete(keyOf(project.id)).catch(() => undefined)
    else await $.store.set(keyOf(project.id), want).catch(() => undefined)
    return want
  } catch {
    return null
  }
}

/** For tests: forget what this session painted. */
export function resetPainted(): void {
  painted = undefined
}

export function registerTabColor(on: On): void {
  // The built-in /color runs first and answers as always; the tabs and Spine follow.
  on('command.run', { command: 'color' }, async ($, e, next) => {
    const done = await next(e)
    void setTabColor($, e.args)
    return done
  })
}
