import { COLOR_JS } from './colors.js';

export const DASHBOARD_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spine</title>
<style>
  :root {
    --bg: #f6f5f2; --panel: #ffffff; --ink: #1d1d1b; --muted: #6b6a66; --line: #e3e1db;
    --accent: #3d5afe; --wait: #c2410c; --wait-bg: #fff4ec; --ok: #15803d; --idle: #9a9893;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #151514; --panel: #1f1f1d; --ink: #ecebe7; --muted: #a09e98; --line: #33322f;
      --accent: #8c9eff; --wait: #fb923c; --wait-bg: #2b1d12; --ok: #4ade80; --idle: #6b6a66; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, sans-serif; }
  header { display: flex; align-items: baseline; gap: 12px; padding: 18px 16px 8px; max-width: 1200px; margin: 0 auto; }
  header h1 { margin: 0; font-size: 20px; letter-spacing: -0.01em; }
  header .live { color: var(--muted); font-size: 12px; }
  header .live.on::before { content: '●'; color: var(--ok); margin-right: 4px; }
  main { max-width: 1200px; margin: 0 auto; padding: 0 16px 40px; display: grid; gap: 16px; }
  section { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; min-width: 0; }
  section h2 { margin: 0 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .grid2 { display: grid; gap: 16px; grid-template-columns: 1fr; }
  @media (min-width: 900px) { .grid2 { grid-template-columns: 3fr 2fr; } }
  .waiting { border-color: var(--wait); background: var(--wait-bg); }
  .waiting h2 { color: var(--wait); }
  .empty { color: var(--muted); font-style: italic; }
  .row { display: flex; gap: 10px; align-items: baseline; padding: 6px 0; border-top: 1px solid var(--line); flex-wrap: wrap; }
  .row:first-of-type { border-top: 0; }
  .name { font-weight: 600; }
  .muted { color: var(--muted); }
  .swatch { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: baseline; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .pill { display: inline-block; padding: 0 7px; border-radius: 999px; font-size: 11px; font-weight: 600; border: 1px solid currentColor; }
  .s-online { color: var(--ok); } .s-waiting { color: var(--wait); } .s-delegating { color: var(--accent); } .s-idle, .s-offline { color: var(--idle); }
  .r-proposed { color: var(--wait); } .r-accepted, .r-in_progress { color: var(--accent); } .r-done { color: var(--ok); }
  .r-declined, .r-cancelled { color: var(--idle); }
  .project { margin-top: 10px; }
  .project:first-child { margin-top: 0; }
  .project h3 { margin: 0 0 4px; font-size: 14px; }
  .project.paused { opacity: 0.45; filter: grayscale(1); }
  .req { padding: 8px 0; border-top: 1px solid var(--line); }
  .req:first-child { border-top: 0; }
  .req .what { font-weight: 600; }
  .resp { margin: 6px 0 0 12px; padding-left: 10px; border-left: 2px solid var(--line); white-space: pre-wrap; }
  a { color: var(--accent); }
  .filters { display: flex; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; }
  .filters button { font: inherit; font-size: 12px; background: none; border: 1px solid var(--line); color: var(--ink); border-radius: 6px; padding: 2px 8px; cursor: pointer; }
  .filters button.on { border-color: var(--accent); color: var(--accent); }
  .msg { padding: 10px 0; border-top: 1px solid var(--line); }
  .msg:first-child { border-top: 0; }
  .msg .head { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .msg .arrow { color: var(--muted); }
  .msg .kind { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: var(--muted); }
  .msg .content { margin: 6px 0 0; padding: 8px 10px; border-radius: 6px; background: var(--bg); white-space: pre-wrap; overflow-wrap: anywhere; }
  .msg .content .what { font-weight: 600; }
  .msg .receipt { font-size: 12px; color: var(--muted); margin-top: 4px; }
  .msg.unread .content { border-left: 3px solid var(--wait); }
  .unread-pill { color: var(--wait); }
  .read-pill { color: var(--ok); }
  dialog { width: min(1000px, 96vw); height: 86vh; padding: 0; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--ink); }
  dialog .bar { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  dialog iframe { width: 100%; height: calc(100% - 42px); border: 0; background: #fff; }
  dialog button { font: inherit; background: none; border: 1px solid var(--line); color: var(--ink); border-radius: 6px; padding: 2px 10px; cursor: pointer; }
</style>
</head>
<body>
<header><h1>Spine</h1><span id="live" class="live">connecting…</span><a href="/hud/todos" style="margin-left:auto;font-size:12px">TODOs</a> <a href="/hud/board" style="font-size:12px">Board</a> <a href="/hud" style="font-size:12px">HUD</a></header>
<main>
  <section id="waiting" class="waiting"><h2>Waiting on you</h2><div id="waiting-list"></div></section>
  <section><h2>Messages <span id="msg-count" class="muted" style="text-transform:none;letter-spacing:0"></span></h2>
    <div class="filters" id="msg-filters"></div>
    <div id="messages"></div>
  </section>
  <div class="grid2">
    <div style="display:grid;gap:16px;align-content:start;min-width:0">
      <section><h2>Projects &amp; agents</h2><div id="projects"></div></section>
      <section><h2>Most used, last 7 days</h2><div id="usage"></div></section>
    </div>
    <section><h2>Recent progress</h2><div id="progress"></div></section>
  </div>
  <section><h2>Requests</h2>
    <div class="filters" id="req-filters"></div>
    <div id="requests"></div>
  </section>
  <section><h2>Artifacts</h2><div id="artifacts"></div></section>
</main>
<dialog id="viewer"><div class="bar"><span id="viewer-title" class="name"></span><span><a id="viewer-open" target="_blank" rel="noopener">open</a> <button id="viewer-close">close</button></span></div><iframe id="viewer-frame" sandbox="allow-scripts allow-popups allow-forms"></iframe></dialog>
<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (iso) => {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return Math.floor(s) + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
};
let state = null;
${COLOR_JS}
// Colored projects (/color in Claude Code) are the important ones: they come first.
const colorFirst = (pid) => (projColor(pid) ? 0 : 1);
const stripe = (pid) => (projColor(pid) ? ' style="border-left: 4px solid ' + projColor(pid) + '; padding-left: 8px"' : '');
const swatch = (pid) => (projColor(pid) ? '<span class="swatch" style="background:' + projColor(pid) + '"></span>' : '');
let reqFilter = 'open';
let msgFilter = 'all';
const OPEN = ['proposed', 'accepted', 'in_progress'];

function agentLabel(id) {
  // directory has every agent ever seen, so ended senders still get a name
  const a = state.agents.find((x) => x.id === id) || (state.directory || []).find((x) => x.id === id);
  if (!a) return '<span class="mono muted">' + esc(String(id).slice(0, 8)) + '</span>';
  const off = a.status === 'offline' ? ' <span class="muted">(ended)</span>' : '';
  return esc(a.session_name || a.project_name || projectName(a.project_id)) + ' <span class="mono muted">' + esc(a.id.slice(0, 8)) + '</span>' + off;
}

// Requests and replies as one stream of messages, newest first.
function messages() {
  const out = [];
  for (const r of state.requests) {
    out.push({ kind: 'request', id: r.id, at: r.created_at, from: r.from_agent, r: r,
      to: r.to_agent ? agentLabel(r.to_agent) : projectName(r.to_project) + ' <span class="muted">(project)</span>',
      reads: (r.reads || []).filter((x) => x.agent_id !== r.from_agent) });
    for (const s of r.responses) {
      out.push({ kind: 'reply', id: s.id, at: s.created_at, from: s.from_agent, r: r, s: s,
        to: s.from_agent === r.from_agent ? (r.to_agent ? agentLabel(r.to_agent) : projectName(r.to_project)) : agentLabel(r.from_agent),
        reads: (s.reads || []).filter((x) => x.agent_id !== s.from_agent) });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
function receipt(m) {
  if (!m.reads.length) return '<span class="pill unread-pill">unread</span>';
  return '<span class="pill read-pill">read</span>';
}
function receiptDetail(m) {
  if (!m.reads.length) return 'Not delivered to the recipient yet. It is delivered on their next prompt, or when they check their inbox.';
  return 'Read by ' + m.reads.map((x) => agentLabel(x.agent_id) + ' ' + ago(x.read_at) + ' ago <span class="muted">(' + esc(x.via) + ')</span>').join(', ');
}
function projectName(id) {
  const p = state.projects.find((x) => x.id === id);
  return p ? esc(p.display_name) : esc(id);
}

function render() {
  // A paused project doesn't wait on anyone until it's active again.
  const paused = new Set(state.projects.filter((p) => p.paused_at).map((p) => p.id));
  const waiting = state.agents.filter((a) => a.status === 'waiting' && !paused.has(a.project_id))
    .sort((a, b) => (colorFirst(a.project_id) - colorFirst(b.project_id)) || (a.waiting_since || '').localeCompare(b.waiting_since || ''));
  $('waiting-list').innerHTML = waiting.length ? waiting.map((a) =>
    '<div class="row"' + stripe(a.project_id) + '><span class="name">' + swatch(a.project_id) + esc(a.project_name) + '</span>' +
    '<span class="muted">' + esc(a.session_name || a.id.slice(0, 8)) + (a.branch ? ' · ' + esc(a.branch) : '') + '</span>' +
    '<span>' + esc(a.waiting_reason) + '</span><span class="muted">' + ago(a.waiting_since) + '</span></div>').join('')
    : '<div class="empty">No agent is waiting on you.</div>';

  const byProject = new Map();
  for (const a of state.agents) {
    if (!byProject.has(a.project_id)) byProject.set(a.project_id, []);
    byProject.get(a.project_id).push(a);
  }
  $('projects').innerHTML = byProject.size ? [...byProject.entries()].sort((x, y) => colorFirst(x[0]) - colorFirst(y[0])).map(([pid, agents]) => {
    const p = state.projects.find((x) => x.id === pid) || { display_name: pid, key: '' };
    return '<div class="project' + (p.paused_at ? ' paused' : '') + '"' + stripe(pid) + '><h3>' + swatch(pid) + esc(p.display_name) + ' <span class="mono muted">' + esc(p.key) + '</span>' +
      ' <a href="/hud/board?project=' + encodeURIComponent(p.key) + '" style="font-size:12px;font-weight:400">board</a>' +
      (p.paused_at ? ' <span class="pill" style="color:var(--idle)" title="Paused ' + ago(p.paused_at) + ' ago; any activity resumes it">paused</span>' : '') + '</h3>' +
      agents.map((a) => '<div class="row"><span class="pill s-' + a.status + '">' + a.status + '</span>' +
        '<span class="name">' + esc(a.session_name || a.id.slice(0, 8)) + '</span>' +
        (/-headless$/.test(a.kind) ? '<span class="pill" style="color:var(--idle)">headless</span>' : '') +
        (a.branch ? '<span class="mono muted">' + esc(a.branch) + '</span>' : '') +
        (a.terminal_app ? (a.terminal_url && a.terminal_url.indexOf('warp://') === 0 ? '<a class="pill" href="' + esc(a.terminal_url) + '" title="Focus this tab in Warp">' : '<span class="pill">') +
          esc(a.terminal_app + (a.terminal_tab ? ' · ' + a.terminal_tab : '')) + (a.terminal_url && a.terminal_url.indexOf('warp://') === 0 ? '</a>' : '</span>') : '') +
        '<span class="muted">' + esc(a.current_task || a.last_progress || '') + '</span>' +
        '<span class="muted">' + ago(a.last_seen) + '</span></div>').join('') + '</div>';
  }).join('') : '<div class="empty">No live agents.</div>';

  const dur = (sec) => { const m = Math.floor(sec / 60); return m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm'; };
  const use = state.usage || { projects: [], agents: [] };
  const agentSecs = new Map(use.agents.map((u) => [u.agent_id, u.seconds]));
  $('usage').innerHTML = use.projects.length ? use.projects.map((p) =>
    '<div class="project"><h3>' + esc(p.name) + ' <span class="muted">· ' + dur(p.seconds) + '</span></h3>' +
    state.agents.filter((a) => a.project_id === p.project_id && agentSecs.get(a.id))
      .sort((a, b) => agentSecs.get(b.id) - agentSecs.get(a.id))
      .map((a) => '<div class="row"><span class="name">' + esc(a.session_name || a.id.slice(0, 8)) + '</span><span class="muted">' + dur(agentSecs.get(a.id)) + '</span></div>').join('') +
    '</div>').join('') : '<div class="empty">No focus time yet.</div>';

  $('progress').innerHTML = state.progress.length ? state.progress.map((p) =>
    '<div class="row"><span class="muted">' + ago(p.created_at) + '</span><span class="name">' + projectName(p.project_id) +
    '</span><span>' + esc(p.message) + '</span></div>').join('') : '<div class="empty">Nothing yet.</div>';

  const msgs = messages();
  const unreadCount = msgs.filter((m) => !m.reads.length).length;
  $('msg-count').textContent = msgs.length ? '· ' + msgs.length + ' total, ' + unreadCount + ' unread' : '';
  $('msg-filters').innerHTML = ['all', 'unread', 'requests', 'replies'].map((f) => '<button data-mf="' + f + '" class="' + (f === msgFilter ? 'on' : '') + '">' + f + '</button>').join('');
  const shownMsgs = msgs.filter((m) => msgFilter === 'all' ? true : msgFilter === 'unread' ? !m.reads.length : msgFilter === 'requests' ? m.kind === 'request' : m.kind === 'reply');
  $('messages').innerHTML = shownMsgs.length ? shownMsgs.slice(0, 60).map((m) => {
    const content = m.kind === 'request'
      ? '<div class="what">' + esc(m.r.what) + '</div>' + (m.r.why ? '<div><span class="muted">Why:</span> ' + esc(m.r.why) + '</div>' : '') +
        (m.r.done_criteria ? '<div><span class="muted">Done when:</span> ' + esc(m.r.done_criteria) + '</div>' : '')
      : '<div class="muted">Re: ' + esc(m.r.what) + '</div>' + esc(m.s.body) +
        m.s.artifact_ids.map((id) => ' <a href="#" data-art="' + esc(id) + '">' + esc(id) + '</a>').join('');
    return '<div class="msg' + (m.reads.length ? '' : ' unread') + '"><div class="head">' + receipt(m) +
      '<span class="kind">' + (m.kind === 'request' ? 'REQUEST' : 'REPLY') + '</span>' +
      '<span class="name">' + agentLabel(m.from) + '</span><span class="arrow">→</span><span class="name">' + m.to + '</span>' +
      (m.kind === 'request' ? '<span class="pill r-' + m.r.status + '">' + m.r.status.replace('_', ' ') + '</span>' : '') +
      '<span class="muted">' + ago(m.at) + ' ago</span></div>' +
      '<div class="content">' + content + '</div><div class="receipt">' + receiptDetail(m) + '</div></div>';
  }).join('') : '<div class="empty">' + (msgFilter === 'unread' ? 'Nothing unread.' : 'No messages yet.') + '</div>';

  const filters = ['open', 'all', 'done'];
  $('req-filters').innerHTML = filters.map((f) => '<button data-f="' + f + '" class="' + (f === reqFilter ? 'on' : '') + '">' + f + '</button>').join('');
  const reqs = state.requests.filter((r) => reqFilter === 'all' ? true : reqFilter === 'open' ? OPEN.includes(r.status) : !OPEN.includes(r.status));
  $('requests').innerHTML = reqs.length ? reqs.map((r) =>
    '<div class="req"><span class="pill r-' + r.status + '">' + r.status.replace('_', ' ') + '</span> <span class="what">' + esc(r.what) + '</span>' +
    '<div class="muted">' + agentLabel(r.from_agent) + ' → ' + (r.to_agent ? agentLabel(r.to_agent) : projectName(r.to_project) + ' (project)') +
    (r.claimed_by ? ' · claimed by ' + agentLabel(r.claimed_by) : '') + ' · ' + ago(r.created_at) + '</div>' +
    (r.why ? '<div><span class="muted">Why:</span> ' + esc(r.why) + '</div>' : '') +
    (r.done_criteria ? '<div><span class="muted">Done:</span> ' + esc(r.done_criteria) + '</div>' : '') +
    r.responses.map((s) => '<div class="resp"><span class="muted">' + agentLabel(s.from_agent) + ' · ' + ago(s.created_at) + '</span>\\n' + esc(s.body) +
      s.artifact_ids.map((id) => ' <a href="#" data-art="' + esc(id) + '">' + esc(id) + '</a>').join('') + '</div>').join('') +
    '</div>').join('') : '<div class="empty">No requests.</div>';

  $('artifacts').innerHTML = state.artifacts.length ? state.artifacts.map((a) =>
    '<div class="row"><a href="#" data-art="' + esc(a.id) + '" class="name">' + esc(a.name) + '</a><span class="mono muted">' + esc(a.mime) +
    ' · ' + Math.ceil(a.size / 1024) + ' KB</span><span class="muted">' + (a.agent_id ? agentLabel(a.agent_id) : '') + ' · ' + ago(a.created_at) + '</span></div>').join('')
    : '<div class="empty">No artifacts.</div>';
}

document.addEventListener('click', (e) => {
  const mf = e.target.closest('[data-mf]');
  if (mf) { msgFilter = mf.dataset.mf; render(); return; }
  const f = e.target.closest('[data-f]');
  if (f) { reqFilter = f.dataset.f; render(); return; }
  const art = e.target.closest('[data-art]');
  if (art) {
    e.preventDefault();
    const id = art.dataset.art;
    const meta = state.artifacts.find((a) => a.id === id);
    const url = '/artifacts/' + encodeURIComponent(id) + '/raw';
    if (meta && !/^(text\\/html|image\\/|text\\/plain|application\\/pdf)/.test(meta.mime)) { location.href = url; return; }
    $('viewer-title').textContent = meta ? meta.name : id;
    $('viewer-open').href = url;
    $('viewer-frame').src = url;
    $('viewer').showModal();
  }
});
$('viewer-close').onclick = () => { $('viewer').close(); $('viewer-frame').src = 'about:blank'; };

let pending = null;
async function refresh() {
  const res = await fetch('/api/snapshot', { credentials: 'same-origin' });
  if (!res.ok) { $('live').textContent = res.status === 401 ? 'unauthorized: open /?token=…' : 'error ' + res.status; return; }
  state = await res.json();
  render();
}
function scheduleRefresh() { clearTimeout(pending); pending = setTimeout(refresh, 250); }

function connect() {
  const es = new EventSource('/events');
  es.onopen = () => { $('live').textContent = 'live'; $('live').classList.add('on'); };
  es.onerror = () => { $('live').textContent = 'reconnecting…'; $('live').classList.remove('on'); };
  es.onmessage = scheduleRefresh;
  for (const t of ['project.created', 'agent.registered', 'agent.updated', 'agent.ended', 'progress', 'request.created',
    'request.updated', 'request.released', 'response.created', 'artifact.created', 'message.read', 'agent.renamed',
    'project.paused', 'project.resumed', 'project.colored']) es.addEventListener(t, scheduleRefresh);
}
refresh().then(connect);
setInterval(() => state && render(), 30000);
</script>
</body>
</html>`;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const LOGIN_HTML = (error: string | null) => /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spine</title>
<style>
  :root { --bg: #f6f5f2; --panel: #fff; --ink: #1d1d1b; --muted: #6b6a66; --line: #e3e1db; --accent: #3d5afe; --err: #b91c1c; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #151514; --panel: #1f1f1d; --ink: #ecebe7; --muted: #a09e98; --line: #33322f; --accent: #8c9eff; --err: #f87171; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; background: var(--bg); color: var(--ink);
    font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, sans-serif; }
  form { width: min(380px, 100%); background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 22px; }
  h1 { margin: 0 0 4px; font-size: 20px; }
  p { margin: 0 0 16px; color: var(--muted); }
  code { font-size: 12px; }
  input { width: 100%; font: inherit; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--ink); }
  button { margin-top: 12px; width: 100%; font: inherit; font-weight: 600; padding: 8px; border: 0; border-radius: 6px; background: var(--accent); color: #fff; cursor: pointer; }
  .err { color: var(--err); margin: 0 0 12px; }
</style>
</head>
<body>
<form method="post" action="/login">
  <h1>Spine</h1>
  <p>Paste the access token. It's the <code>token</code> in <code>~/.config/spine/config.json</code>.</p>
  ${error ? `<div class="err">${escapeHtml(error)}</div>` : ''}
  <input name="token" type="password" autocomplete="current-password" placeholder="token" autofocus required>
  <button type="submit">Sign in</button>
</form>
</body>
</html>`;
