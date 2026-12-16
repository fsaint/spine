import { atom, read, update } from 'claude-code'
import type { EngineInterface as $, Register } from 'claude-code'

import type { Focus, FocusAgent, FocusArtifact, FocusCache, FocusMcp, FocusPlugin, FocusSkillGroup, FocusWait, FocusSkills, FocusUse, FocusView, McpCache, Scope, ScopeFilter, SnapshotCache, Uses } from '../types'
import { bannerLines, bannerName } from './banner'
import { registerSortTabs } from './sorttabs'
import { applyProjectColor, followProjectColor, registerTabColor } from './tabcolor'
import { sessionOnTty } from './tty'
import { JUMP_EMPTY, JUMP_SHAPE, jumpLines, jumpTo, jumpToAgent, refreshJump, registerJump, toggleJump } from './jump'
import { declareTerminal, registerTerminal } from './terminal'
import { isWakeOn, registerWake, setWake, startWake } from './wake'
import { BUCKET_MS, FLUSH_MS, Meter, flush, measure } from './usage'

// The focus pane: follows the focused iTerm2 tab and shows its Spine session
// and the newest artifacts in its project.
//
// Tab tty (AppleScript) -> the claude process on that tty (ps) -> the session
// file the SessionStart hook wrote -> the Spine agent. Every session runs this
// module, so they share two caches under ~/.config/spine/:
//   focus.json     which agent is focused; reprobed when older than PROBE_MS
//   snapshot.json  agents and artifacts from /api/snapshot; refreshed every SNAP_MS
// Each session also publishes its own MCP servers to mcp/<session>.json, drawn
// or not, since only it can list them and any pane may come to show it.
// Whoever finds a cache stale refreshes it, the rest just read it. A switch is
// drawn from snapshot.json, so no request sits between a tab switch and the
// pane. A session whose pane is not drawn does nothing. Every step fails
// quiet; nothing here blocks a turn.

const PANE = 'spine-focus'
const POLL_MS = 500
/** A probe younger than this is reused as is. */
const PROBE_MS = 400
/** The snapshot is refreshed at most this often... */
const SNAP_MS = 4000
/** How often a terminal session checks its project's color on Spine. */
const COLOR_MS = 10_000
/** ...or after this long when it lacks the focused agent. */
const MISS_MS = 1000
/** A session publishes its MCP servers this often; servers connect over the first seconds of a session. */
const MCP_MS = 10000
/** The order a press on a list's heading steps through. */
const FILTERS: ScopeFilter[] = ['all', 'here', 'global']
/** A session counts its skills this often: they change only when a plugin or a skill file does. */
const SKILLS_MS = 60000
/** How many uses a session keeps, and how many the pane lists. */
const RECENT_KEPT = 12
const RECENT_SHOWN = 5
/** How many waiting sessions the pane lists before `+N more`. */
const QUEUE_SHOWN = 5
const EMPTY: Focus = { agent: null, artifacts: [], note: null, queue: [], mcp: [], skills: null, recent: [], dirs: [], wake: false, updatedAt: null }

// Change the tag when Focus's fields change: it declines what an earlier version stored.
const focus = atom({ plugin: 'spine', key: 'focus' } as const, EMPTY, { shape: 'focus-11' })

// What this session used, kept across reloads of the plugin. Change the tag when Uses's fields change.
const uses = atom({ plugin: 'spine', key: 'uses' } as const, { mcp: {}, skills: {} } as Uses, { shape: 'uses-1' })

// What the person opened in the pane. Change the tag when FocusView's fields change.
const view = atom({ plugin: 'spine', key: 'view' } as const, { open: null, plugins: false, allMcp: false, allSkills: false, filter: 'all', confirm: null, moved: null } as FocusView, { shape: 'view-3' })

// The Sessions list, which jump.ts writes: read here through an atom of this file's own.
const jumpView = atom({ plugin: 'spine', key: 'jump' } as const, JUMP_EMPTY, { shape: JUMP_SHAPE })

let probing = false
let fetching = false
const meter = new Meter()
let lastFlush: number | undefined
let config: { url: string; token: string } | null = null
let homeDir: string | null = null
let mcpAt: number | undefined
let mcpSent: string | null = null
let skillsAt: number | undefined
let skillsRead: SkillsRead | null = null
let scopes: Map<string, ScopeInfo> = new Map()
/** The servers turned off for the session's project, by the names /mcp lists them under. */
let offHere: string[] = []
/** The installed plugins' names: what tells `plugin_<plugin>_<server>` apart into its two halves. */
let pluginList: string[] = []
/** The plugins the session's settings name, with which are off for its project. */
let pluginsHere: FocusPlugin[] = []
/** What the scopes were read for: the servers, skills and directories listed, and the last move's stamp. */
let scopesFor: string | null = null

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

/** This session's CLAUDE_CONFIG_DIR; null when it is not set. */
async function configDirOf($: $): Promise<string | null> {
  return ((await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) || '').replace(/\/+$/, '') || null
}

/** Claude Code's own config file: `.claude.json` in CLAUDE_CONFIG_DIR when a session sets it, else in the home folder. */
export const claudeJsonPath = (home: string, configDir: string | null | undefined) => `${configDir || home}/.claude.json`

async function readJson<T>($: $, path: string): Promise<T | null> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return null
  }
}

async function writeJson($: $, path: string, value: unknown) {
  try {
    await $.fs.write(path, JSON.stringify(value))
  } catch {
    // another session will write it
  }
}

async function loadConfig($: $) {
  if (config) return config
  const h = await home($)
  const c = h ? await readJson<{ url?: unknown; token?: unknown }>($, `${h}/.config/spine/config.json`) : null
  if (c && typeof c.url === 'string' && typeof c.token === 'string') config = { url: c.url.replace(/\/+$/, ''), token: c.token }
  return config
}

/**
 * Probes which agent is focused. The tty is resolved through ps every time: a
 * session file outlives a claude that crashed, and ttys are dealt out again
 * after a restart, so a remembered tty -> session pairing can name a dead one.
 */
async function probe($: $, h: string, prev: FocusCache | null, now: number): Promise<FocusCache> {
  const done = (targetId: string | null, note: string | null, termId: string | null = null): FocusCache => ({ probedAt: now, targetId, note, termId })
  const front = await sh($, ['sh', '-c', 'lsappinfo info -only name "$(lsappinfo front)"'])
  if (!front || !/"iTerm2"/.test(front)) return done(prev?.targetId ?? null, 'iTerm2 not frontmost', prev?.termId ?? null)
  // The tty and the split's id in one call; the id names the split for time-in-front counts.
  const tty = await sh($, ['osascript', '-e', 'tell application "iTerm2" to tell current session of current window to return (tty & " " & id)'])
  const m = tty && /^\/dev\/(ttys\d+) (\S+)$/.exec(tty)
  if (!m) return done(null, 'no Claude session in this tab')
  const id = await sessionOnTty($, h, m[1])
  if (id) return done(id, null, m[2] ?? null)
  return done(null, 'no Claude session in this tab')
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

/** One /api/snapshot, kept to what the pane draws; plus the focused agent if the snapshot lacks it. */
async function fetchSnapshot($: $, path: string, targetId: string | null, now: number) {
  const snap = await get<{ agents: FocusAgent[]; artifacts: FocusArtifact[]; directory: { id: string; project_id: string }[] }>($, '/api/snapshot')
  if (!snap) return
  const next: SnapshotCache = {
    at: now,
    agents: snap.agents,
    artifacts: snap.artifacts,
    projects: Object.fromEntries(snap.directory.map(d => [d.id, d.project_id])),
    extra: {},
  }
  if (targetId && !next.agents.some(a => a.id === targetId)) {
    // Offline, or registered after the snapshot was taken.
    const one = (await get<{ agent: FocusAgent }>($, `/agents/${encodeURIComponent(targetId)}`))?.agent
    if (one) next.extra[one.id] = one
  }
  await writeJson($, path, next)
}

/** What a server that still needs a sign-in offers in place of its tools. */
const AUTH_TOOLS = new Set(['authenticate', 'complete_authentication'])

/**
 * The MCP servers behind a tool list, in the order first seen: `mcp__<server>__<tool>`.
 * A server is only known by its tools, so one that failed to connect is not listed.
 * One whose only tools are the sign-in pair is waiting on authentication.
 */
export function mcpServers(tools: readonly string[]): FocusMcp[] {
  const out = new Map<string, { tools: number; other: number }>()
  for (const tool of tools) {
    const m = /^mcp__(.+?)__(.*)$/.exec(tool)
    if (!m?.[1]) continue
    const seen = out.get(m[1]) ?? { tools: 0, other: 0 }
    out.set(m[1], { tools: seen.tools + 1, other: seen.other + (AUTH_TOOLS.has(m[2] ?? '') ? 0 : 1) })
  }
  return [...out].map(([name, n]) => (n.other === 0 ? { name, tools: 0, needsAuth: true as const } : { name, tools: n.tools }))
}

/** Each server's tools by name, without the `mcp__<server>__` prefix, in the order listed. */
export function mcpTools(tools: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const tool of tools) {
    const m = /^mcp__(.+?)__(.*)$/.exec(tool)
    if (m?.[1]) (out[m[1]] ??= []).push(m[2] ?? '')
  }
  return out
}

/** A server's name as the pane shows it: `claude_ai_Seer_Helm` -> `Seer Helm`, `plugin_spine_spine` -> `spine`, `plugin_helm_helm-root` -> `helm-root`. */
export function mcpLabel(name: string): string {
  const hosted = /^claude_ai_(.+)$/.exec(name)
  if (hosted?.[1]) return hosted[1].replace(/_/g, ' ')
  const plugin = /^plugin_(.+)$/.exec(name)
  if (!plugin?.[1]) return name
  // plugin_<plugin>_<server>: the server is usually named for its plugin, so the plugin is dropped.
  const rest = plugin[1]
  for (let i = rest.indexOf('_'); i > 0; i = rest.indexOf('_', i + 1)) {
    if (rest.slice(i + 1).startsWith(rest.slice(0, i))) return rest.slice(i + 1)
  }
  return rest
}

/** `name` is the server or group the line stands for; `more` marks the `+N more` line. */
export type McpLine = { text: string; isProject: boolean; isOff: boolean; name?: string; more?: true }

/** The names listed under an opened row: one wrapped, indented run of at most `max` lines. */
export function openLines(names: readonly string[] | undefined, columns: number, max: number): string[] {
  if (!names) return ['  not listed by that session yet']
  if (!names.length) return ['  none']
  // A comma stays with its name; a name is never joined to the next.
  return wrapLines(names.join(', '), Math.max(8, columns - 2), max).map(l => `  ${l.replace(/\u0001/g, ' ')}`)
}

/** A server's tools as its opened row lists them: those called first, most called first, each with its `×N`. */
export function toolNames(m: FocusMcp | undefined): string[] | undefined {
  const used = m?.used ?? {}
  // \u0001 keeps the count on its name's line; openLines() draws it as a space.
  return m?.list && [...m.list].sort((a, b) => (used[b] ?? 0) - (used[a] ?? 0)).map(t => (used[t] ? `${t}\u0001×${used[t]}` : t))
}

/** One use as the pane lists it: `08:03:32  spine · spine_whoami`, `08:03:40  Bash`, `08:04:02  skill humanizer`. */
export function useLine(u: FocusUse): string {
  const d = new Date(u.at)
  const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
  const m = u.kind === 'tool' ? /^mcp__(.+?)__(.*)$/.exec(u.name) : null
  return `${time}  ${u.kind === 'skill' ? `skill ${u.name}` : m?.[1] ? `${mcpLabel(m[1])} · ${m[2]}` : u.name}`
}

/** The scopes that belong to the session's project; the rest follow the user everywhere. */
const HERE: ReadonlySet<Scope> = new Set<Scope>(['local', 'project', 'plugin·project', 'plugin·local'])
/** The order the pane lists scopes in: the project's own first. */
const SCOPE_RANK: Scope[] = ['local', 'project', 'plugin·local', 'plugin·project', 'user', 'plugin', 'claude.ai', 'policy', 'mcp', 'built-in', 'other', 'global']
const rankOf = (scope: Scope | undefined) => (scope ? SCOPE_RANK.indexOf(scope) : SCOPE_RANK.length)
/** What a row says of its scope: nothing for what an earlier version called global. */
const scopeTag = (scope: Scope | undefined) => (scope && scope !== 'global' && scope !== 'other' ? scope : '')

/** Whether `scope` passes `filter`; one an earlier version wrote as global counts as global. */
export function inFilter(scope: Scope | undefined, filter: ScopeFilter): boolean {
  return filter === 'all' || (filter === 'here') === HERE.has(scope ?? 'global')
}

/**
 * One line per server: the name, then the tool counts in one right-aligned column, then its
 * scope. The project's own come first and those waiting on a sign-in last. At most `max` lines
 * of `columns`; the last says how many more there are.
 */
export function mcpLines(servers: readonly FocusMcp[], max: number, columns = 80): McpLine[] {
  const rank = (m: FocusMcp) => (m.off ? SCOPE_RANK.length + 2 : m.needsAuth ? SCOPE_RANK.length + 1 : rankOf(m.scope))
  const sorted = [...servers].sort((a, b) => rank(a) - rank(b))
  const shown = sorted.length <= max ? sorted : sorted.slice(0, Math.max(0, max - 1))
  const tag = (m: FocusMcp) => [scopeTag(m.scope), m.off ? 'off here' : m.needsAuth ? 'sign in' : ''].filter(Boolean).join(' · ')
  const count = (m: FocusMcp) => (m.needsAuth || m.off ? '–' : String(m.tools))
  const countWidth = Math.max(0, ...shown.map(m => count(m).length))
  // The calls made to it this session, in a column of their own; none when nothing was called.
  const used = (m: FocusMcp) => (m.uses ? `×${m.uses}` : '')
  const usedWidth = Math.max(0, ...shown.map(m => used(m).length))
  const after = (m: FocusMcp) => `${usedWidth ? `  ${used(m).padStart(usedWidth)}` : ''}${tag(m) ? `  ${tag(m)}` : ''}`.trimEnd()
  const afterWidth = Math.max(0, ...shown.map(m => after(m).length))
  // The name column is as wide as the longest name, or what the pane leaves it.
  const nameWidth = Math.min(Math.max(1, ...shown.map(m => mcpLabel(m.name).length)), Math.max(4, columns - 2 - countWidth - afterWidth))
  const lines = shown.map(m => {
    const label = mcpLabel(m.name)
    const name = label.length > nameWidth ? `${label.slice(0, nameWidth - 1)}…` : label.padEnd(nameWidth)
    return { text: `${name}  ${count(m).padStart(countWidth)}${after(m)}`, isProject: HERE.has(m.scope ?? 'global'), isOff: !!m.needsAuth || !!m.off, name: m.name }
  })
  return shown.length === sorted.length ? lines : [...lines, { text: `+${sorted.length - shown.length} more`, isProject: false, isOff: false, more: true as const }]
}

/** What the pane calls the place a skill comes from, when that is not a plugin. */
const SKILL_SOURCES: Record<string, Scope> = { userSettings: 'user', projectSettings: 'project', policySettings: 'policy', syncedSkills: 'claude.ai', 'built-in': 'built-in', bundled: 'built-in', mcp: 'mcp' }

/**
 * The session's skills counted by where they come from: each plugin by its name, then
 * `user`, `project`, `built-in`, `claude.ai`, `mcp`. A plugin's scope is its install
 * scope, as serverScopes() names it. `total` is the session's own count, which is larger
 * than the groups' sum when the listing left some out.
 */
export function skillGroups(skills: readonly { source: string; pluginName?: string; name?: string }[], total: number, scopes: ReadonlyMap<string, ScopeInfo> = new Map()): FocusSkills {
  const counts = new Map<string, FocusSkillGroup>()
  for (const s of skills) {
    const name = s.pluginName ?? SKILL_SOURCES[s.source] ?? s.source
    const scope: Scope = s.pluginName ? (scopes.get(`plugin_${toolName(s.pluginName)}_`)?.scope ?? 'plugin') : (SKILL_SOURCES[s.source] ?? 'other')
    const seen = counts.get(name)
    // A plugin's skill is listed as `<plugin>:<skill>`; under the plugin's own row the prefix says nothing.
    const own = s.name === undefined ? undefined : s.pluginName && s.name.startsWith(`${s.pluginName}:`) ? s.name.slice(s.pluginName.length + 1) : s.name
    const list = own === undefined ? seen?.list : [...(seen?.list ?? []), own]
    counts.set(name, { name, count: (seen?.count ?? 0) + 1, scope, ...(list ? { list } : {}) })
  }
  return { total: Math.max(total, skills.length), groups: [...counts.values()] }
}

/** One line per group of skills, as mcpLines() draws servers: the project's own first, then the largest. */
export function skillLines(skills: FocusSkills | null, max: number, columns = 80): McpLine[] {
  const groups = [...(skills?.groups ?? [])].sort((a, b) => Number(HERE.has(b.scope ?? 'global')) - Number(HERE.has(a.scope ?? 'global')) || b.count - a.count)
  const shown = groups.length <= max ? groups : groups.slice(0, Math.max(0, max - 1))
  // A group named for its scope (`user`, `project`, `claude.ai`) says it already.
  const tag = (g: FocusSkillGroup) => (scopeTag(g.scope) === g.name ? '' : scopeTag(g.scope))
  const countWidth = Math.max(0, ...shown.map(g => String(g.count).length))
  const tagWidth = Math.max(0, ...shown.map(g => (tag(g) ? tag(g).length + 2 : 0)))
  const nameWidth = Math.min(Math.max(1, ...shown.map(g => g.name.length)), Math.max(4, columns - 2 - countWidth - tagWidth))
  const lines = shown.map(g => {
    const name = g.name.length > nameWidth ? `${g.name.slice(0, nameWidth - 1)}…` : g.name.padEnd(nameWidth)
    return { text: `${name}  ${String(g.count).padStart(countWidth)}${tag(g) ? `  ${tag(g)}` : ''}`, isProject: HERE.has(g.scope ?? 'global'), isOff: false, name: g.name }
  })
  return shown.length === groups.length ? lines : [...lines, { text: `+${groups.length - shown.length} more`, isProject: false, isOff: false, more: true as const }]
}

/** A server's name as its tools spell it: what is not a letter, digit, _ or - becomes _. */
const toolName = (server: string) => server.replace(/[^a-zA-Z0-9_-]/g, '_')

const keys = (v: unknown) => (v && typeof v === 'object' ? Object.keys(v as object) : [])
const at = (v: unknown, k: string): unknown => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined)
/** A server config that carries values a committed file should not: `env` or `headers` with anything in them. */
const hasSecrets = (config: unknown) => keys(at(config, 'env')).length > 0 || keys(at(config, 'headers')).length > 0

/** Where one server is set up, and its key in that file when the pane can move it. */
export type ScopeInfo = { scope: Scope; key?: string; secrets?: true }

/**
 * Each server's scope, by the name its tools carry. `user` is the top level of
 * `~/.claude.json`, `project` the project's `.mcp.json`, `local` the project's entry in
 * `~/.claude.json`; a name in more than one goes to the nearest, as Claude Code does
 * (local, then project, then user). A plugin installed for the project alone is kept as a
 * `plugin_<plugin>_` prefix, matched in scoped().
 */
export function serverScopes(dirs: readonly string[], mcpJson: readonly unknown[], claudeJson: unknown, installed: unknown): Map<string, ScopeInfo> {
  const out = new Map<string, ScopeInfo>()
  const add = (servers: unknown, scope: Scope) => {
    for (const key of keys(servers)) out.set(toolName(key), { scope, key, ...(hasSecrets(at(servers, key)) ? { secrets: true as const } : {}) })
  }
  add(at(claudeJson, 'mcpServers'), 'user')
  for (const file of mcpJson) add(at(file, 'mcpServers'), 'project')
  for (const dir of dirs) add(at(at(at(claudeJson, 'projects'), dir), 'mcpServers'), 'local')
  const plugins = at(installed, 'plugins')
  for (const id of keys(plugins)) {
    const entries = at(plugins, id)
    const here = Array.isArray(entries) ? entries.find(e => at(e, 'scope') !== 'user' && dirs.includes(String(at(e, 'projectPath') ?? ''))) : undefined
    if (here) out.set(`plugin_${toolName(id.split('@')[0] ?? id)}_`, { scope: at(here, 'scope') === 'local' ? 'plugin·local' : 'plugin·project' })
  }
  return out
}

/** `servers` with each one's scope from serverScopes(), and the key to move it by when it can be moved. */
export function scoped(servers: readonly FocusMcp[], scopes: ReadonlyMap<string, ScopeInfo>): FocusMcp[] {
  const prefixes = [...scopes].filter(([p]) => p.startsWith('plugin_') && p.endsWith('_'))
  return servers.map(m => {
    const own = scopes.get(m.name)
    if (own) return { ...m, scope: own.scope, ...(own.key ? { key: own.key } : {}), ...(own.secrets ? { secrets: true as const } : {}) }
    const plugin = prefixes.find(([p]) => m.name.startsWith(p))?.[1].scope
    return { ...m, scope: plugin ?? (m.name.startsWith('plugin_') ? 'plugin' : m.name.startsWith('claude_ai_') ? 'claude.ai' : 'other') }
  })
}

/** The session's root and working directory, the root first. */
async function sessionDirs($: $): Promise<string[]> {
  return [...new Set([await $.session.root().catch(() => ''), await $.session.cwd().catch(() => '')].filter(Boolean))]
}

/**
 * The key of a session's project in `.claude.json`. Claude Code keys a project by its git
 * root, not by the folder the session started in, so a session in `repo/sub` is under
 * `repo`. `toplevel` is that root when git gives one; without an entry there, the folder's
 * own entry, then the nearest folder above that has one. Null when none has.
 */
export function projectKey(claudeJson: unknown, dir: string, toplevel: string | null): string | null {
  const projects = at(claudeJson, 'projects')
  const has = (k: string) => !!at(projects, k) && typeof at(projects, k) === 'object'
  if (toplevel && has(toplevel)) return toplevel
  for (let d = dir; d && d !== '/'; d = d.slice(0, d.lastIndexOf('/'))) if (has(d)) return d
  return null
}

const gitRoot = async ($: $, dir: string) => sh($, ['git', '-C', dir, 'rev-parse', '--show-toplevel'])

/** `dirs` with the project's key in `.claude.json` added when it is neither of them. */
async function withKey($: $, dirs: readonly string[], claudeJson: unknown): Promise<string[]> {
  const key = dirs[0] ? projectKey(claudeJson, dirs[0], await gitRoot($, dirs[0])) : null
  return key && !dirs.includes(key) ? [...dirs, key] : [...dirs]
}

/** Reads the three config files and answers each server's scope; an unreadable file counts for nothing. */
async function readScopes($: $, h: string, dirs: readonly string[], configDir: string | null): Promise<{ scopes: Map<string, ScopeInfo>; off: string[]; plugins: string[] }> {
  const mcpJson = await Promise.all(dirs.map(d => readJson<unknown>($, `${d}/.mcp.json`)))
  const claudeJson = await readJson<unknown>($, claudeJsonPath(h, configDir))
  const installed = await readJson<unknown>($, `${configDir || `${h}/.claude`}/plugins/installed_plugins.json`)
  // The project's entry may sit under a folder above the session's: its local servers and its off list are there.
  const keyed = await withKey($, dirs, claudeJson)
  const scopes = serverScopes(keyed, mcpJson, claudeJson, installed)
  const user = await readJson<unknown>($, `${configDir || `${h}/.claude`}/settings.json`)
  const project = await Promise.all(dirs.map(d => readJson<unknown>($, `${d}/.claude/settings.json`)))
  const local = await Promise.all(dirs.map(d => readJson<unknown>($, localSettings(d))))
  return { scopes, off: disabledHere(keyed, claudeJson), plugins: keys(at(installed, 'plugins')).map(id => id.split('@')[0] ?? id), pluginsHere: pluginStates(user, project, local) }
}

/** A project's own settings, which are not committed: where the pane turns a plugin off for that project. */
const localSettings = (dir: string) => `${dir}/.claude/settings.local.json`

/** `enabledPlugins[id]` in the first of `files` that says, or undefined. */
function pluginSetting(files: readonly unknown[], id: string): boolean | undefined {
  for (const file of files) {
    const v = at(at(file, 'enabledPlugins'), id)
    if (typeof v === 'boolean') return v
  }
  return undefined
}

/**
 * Every plugin the settings name under `enabledPlugins`, by name, and which are off: `here`
 * when the project's settings say so (local before project, as Claude Code reads them),
 * `user` when only the user settings do. Each list is the session's directories, root first.
 */
export function pluginStates(user: unknown, project: readonly unknown[], local: readonly unknown[]): FocusPlugin[] {
  const ids = new Set([user, ...project, ...local].flatMap(f => keys(at(f, 'enabledPlugins'))))
  return [...ids].sort().map(id => {
    const here = pluginSetting([...local, ...project], id)
    const on = here ?? pluginSetting([user], id) ?? true
    return on ? { id } : { id, off: here === false ? ('here' as const) : ('user' as const) }
  })
}

/**
 * A project's local settings with plugin `id` off (or on) there. The key is left out when
 * the settings under it (`fallbackOn`: the project's committed ones, then the user's)
 * already say the same, so turning a plugin back on leaves no trace. Nothing else changes.
 */
export function withPluginOff(local: unknown, id: string, fallbackOn: boolean, isOff: boolean): Record<string, unknown> {
  const base = local && typeof local === 'object' && !Array.isArray(local) ? (local as Record<string, unknown>) : {}
  const { [id]: _was, ...rest } = (at(base, 'enabledPlugins') ?? {}) as Record<string, unknown>
  const enabledPlugins = fallbackOn === isOff ? { ...rest, [id]: !isOff } : rest
  const { enabledPlugins: _old, ...others } = base
  return Object.keys(enabledPlugins).length ? { ...others, enabledPlugins } : others
}

/**
 * Turns a whole plugin off or on for the session's project: its hooks, skills, commands and
 * servers, not only a server's tools. Written to the project's `.claude/settings.local.json`
 * the way toggleConnector() writes `.claude.json`: read just before, one key changed, one rename.
 */
async function togglePlugin($: $, id: string, dirs: readonly string[], isOff: boolean, configDir: string | null | undefined): Promise<string> {
  try {
    const h = await home($)
    const root = dirs[0]
    if (!h || !root) return "can't tell which project this session is in"
    const path = localSettings(root)
    const under = [await readJson<unknown>($, `${root}/.claude/settings.json`), await readJson<unknown>($, `${configDir || `${h}/.claude`}/settings.json`)]
    const fallbackOn = pluginSetting(under, id) ?? true
    const text = async () => ((await $.fs.exists(path).catch(() => false)) ? await $.fs.read(path) : null)
    for (let i = 0; i < 3; i++) {
      const was = await text()
      let parsed: unknown = {}
      try {
        if (was !== null && was.trim()) parsed = JSON.parse(was)
      } catch {
        return 'failed: .claude/settings.local.json is not valid JSON'
      }
      const next = withPluginOff(parsed, id, fallbackOn, isOff)
      if ((await text()) !== was) continue
      if (was === null) await $.process.run(['mkdir', '-p', `${root}/.claude`], { timeoutMs: 5000 })
      await $.fs.write(`${path}.spine-tmp`, `${JSON.stringify(next, null, 2)}\n`)
      const r = await $.process.run(['mv', '-f', `${path}.spine-tmp`, path], { timeoutMs: 5000 })
      if (r.exitCode !== 0) return `failed: ${(r.stderr || r.stdout).trim().split('\n')[0] || `exit ${r.exitCode}`}`
      await writeJson($, scopesStamp(h), { at: await $.clock.now() })
      scopesFor = null
      mcpAt = undefined
      return isOff ? 'off here; new sessions in this project skip it (or /reload-plugins now)' : 'on here; new sessions in this project load it (or /reload-plugins now)'
    }
    return 'failed: .claude/settings.local.json kept changing; try again'
  } catch (err) {
    return `failed: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** A claude.ai connector's name as /mcp lists it, from the name its tools carry: `claude_ai_Seer_Helm` → `claude.ai Seer Helm`. */
export function connectorName(server: string): string | undefined {
  return server.startsWith('claude_ai_') ? `claude.ai ${server.slice('claude_ai_'.length).replace(/_/g, ' ')}` : undefined
}

/** The servers /mcp turned off for the projects at `dirs`: `disabledMcpServers` in their entries of ~/.claude.json. */
export function disabledHere(dirs: readonly string[], claudeJson: unknown): string[] {
  const out = new Set<string>()
  for (const dir of dirs) {
    const list = at(at(at(claudeJson, 'projects'), dir), 'disabledMcpServers')
    if (Array.isArray(list)) for (const name of list) if (typeof name === 'string') out.add(name)
  }
  return [...out]
}

/**
 * A server's name as /mcp lists it, which is what `disabledMcpServers` holds: a claude.ai
 * connector as `claude.ai Seer Helm`, a plugin's as `plugin:<plugin>:<server>`, one from a
 * config file by its key there. `plugins` are the installed plugins' names: they say where
 * `plugin_<plugin>_<server>` splits; without them it splits at the first `_`. Undefined for
 * a server that is none of these, which the pane can't turn off.
 */
export function offName(m: Pick<FocusMcp, 'name' | 'key'>, plugins: readonly string[] = []): string | undefined {
  const hosted = connectorName(m.name)
  if (hosted) return hosted
  if (m.key) return m.key
  const rest = /^plugin_(.+)$/.exec(m.name)?.[1]
  if (!rest) return undefined
  const known = plugins.filter(p => rest.startsWith(`${toolName(p)}_`)).sort((a, b) => b.length - a.length)[0]
  const cut = known ? toolName(known).length : rest.indexOf('_')
  return cut > 0 && cut < rest.length - 1 ? `plugin:${known ?? rest.slice(0, cut)}:${rest.slice(cut + 1)}` : undefined
}

/**
 * `servers` with each one's /mcp name, and a row for each server turned off for the
 * project: off, it gives no tools, so the session's tool list can't show it. A name in the
 * list that is no connector, installed plugin's server or config key gets no row.
 */
export function withConnectors(servers: readonly FocusMcp[], off: readonly string[], scopes: ReadonlyMap<string, ScopeInfo> = new Map(), plugins: readonly string[] = []): FocusMcp[] {
  // One turned off while this session runs stays connected here until it restarts: off all the same.
  const named = servers.map(m => {
    const display = offName(m, plugins)
    return display ? { ...m, display, ...(off.includes(display) ? { off: true as const } : {}) } : m
  })
  const connected = new Set(named.flatMap(m => [m.name, ...(m.display ? [m.display] : [])]))
  const offRows = off
    .filter(d => !connected.has(d) && !connected.has(toolName(d)))
    .flatMap((d): FocusMcp[] => {
      const row = { name: toolName(d), tools: 0, display: d, off: true as const }
      if (d.startsWith('claude.ai ')) return [{ ...row, scope: 'claude.ai' }]
      if (d.startsWith('plugin:')) return plugins.some(p => d.startsWith(`plugin:${p}:`)) ? scoped([row], scopes) : []
      // A server from a config file: listed only while that file still names it.
      return scopes.get(row.name)?.key === d ? scoped([row], scopes) : []
    })
  return [...named, ...offRows]
}

/**
 * ~/.claude.json with `display` turned off (or back on) for the project at `dir`, as /mcp
 * does it: the name in or out of that project's `disabledMcpServers`. Nothing else changes.
 * Null when the file has no entry for that project.
 */
export function withConnectorOff(claudeJson: unknown, dir: string, display: string, isOff: boolean): Record<string, unknown> | null {
  const project = at(at(claudeJson, 'projects'), dir)
  if (!project || typeof project !== 'object') return null
  const was = at(project, 'disabledMcpServers')
  const list = (Array.isArray(was) ? was : []).filter(n => n !== display)
  const next = { ...(project as Record<string, unknown>), disabledMcpServers: isOff ? [...list, display] : list }
  const root = claudeJson as Record<string, unknown>
  return { ...root, projects: { ...(root.projects as Record<string, unknown>), [dir]: next } }
}

/**
 * Turns a server off or on for the session's project, and says how it went. It stays that
 * way until turned back: a global server is skipped in this project and loaded everywhere else.
 * The CLI has no command for it, so the file is written here: read just before, only
 * `disabledMcpServers` changed, and put in place with one rename. The text is read twice
 * around the change and the write skipped when Claude Code wrote it between: tried again.
 * `configDir` is that session's CLAUDE_CONFIG_DIR, which is where its `.claude.json` is.
 */
async function toggleConnector($: $, display: string, dirs: readonly string[], isOff: boolean, configDir: string | null | undefined): Promise<string> {
  try {
    const h = await home($)
    const root = dirs[0]
    if (!h || !root) return "can't tell which project this session is in"
    const path = claudeJsonPath(h, configDir)
    const shown = configDir ? path : '~/.claude.json'
    for (let i = 0; i < 3; i++) {
      const text = await $.fs.read(path)
      const parsed: unknown = JSON.parse(text)
      const key = projectKey(parsed, root, await gitRoot($, root))
      const next = key ? withConnectorOff(parsed, key, display, isOff) : null
      if (!next) return `no entry for ${root} in ${shown}`
      if ((await $.fs.read(path)) !== text) continue
      await $.fs.write(`${path}.spine-tmp`, JSON.stringify(next, null, 2))
      const r = await $.process.run(['mv', '-f', `${path}.spine-tmp`, path], { timeoutMs: 5000 })
      if (r.exitCode !== 0) return `failed: ${(r.stderr || r.stdout).trim().split('\n')[0] || `exit ${r.exitCode}`}`
      await writeJson($, scopesStamp(h), { at: await $.clock.now() })
      scopesFor = null
      mcpAt = undefined
      return isOff ? 'off here; new sessions in this project skip it (or /mcp now)' : 'on here; new sessions in this project load it (or /mcp now)'
    }
    return `failed: ${shown} kept changing; try again`
  } catch (err) {
    return `failed: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** The scopes a server or a skill can be moved between from the pane. */
const MOVABLE: Record<'mcp' | 'skills', Scope[]> = { mcp: ['local', 'project', 'user'], skills: ['project', 'user'] }

/** Where a row in `scope` can be moved to; none when the pane cannot move it. */
export function moveTargets(kind: 'mcp' | 'skills', scope: Scope | undefined): Scope[] {
  return scope && MOVABLE[kind].includes(scope) ? MOVABLE[kind].filter(s => s !== scope) : []
}

/** One move the pane can make: a server by its config key, or a skill by its folder; `remove` takes it out of every scope. */
export type Move = { kind: 'mcp' | 'skills'; name: string; from: Scope; to: Scope | 'remove' }

/**
 * The commands that make `move`, or why it cannot be made. A server is added to its new
 * scope with the CLI, then removed from the old one: the CLI, not this module, writes
 * ~/.claude.json, which the running Claude Code writes too. `config` is the server's entry
 * as its file holds it; `fromDir` the project the old entry belongs to; `root` the project
 * a move to `project` or `local` lands in. A skill's folder is moved whole.
 */
export function moveCommands(move: Move, config: unknown, root: string, fromDir: string, home: string): { argv: string[]; cwd: string }[] | string {
  const removing = move.to === 'remove'
  const allowed = removing ? MOVABLE[move.kind].includes(move.from) : moveTargets(move.kind, move.from).includes(move.to as Scope)
  if (!allowed) return removing ? `can't remove from ${move.from}` : `can't move ${move.from} to ${move.to}`
  if (move.kind === 'mcp') {
    if (!config || typeof config !== 'object') return `${move.name} not found in the ${move.from} config`
    if (removing) return [{ argv: ['claude', 'mcp', 'remove', '-s', move.from, move.name], cwd: fromDir }]
    return [
      { argv: ['claude', 'mcp', 'add-json', '-s', move.to, move.name, JSON.stringify(config)], cwd: root },
      { argv: ['claude', 'mcp', 'remove', '-s', move.from, move.name], cwd: fromDir },
    ]
  }
  if (!/^[\w.-]+$/.test(move.name) || move.name.startsWith('.')) return `can't move a skill named ${move.name}`
  const dir = (scope: Scope | 'remove') => `${scope === 'user' ? home : root}/.claude/skills`
  // To the Trash, not deleted: Finder's Put Back undoes it.
  if (removing) return [{ argv: ['/usr/bin/trash', `${dir(move.from)}/${move.name}`], cwd: root }]
  return [
    { argv: ['mkdir', '-p', dir(move.to)], cwd: root },
    // -n: never over a skill of the same name already there.
    { argv: ['mv', '-n', `${dir(move.from)}/${move.name}`, `${dir(move.to)}/${move.name}`], cwd: root },
  ]
}

/** A server's entry in the file its scope names, and the project directory that entry belongs to. */
async function serverConfig($: $, h: string, key: string, from: Scope, dirs: readonly string[]): Promise<{ config: unknown; dir: string }> {
  const root = dirs[0] ?? ''
  if (from === 'project') {
    for (const d of dirs) {
      const config = at(at(await readJson<unknown>($, `${d}/.mcp.json`), 'mcpServers'), key)
      if (config) return { config, dir: d }
    }
    return { config: undefined, dir: root }
  }
  const claudeJson = await readJson<unknown>($, `${h}/.claude.json`)
  if (from === 'user') return { config: at(at(claudeJson, 'mcpServers'), key), dir: root }
  for (const d of await withKey($, dirs, claudeJson)) {
    const config = at(at(at(at(claudeJson, 'projects'), d), 'mcpServers'), key)
    if (config) return { config, dir: d }
  }
  return { config: undefined, dir: root }
}

/** Says when a move last changed the config files, so every session reads its scopes again. */
const scopesStamp = (h: string) => `${h}/.config/spine/scopes.json`
/** Every server the pane removed, with its config, so it can be added back with `claude mcp add-json`. */
const removedFile = (h: string) => `${h}/.config/spine/removed-mcp.json`
type Removed = { at: number; name: string; scope: Scope; dir: string; config: unknown }

/** Makes one move and says what came of it, in a few words for the pane. Never throws. */
async function makeMove($: $, move: Move, dirs: readonly string[]): Promise<string> {
  try {
    const h = await home($)
    const root = dirs[0]
    if (!h || !root) return "can't tell which project this session is in"
    const { config, dir } = move.kind === 'mcp' ? await serverConfig($, h, move.name, move.from, dirs) : { config: undefined, dir: root }
    const steps = moveCommands(move, config, root, dir, h)
    if (typeof steps === 'string') return steps
    if (move.kind === 'skills') {
      const skills = (scope: Scope) => `${scope === 'user' ? h : root}/.claude/skills/${move.name}`
      if (!(await $.fs.exists(skills(move.from)).catch(() => false))) return `no folder ${skills(move.from)}`
      if (move.to !== 'remove' && (await $.fs.exists(skills(move.to)).catch(() => true))) return `${skills(move.to)} is already there`
    }
    if (move.kind === 'mcp' && move.to === 'remove') {
      // Kept before it goes: the config is all there is to add it back from.
      const kept = (await readJson<Removed[]>($, removedFile(h))) ?? []
      const entry: Removed = { at: await $.clock.now(), name: move.name, scope: move.from, dir, config }
      await $.fs.write(removedFile(h), JSON.stringify([...(Array.isArray(kept) ? kept : []), entry], null, 2))
    }
    for (const step of steps) {
      const r = await $.process.run(step.argv, { cwd: step.cwd, timeoutMs: 15000 })
      if (r.exitCode !== 0) return `failed: ${(r.stderr || r.stdout).trim().split('\n')[0] || `exit ${r.exitCode}`}`
    }
    await writeJson($, scopesStamp(h), { at: await $.clock.now() })
    scopesFor = null
    mcpAt = undefined
    if (move.to === 'remove') return move.kind === 'mcp' ? 'removed; its config is kept in ~/.config/spine/removed-mcp.json' : 'removed; its folder is in the Trash'
    return `moved to ${move.to}; new sessions pick it up${move.kind === 'mcp' && move.to === 'project' ? ' (after approving it)' : ''}`
  } catch (err) {
    return `failed: ${err instanceof Error ? err.message : String(err)}`
  }
}

type SkillsRead = { list: { source: string; pluginName?: string; name: string }[]; total: number }

/** The session's skills as the context lists them, estimated locally: no request is sent. Null when it lists none. */
async function readSkills($: $): Promise<SkillsRead | null> {
  try {
    const skills = (await $.session.usage({ breakdown: 'summary' })).context.breakdown?.skills
    return skills ? { list: skills.skillFrontmatter.map(s => ({ source: s.source, pluginName: s.pluginName, name: s.name })), total: skills.totalSkills } : null
  } catch {
    return null
  }
}

/** Counts one call of a tool, or one load of a skill, and has the next poll publish it. */
async function used($: $, kind: FocusUse['kind'], name: string) {
  try {
    const at = await $.clock.now()
    const bump = (counts: Record<string, number> | undefined, key: string) => ({ ...counts, [key]: (counts?.[key] ?? 0) + 1 })
    const server = kind === 'tool' ? /^mcp__(.+?)__/.exec(name)?.[1] : undefined
    await update($, uses, u => ({
      mcp: server ? bump(u.mcp, server) : u.mcp,
      skills: kind === 'skill' ? bump(u.skills, name) : u.skills,
      tools: kind === 'tool' ? bump(u.tools, name) : (u.tools ?? {}),
      recent: [{ at, kind, name }, ...(u.recent ?? [])].slice(0, RECENT_KEPT),
    }))
    // Published within one poll, not at the next MCP_MS.
    mcpAt = undefined
  } catch {
    // a use not counted
  }
}

/** The skills a session ran, as one wrapped line: `used: humanizer ×2, commit ×1`. */
export function usedLines(skills: FocusSkills | null, columns: number, max: number): string[] {
  const ran = skills?.used ?? []
  if (!ran.length || max < 1) return []
  // The count stays with its name across a line break.
  return wrapLines(`used: ${ran.map(s => `${s.name}\u0001×${s.count}`).join(', ')}`, columns, max).map(l => l.replace(/\u0001/g, ' '))
}

/** Writes this session's MCP servers and skills where every pane can read them, when they changed. */
async function publishMcp($: $, h: string, now: number) {
  if (!stale(mcpAt, now, MCP_MS)) return
  mcpAt = now
  try {
    const tools = (await $.tool.list()).filter(t => t.mcp).map(t => t.name)
    const byServer = mcpTools(tools)
    // A server waiting on a sign-in has no tools of its own to name.
    const found = mcpServers(tools).map(m => (m.needsAuth ? m : { ...m, list: byServer[m.name] ?? [] }))
    if (stale(skillsAt, now, SKILLS_MS)) {
      skillsAt = now
      skillsRead = await readSkills($)
    }
    const u = await read($, uses)
    const dirs = await sessionDirs($)
    // A move from any pane stamps this; the config files are read again after one.
    const movedAt = (await readJson<{ at?: number }>($, scopesStamp(h)))?.at ?? 0
    const configDir = await configDirOf($)
    const names = JSON.stringify([found, skillsRead, u, dirs, movedAt, configDir])
    if (names === mcpSent) return
    // The config files are read only when the servers or skills changed, or a move did: ~/.claude.json is large.
    const listed = JSON.stringify([found, skillsRead, dirs, movedAt])
    if (listed !== scopesFor) {
      const read = await readScopes($, h, dirs, configDir)
      scopes = read.scopes
      offHere = read.off
      pluginList = read.plugins
      pluginsHere = read.pluginsHere
      scopesFor = listed
    }
    const calls = (m: FocusMcp) => Object.fromEntries((m.list ?? []).flatMap(t => (u.tools?.[`mcp__${m.name}__${t}`] ? [[t, u.tools[`mcp__${m.name}__${t}`]]] : [])))
    const servers = withConnectors(scoped(found, scopes), offHere, scopes, pluginList).map(m => {
      const each = calls(m)
      return u.mcp[m.name] ? { ...m, uses: u.mcp[m.name], ...(Object.keys(each).length ? { used: each } : {}) } : m
    })
    const ran = Object.entries(u.skills).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
    const groups = skillsRead ? skillGroups(skillsRead.list, skillsRead.total, scopes) : null
    const skills = ran.length ? { total: groups?.total ?? 0, groups: groups?.groups ?? [], used: ran } : groups
    const id = await $.session.id()
    if (mcpSent === null) await sh($, ['mkdir', '-p', `${h}/.config/spine/mcp`])
    await $.fs.write(`${h}/.config/spine/mcp/${id}.json`, JSON.stringify({ at: now, servers, skills, recent: u.recent ?? [], dirs, configDir, plugins: pluginsHere } satisfies McpCache))
    mcpSent = names
  } catch {
    // tried again in MCP_MS
  }
}

/** A reason a hook gives when a session stopped mid-turn: a permission prompt, or a dialog that needs an answer. */
const BLOCKED = /^Claude needs your permission|needs your (attention|approval|input\b)/i

/**
 * The sessions waiting on the person, without the one shown: those stopped mid-turn on a
 * permission prompt or a question first, then those whose turn ended; the longest waiting
 * first in each. A session waiting on its own subagents is not waiting on the person.
 */
export function waitQueue(agents: readonly FocusAgent[], shown: string | null): FocusWait[] {
  const since = (a: FocusWait) => (a.since ? Date.parse(a.since) || 0 : Number.MAX_SAFE_INTEGER)
  return agents
    .filter(a => a.status === 'waiting' && a.id !== shown)
    .map(a => ({ id: a.id, name: a.session_name ?? a.id.slice(0, 8), project: a.project_name, since: a.waiting_since, reason: a.waiting_reason, blocked: BLOCKED.test(a.waiting_reason ?? '') }))
    .sort((a, b) => Number(b.blocked) - Number(a.blocked) || since(a) - since(b))
}

/** One queue row: `! 4m  fix-login · spine  Claude needs your permission to use Bash`, cut to `columns`. */
export function waitLine(w: FocusWait, columns: number): string {
  const line = `${w.blocked ? '!' : '·'} ${pad(w.since ? age(w.since) : '', 3)}  ${w.name} · ${w.project}${w.reason ? `  ${w.reason.replace(/\s+/g, ' ')}` : ''}`
  return line.length > columns ? `${line.slice(0, Math.max(1, columns - 1))}…` : line
}

function compose(f: FocusCache, snap: SnapshotCache | null, own: McpCache | null = null, wake = false): Focus {
  const id = f.targetId
  const agent = (id && (snap?.agents.find(a => a.id === id) ?? snap?.extra[id])) || null
  const artifacts = agent && snap ? snap.artifacts.filter(x => x.agent_id && snap.projects[x.agent_id] === agent.project_id).slice(0, 8) : []
  const note = f.note ?? (id && !agent && snap ? 'session not known to Spine' : null)
  return { agent, artifacts, note, queue: waitQueue(snap?.agents ?? [], id), mcp: agent ? (own?.servers ?? []) : [], skills: agent ? (own?.skills ?? null) : null, recent: agent ? (own?.recent ?? []) : [], dirs: agent ? (own?.dirs ?? []) : [], ...(agent && own?.configDir !== undefined ? { configDir: own.configDir } : {}), ...(agent && own?.plugins ? { plugins: own.plugins } : {}), wake: !!agent && wake, updatedAt: new Date().toISOString() }
}

async function show($: $, next: Focus) {
  await update($, focus, prev => {
    const same = JSON.stringify({ ...prev, updatedAt: null }) === JSON.stringify({ ...next, updatedAt: null })
    return same ? prev : next
  })
}

/** A stamp from the future (clock skew, a stale file) counts as stale too. */
function stale(at: number | undefined, now: number, ms: number): boolean {
  return typeof at !== 'number' || now - at > ms || at > now
}

/**
 * After a /rename: tell Spine now rather than at the next prompt, and patch the
 * name into the snapshot cache, so every pane picks it up at once.
 */
async function renamed($: $, name: string) {
  // The hooks sync the name at the next prompt anyway, so a failed PATCH is fine here.
  await patchAgent($, { session_name: name })
}

/**
 * PATCHes this session's agent now, and patches the snapshot cache and the pane
 * so every pane shows the change at once. False when Spine didn't take it.
 */
async function patchAgent($: $, change: Pick<FocusAgent, 'session_name'> | Pick<FocusAgent, 'objective'>): Promise<boolean> {
  const self = await $.session.id()
  const c = await loadConfig($)
  let ok = false
  if (c) {
    try {
      const r = await $.http.fetch(`${c.url}/agents/self`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${c.token}`, 'x-spine-session': self, 'content-type': 'application/json' },
        body: JSON.stringify(change),
      })
      ok = r.ok
    } catch {
      // reported by the caller
    }
  }
  if (!ok) return false
  const h = await home($)
  const path = h ? `${h}/.config/spine/snapshot.json` : null
  const snap = path ? await readJson<SnapshotCache>($, path) : null
  if (path && snap) {
    const patch = (a: FocusAgent) => (a.id === self ? { ...a, ...change } : a)
    await writeJson($, path, {
      ...snap,
      agents: snap.agents.map(patch),
      extra: Object.fromEntries(Object.entries(snap.extra).map(([k, a]) => [k, patch(a)])),
    })
  }
  await update($, focus, f => (f.agent?.id === self ? { ...f, agent: { ...f.agent, ...change } } : f))
  return true
}

/** /spine-objective <text>: what this tab is for, shown in bold under its name. No text clears it. */
async function setObjective($: $, args: string): Promise<string> {
  const text = args.trim().replace(/\s+/g, ' ')
  if (text.length > 200) return `Objective too long (${text.length} characters, 200 at most).`
  const ok = await patchAgent($, { objective: text || null })
  if (!ok) return "Couldn't reach Spine; the objective wasn't changed."
  return text ? `Objective set: ${text}` : 'Objective cleared.'
}

/** This session's id when nothing draws it in a terminal (Desktop, VS Code); null to follow iTerm2. */
async function ownSession($: $): Promise<string | null> {
  try {
    const surfaces = await $.session.surfaces()
    return surfaces.length && !surfaces.includes('terminal') ? await $.session.id() : null
  } catch {
    return null
  }
}

async function poll($: $) {
  if (probing) return
  probing = true
  try {
    const h = await home($)
    if (!h) return
    const now = await $.clock.now()
    await publishMcp($, h, now)
    const focusPath = `${h}/.config/spine/focus.json`
    const snapPath = `${h}/.config/spine/snapshot.json`
    const mcpOf = async (id: string | null) => (id ? await readJson<McpCache>($, `${h}/.config/spine/mcp/${id}.json`) : null)
    const wakeOf = async (id: string | null) => !!id && (await isWakeOn($, h, id))
    const pane = (await $.ui.panes()).find(p => p.id === PANE)
    // Off the terminal (Desktop, VS Code) the pane sits in its session's own window: it shows that
    // session, never probes iTerm2 or writes the shared focus.json, and counts no time in front.
    const own = await ownSession($)
    let f = own ? { probedAt: now, targetId: own, note: null, termId: null } : await readJson<FocusCache>($, focusPath)
    // An undrawn pane only counts time in front, so it probes at half a bucket.
    if (!own && (!f || stale(f.probedAt, now, pane?.isPlaced ? PROBE_MS : BUCKET_MS / 2))) {
      f = await probe($, h, f, now)
      await writeJson($, focusPath, f)
    }
    if (!f) return
    // Time in front counts whether or not the pane is drawn.
    if (!own) await measure($, f, now, meter)
    lastFlush ??= now
    if (now - lastFlush >= FLUSH_MS) {
      lastFlush = now
      void loadConfig($).then(c => flush($, c, meter)).catch(() => undefined)
    }
    if (!pane?.isPlaced) return
    void refreshJump($, now).catch(() => undefined)
    // Draw from what is cached first; fetch after, off the switch path.
    const snap = await readJson<SnapshotCache>($, snapPath)
    await show($, compose(f, snap, await mcpOf(f.targetId), await wakeOf(f.targetId)))
    const missing = !!f.targetId && !snap?.agents.some(a => a.id === f!.targetId) && !snap?.extra[f.targetId]
    if (!fetching && (!snap || stale(snap.at, now, missing ? MISS_MS : SNAP_MS))) {
      fetching = true
      const target = f.targetId
      void fetchSnapshot($, snapPath, target, now)
        .then(async () => {
          const fresh = await readJson<SnapshotCache>($, snapPath)
          const latest = own ? f! : ((await readJson<FocusCache>($, focusPath)) ?? f!)
          await show($, compose(latest, fresh, await mcpOf(latest.targetId), await wakeOf(latest.targetId)))
        })
        .catch(() => undefined)
        .finally(() => {
          fetching = false
        })
    }
  } finally {
    probing = false
  }
}

export const register: Register = on => {
  registerTerminal(on)
  registerTabColor(on)
  registerWake(on)
  registerSortTabs(on)
  registerJump(on)

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'spine-focus', description: 'Show the Spine session in the focused iTerm2 tab' })
    await $.command.register({ name: 'spine-objective', description: "Set what this tab is for, shown under its name in the Spine pane (no text clears it)", argumentHint: '<objective>' }).catch(() => undefined)
    await declareTerminal($).catch(() => undefined)
    await startWake($).catch(() => undefined)
    await $.command.register({ name: 'spine-sort-tabs', description: 'Reorder iTerm2 tabs by project and time in front, most used on the left' }).catch(() => undefined)
    await $.command.register({ name: 'spine-jump', description: 'List the Claude sessions in iTerm2 tabs and jump to one', argumentHint: '[number or name]' }).catch(() => undefined)
    void $.ui.open({ id: PANE, title: 'Spine focus' })
    $.clock.every(POLL_MS, () => void poll($))
    if (e.surface === 'terminal') {
      // The local color first, at once; then the project's color on Spine, which /color in any session sets.
      void applyProjectColor($)
      $.clock.every(COLOR_MS, () => void followProjectColor($))
    }
    return next(e)
  })

  // Counting never holds the call up or changes it.
  on('tool.call', ($, e, next) => {
    void used($, 'tool', e.tool)
    return next(e)
  })

  on('skill.prompt', ($, e, next) => {
    void used($, 'skill', e.skill)
    return next(e)
  })

  on('command.run', { command: 'spine-objective' }, async ($, e) => ({ text: await setObjective($, e.args) }))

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
    const { Box, Text, Button } = $.ui.resolve(e)
    const f = await read($, focus)
    const v = await read($, view)
    const a = f.agent
    const rows = Math.max(4, (e.viewport?.rows ?? 24) - 2)
    // The Sessions list: a heading that opens it, then one button per session; a press jumps to its tab.
    const j = await read($, jumpView)
    const jumpText = jumpLines(j.rows, Math.max(10, e.props.bodyColumns - 3))
    const sessions = [
      <Button key="jump" plain onPress={() => toggleJump($)}>
        <Text bold>{`${j.open ? '▾' : '▸'} Sessions${j.open && j.rows.length ? ` · ${j.rows.length}` : ''}`}</Text>
      </Button>,
      ...(j.open && j.at === null ? [<Text dimColor>{'  listing…'}</Text>] : []),
      ...(j.open
        ? j.rows.map((r, i) => (
            <Button key={`jump:${r.termId}`} plain dimColor={r.agentId !== a?.id} onPress={() => void jumpTo($, r)}>
              {`${r.agentId === a?.id ? '›' : ' '} ${jumpText[i]}`}
            </Button>
          ))
        : []),
      ...(j.open && j.note ? [<Text color="warning">{`  ${j.note}`}</Text>] : []),
    ]
    // The queue: every other session waiting on the person, always drawn when there is one. A press jumps to its tab.
    const pressWait = (w: FocusWait) => async () => {
      await update($, view, x => ({ ...x, confirm: null, moved: { row: 'wait', text: `finding ${w.name}…` } }))
      const text = await jumpToAgent($, w.id, w.name)
      await update($, view, x => ({ ...x, moved: text.startsWith('Jumped') ? null : { row: 'wait', text } }))
    }
    const blocked = f.queue.filter(w => w.blocked).length
    const queue = f.queue.length
      ? [
          <Text> </Text>,
          <Text bold color={blocked ? 'warning' : undefined}>{`Waiting on you · ${f.queue.length}${blocked && blocked < f.queue.length ? ` (${blocked} blocked)` : ''}`}</Text>,
          ...f.queue.slice(0, QUEUE_SHOWN).map(w => (
            <Button key={`wait:${w.id}`} plain dimColor={!w.blocked} onPress={pressWait(w)}>
              {waitLine(w, Math.max(10, e.props.bodyColumns - 1))}
            </Button>
          )),
          ...(f.queue.length > QUEUE_SHOWN ? [<Text dimColor>{`  +${f.queue.length - QUEUE_SHOWN} more`}</Text>] : []),
          ...(v.moved?.row === 'wait' ? [<Text color={v.moved.text.endsWith('…') ? 'subtle' : 'warning'}>{`  ${v.moved.text}`}</Text>] : []),
        ]
      : []

    if (!a) {
      return (
        <Box flexDirection="column">
          <Text dimColor>{f.note ?? 'Focus an iTerm2 tab running Claude Code.'}</Text>
          <Text> </Text>
          {sessions}
          {queue}
        </Box>
      )
    }

    const where = [a.terminal_app, a.terminal_tab].filter(Boolean).join(' · ')
    const status = a.status === 'waiting' && a.waiting_since ? `waiting ${age(a.waiting_since)}` : a.status
    const color = STATUS_COLOR[a.status] ?? 'subtle'
    const big = bannerLines(bannerName(a), Math.max(10, e.props.bodyColumns - 1)) ?? []
    const path = shortPath(a.cwd, homeDir, Math.max(10, e.props.bodyColumns - 1))
    // Where that session's Claude Code keeps its config: the variable's value, or the default when it is not set.
    const configLine = f.configDir === undefined ? null : f.configDir ? `CLAUDE_CONFIG_DIR ${shortPath(f.configDir, homeDir, Math.max(10, e.props.bodyColumns - 19))}` : 'CLAUDE_CONFIG_DIR unset · ~/.claude'
    const objective = a.objective ? wrapLines(a.objective, Math.max(10, e.props.bodyColumns - 1), 2) : []
    const progress = a.last_progress ? wrapLines(a.last_progress, Math.max(10, e.props.bodyColumns - 3), 3) : []
    // What the rest of the pane takes, with three rows kept for artifacts.
    const recent = f.recent.slice(0, RECENT_SHOWN)
    const taken = 12 + (f.queue.length ? Math.min(f.queue.length, QUEUE_SHOWN + 1) + 2 : 0) + (f.configDir === undefined ? 0 : 1) + (f.plugins?.length ? 2 : 0) + objective.length + (big.length ? big.length + 1 : 0) + Math.max(0, progress.length - 1) + (recent.length ? recent.length + 2 : 0)
    // The two lists share what is left: the servers first, the skills at least three lines.
    const width = Math.max(10, e.props.bodyColumns - 1)
    const left = rows - taken - 2 - Math.min(3, f.artifacts.length)
    // One filter covers both lists; the counts in the headings stay the whole session's.
    const mcp = f.mcp.filter(m => inFilter(m.scope, v.filter))
    const shownSkills = f.skills ? { ...f.skills, groups: f.skills.groups.filter(g => inFilter(g.scope, v.filter)) } : null
    const groups = shownSkills?.groups.length ?? 0
    // Two columns of each row go to its ▸. A list opened in full, or a row's names, runs past the
    // rows counted here: the pane scrolls.
    const servers = mcpLines(mcp, v.allMcp ? mcp.length : Math.max(3, left - (groups ? Math.min(groups, 3) + 2 : 0)), width - 2)
    const ran = usedLines(f.skills, width, 2)
    const skills = skillLines(shownSkills, v.allSkills ? groups : Math.max(3, left - (servers.length ? servers.length + 2 : 0) - 2 - ran.length), width - 2)
    const openRows = Math.max(6, Math.floor(rows / 2))
    const isOpen = (kind: 'mcp' | 'skills' | 'plugin', name: string) => v.open?.kind === kind && v.open.name === name
    const toggle = (kind: 'mcp' | 'skills' | 'plugin', name: string) => () =>
      update($, view, x => ({ ...x, open: x.open?.kind === kind && x.open.name === name ? null : { kind, name }, confirm: null, moved: null }))
    const nextFilter = () => update($, view, x => ({ ...x, filter: FILTERS[(FILTERS.indexOf(x.filter) + 1) % FILTERS.length] ?? 'all', confirm: null }))
    // A move takes two presses: the first arms it and says what it will do, the second makes it.
    const moveButton = (row: string, move: Move, label: string, warn: boolean) => {
      const key = `move:${move.kind}:${move.name}:${move.to}`
      const armed = v.confirm === key
      const press = async () => {
        if (!armed) return update($, view, x => ({ ...x, confirm: key, moved: null }))
        await update($, view, x => ({ ...x, confirm: null, moved: { row, text: `${move.to === 'remove' ? 'removing' : 'moving'} ${move.name}…` } }))
        const text = await makeMove($, move, f.dirs)
        await update($, view, x => ({ ...x, moved: { row, text } }))
      }
      // A user server is every project's: removing it is not how to drop it from this one.
      const everywhere = move.kind === 'mcp' && move.from === 'user' ? ' (every project; off here drops it from this one only)' : ''
      const ask = move.to === 'remove' ? `  press again: remove ${move.name} from ${move.from}${everywhere}` : `  press again: move ${move.name} ${move.from} → ${move.to}`
      return [
        <Button key={key} plain dimColor={!armed} onPress={press}>
          {armed ? ask : label}
        </Button>,
        ...(armed && warn ? [<Text color="warning">{'  its env or headers would go into .mcp.json, which is usually committed'}</Text>] : []),
      ]
    }
    const movedLine = (row: string) => (v.moved?.row === row ? [<Text color={/^((re)?moved|o(n|ff) here|wake o(n|ff))/.test(v.moved.text) ? 'success' : v.moved.text.endsWith('…') ? 'subtle' : 'warning'}>{`  ${v.moved.text}`}</Text>] : [])
    const opened = (kind: 'mcp' | 'skills', name: string, names: readonly string[] | undefined) => {
      const row = `${kind}:${name}`
      if (kind === 'mcp') {
        const m = f.mcp.find(x => x.name === name)
        // Off, a server has nothing to move: turn it on first.
        const to = m?.key && !m.off ? moveTargets('mcp', m.scope) : []
        // Off or on for this project alone, as /mcp toggles it: a global server stays on everywhere else. One press; another undoes it.
        const press = async () => {
          if (!m?.display) return
          await update($, view, x => ({ ...x, confirm: null, moved: { row, text: `turning ${m.display} ${m.off ? 'on' : 'off'}…` } }))
          const text = await toggleConnector($, m.display, f.dirs, !m.off, f.configDir)
          await update($, view, x => ({ ...x, moved: { row, text } }))
        }
        // The buttons first, under the row: a long list of tools would push them out of sight.
        return [
          ...(m?.display
            ? [
                <Button key={`toggle:${name}`} plain dimColor onPress={press}>
                  {m.off ? '  on here' : '  off here'}
                </Button>,
              ]
            : []),
          ...to.flatMap(t => moveButton(row, { kind, name: m!.key!, from: m!.scope!, to: t }, `  move to ${t}`, t === 'project' && !!m!.secrets)),
          ...(to.length ? moveButton(row, { kind, name: m!.key!, from: m!.scope!, to: 'remove' }, m!.scope === 'user' ? '  remove everywhere' : '  remove', false) : []),
          ...movedLine(row),
          ...(m?.off ? [<Text dimColor>{"  off for this project: new sessions here don't load it"}</Text>] : openLines(names, width, openRows).map(l => <Text dimColor>{l}</Text>)),
        ]
      }
      const g = f.skills?.groups.find(x => x.name === name)
      const to = moveTargets('skills', g?.scope)
      if (!to.length || !names?.length) return [...openLines(names, width, openRows).map(l => <Text dimColor>{l}</Text>), ...movedLine(row)]
      // A user or project skill can be moved on its own: one row each, with where it can go.
      const list = names.slice(0, openRows)
      return [
        ...movedLine(row),
        ...list.flatMap(skill => [
          ...to.flatMap(t => moveButton(row, { kind, name: skill, from: g!.scope!, to: t }, `  ${skill}  → ${t}`, false)),
          ...moveButton(row, { kind, name: skill, from: g!.scope!, to: 'remove' }, `  ${skill}  remove`, false),
        ]),
        ...(names.length > list.length ? [<Text dimColor>{`  +${names.length - list.length} more`}</Text>] : []),
      ]
    }
    const row = (kind: 'mcp' | 'skills', line: McpLine, names: (name: string) => readonly string[] | undefined) => {
      if (line.more) {
        return (
          <Button key={`${kind}:more`} plain dimColor onPress={() => update($, view, x => ({ ...x, [kind === 'mcp' ? 'allMcp' : 'allSkills']: true }))}>
            {`  ${line.text}`}
          </Button>
        )
      }
      const name = line.name ?? line.text
      const open = isOpen(kind, name)
      return [
        <Button key={`${kind}:${name}`} plain dimColor={line.isOff} onPress={toggle(kind, name)}>
          {`${open ? '▾' : '▸'} ${line.text}`}
        </Button>,
        ...(open ? opened(kind, name, names(name)) : []),
      ]
    }
    // Wake for the session shown, which may not be this one: its own module reads the file.
    const pressWake = async () => {
      const h = await home($)
      if (!h) return
      const text = await setWake($, h, a.id, a.cwd, !f.wake)
      await update($, view, x => ({ ...x, confirm: null, moved: { row: 'wake', text } }))
      await update($, focus, x => (x.agent?.id === a.id ? { ...x, wake: !f.wake && text.startsWith('wake on') } : x))
    }
    // The Plugins list: closed until its heading is pressed. A row opens to one button, off or on for this project.
    const plugins = f.plugins ?? []
    const pluginsOff = plugins.filter(p => p.off === 'here').length
    const pluginRow = (p: FocusPlugin) => {
      const row = `plugin:${p.id}`
      const open = isOpen('plugin', p.id)
      const press = async () => {
        await update($, view, x => ({ ...x, confirm: null, moved: { row, text: `turning ${p.id} ${p.off ? 'on' : 'off'}…` } }))
        const text = await togglePlugin($, p.id, f.dirs, !p.off, f.configDir)
        await update($, view, x => ({ ...x, moved: { row, text } }))
      }
      const tag = p.off === 'here' ? '  off here' : p.off ? '  off' : ''
      return [
        <Button key={row} plain dimColor={!!p.off} onPress={toggle('plugin', p.id)}>
          {`${open ? '▾' : '▸'} ${p.id.split('@')[0]}${tag}`}
        </Button>,
        ...(open
          ? [
              <Button key={`toggle:${row}`} plain dimColor onPress={press}>
                {p.off ? '  on here' : '  off here'}
              </Button>,
              ...movedLine(row),
              <Text dimColor>{`  ${p.id} · ${p.off === 'here' ? "off for this project: new sessions here don't load it" : p.off ? 'off in the user settings' : 'its hooks, skills, commands and servers'}`}</Text>,
            ]
          : []),
      ]
    }
    const skillRows = skills.length + ran.length
    const notes: [number, string][] = [
      [f.mcp.filter(m => m.scope === 'local').length, 'local'],
      [f.mcp.filter(m => m.scope === 'project').length, 'project'],
      [f.mcp.filter(m => m.needsAuth).length, 'sign in'],
      [f.mcp.filter(m => m.off).length, 'off here'],
    ]
    const noted = notes
      .filter(([n]) => n)
      .map(([n, word]) => `${n} ${word}`)
    // `here 3/14`: the filter, and how many of the whole it lets through.
    const shownOf = (n: number, total: number) => (v.filter === 'all' ? `${total}` : `${v.filter} ${n}/${total}`)
    const skillTotal = f.skills?.total ?? 0
    const skillShown = shownSkills?.groups.reduce((n, g) => n + g.count, 0) ?? 0
    const room = Math.max(0, rows - taken - (servers.length ? servers.length + 2 : 0) - (skillRows ? skillRows + 2 : 0))

    // Right under the title: the big name when there is one, else the plain one.
    const objectiveLines = objective.map(line => <Text bold>{line}</Text>)

    return (
      <Box flexDirection="column">
        {big.map(line => (
          <Text color="claude" bold>
            {line || ' '}
          </Text>
        ))}
        {big.length > 0 && objectiveLines}
        {big.length > 0 && <Text> </Text>}
        <Text bold wrap="truncate-end">{a.session_name ?? a.id.slice(0, 8)}</Text>
        {big.length === 0 && objectiveLines}
        <Text dimColor wrap="truncate-end">
          {a.project_name}
          {a.branch ? ` · ${a.branch}` : ''}
          {where ? ` · ${where}` : ''}
        </Text>
        <Text color={color} bold>
          ● {status}
        </Text>
        {a.status === 'waiting' && a.waiting_reason && <Text wrap="truncate-end">  {a.waiting_reason}</Text>}
        <Button key="wake" plain dimColor={!f.wake} onPress={pressWake}>
          {f.wake ? 'wake: on · reports Spine messages when idle' : 'wake: off'}
        </Button>
        {movedLine('wake')}
        {a.current_task && <Text wrap="truncate-end">Task: {a.current_task}</Text>}
        {progress.map((line, i) => (
          <Text dimColor>
            {i ? '  ' : '↳ '}
            {line}
          </Text>
        ))}
        {f.note && <Text color="warning" wrap="truncate-end">({f.note})</Text>}
        <Text> </Text>
        {sessions}
        {queue}
        {recent.length > 0 && <Text> </Text>}
        {recent.length > 0 && <Text bold>Just used</Text>}
        {recent.map((u, i) => (
          <Text wrap="truncate-end" dimColor={i > 0}>
            {useLine(u)}
          </Text>
        ))}
        <Text> </Text>
        <Text bold>Artifacts · {a.project_name}</Text>
        {f.artifacts.length === 0 && <Text dimColor>none yet</Text>}
        {f.artifacts.slice(0, room).map(x => (
          <Text wrap="truncate-end" dimColor={x.agent_id !== a.id}>
            {pad(age(x.created_at), 4)} {x.name}
          </Text>
        ))}
        {(f.mcp.length > 0 || v.filter !== 'all') && <Text> </Text>}
        {(f.mcp.length > 0 || v.filter !== 'all') && (
          <Button key="filter:mcp" plain onPress={nextFilter}>
            <Text bold>
              MCP servers · {shownOf(mcp.length, f.mcp.length)}
              {noted.length ? ` (${noted.join(', ')})` : ''}
            </Text>
          </Button>
        )}
        {servers.flatMap(line => row('mcp', line, name => toolNames(f.mcp.find(m => m.name === name))))}
        {(skillRows > 0 || (v.filter !== 'all' && !!f.skills)) && <Text> </Text>}
        {(skillRows > 0 || (v.filter !== 'all' && !!f.skills)) && (
          <Button key="filter:skills" plain onPress={nextFilter}>
            <Text bold>Skills{skillTotal ? ` · ${shownOf(skillShown, skillTotal)}` : v.filter !== 'all' ? ` · ${v.filter}` : ''}</Text>
          </Button>
        )}
        {skills.flatMap(line => row('skills', line, name => f.skills?.groups.find(g => g.name === name)?.list))}
        {ran.map(line => (
          <Text dimColor>{line}</Text>
        ))}
        {plugins.length > 0 && <Text> </Text>}
        {plugins.length > 0 && (
          <Button key="plugins" plain onPress={() => update($, view, x => ({ ...x, plugins: !x.plugins, confirm: null }))}>
            <Text bold>{`${v.plugins ? '▾' : '▸'} Plugins · ${plugins.length}${pluginsOff ? ` (${pluginsOff} off here)` : ''}`}</Text>
          </Button>
        )}
        {v.plugins && plugins.flatMap(pluginRow)}
        <Text> </Text>
        <Text dimColor>{path}</Text>
        {configLine && (
          <Text dimColor wrap="truncate-end">
            {configLine}
          </Text>
        )}
      </Box>
    )
  })
}

/** `text` word-wrapped to `columns`, at most `max` lines; the last one ends in … when more was left. */
export function wrapLines(text: string, columns: number, max: number): string[] {
  const out: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word
    if (joined.length <= columns) {
      line = joined
      continue
    }
    if (line) out.push(line)
    // A word wider than the pane is broken across lines.
    for (; word.length > columns; word = word.slice(columns)) out.push(word.slice(0, columns))
    line = word
  }
  if (line) out.push(line)
  if (out.length <= max) return out
  const last = out[max - 1]
  return [...out.slice(0, max - 1), `${last.length >= columns ? last.slice(0, columns - 1).trimEnd() : last}…`]
}

/** `cwd` with the home folder as ~, cut from the left to fit `columns`: the last folders say the most. */
export function shortPath(cwd: string, home: string | null, columns: number): string {
  const p = home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd
  return p.length > columns ? `…${p.slice(p.length - columns + 1)}` : p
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
