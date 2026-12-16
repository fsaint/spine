import { HUD_CSS } from './hud.js';

// TODOs that agents minted for Felipe, in the HUD's style. The only page where
// he writes: marking done or reopening. Client JS avoids backslashes and ${}
// so it can live inside this template literal unescaped.
export const TODOS_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Spine TODOs</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;700;900&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
<style>
${HUD_CSS}
  .tq { display: grid; gap: 12px; padding: 12px 16px 24px; min-height: 100vh; grid-template-columns: minmax(0, 1fr); align-content: start; }
  /* the HUD's sections are placed by grid-area names this page doesn't define */
  .tq > * { grid-area: auto; }
  .tq .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (min-width: 700px) { .tq .kpis { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  a.chip.nav { color: var(--cyan); border-color: var(--line-hi); text-decoration: none; }
  a.chip.nav:hover { background: rgba(0, 240, 255, 0.12); }

  .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
  .tabs button { font: 700 10px var(--display); letter-spacing: 0.2em; padding: 7px 14px; background: transparent; color: var(--dim);
    border: 1px solid var(--line); cursor: pointer; }
  .tabs button.on { color: var(--cyan); border-color: var(--cyan); box-shadow: 0 0 12px rgba(0, 240, 255, 0.25) inset; text-shadow: 0 0 8px rgba(0, 240, 255, 0.6); }
  .tabs button b { color: var(--ink); margin-left: 6px; }

  .list { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(min(460px, 100%), 1fr)); align-items: start; }
  .todo .tb { padding: 12px 14px 4px; display: grid; gap: 12px; }
  .todo .title { font: 700 17px/1.3 var(--display); letter-spacing: 0.03em; color: #fff; text-shadow: 0 0 10px rgba(0, 240, 255, 0.35); overflow-wrap: anywhere; }
  .todo .lbl { font: 700 9px var(--display); letter-spacing: 0.26em; color: var(--cyan); margin-bottom: 4px; }
  .todo .txt { color: var(--ink); white-space: pre-wrap; overflow-wrap: anywhere; }
  .todo .goal { border-left: 2px solid var(--green); padding: 4px 0 4px 10px; background: linear-gradient(90deg, rgba(57, 255, 136, 0.08), transparent 70%); }
  .todo a { color: var(--cyan); }
  .todo code { font: 12px var(--mono); color: var(--amber); background: rgba(255, 176, 0, 0.08); padding: 0 4px; }
  ol.steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  ol.steps li { display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: 8px; align-items: start; padding: 6px 8px; border: 1px solid var(--faint);
    background: rgba(0, 0, 0, 0.25); cursor: pointer; user-select: none; }
  ol.steps li .n { font: 700 12px var(--display); color: var(--mag); text-shadow: 0 0 8px rgba(255, 43, 214, 0.5); padding-top: 1px; }
  ol.steps li .s { white-space: pre-wrap; overflow-wrap: anywhere; }
  ol.steps li.ticked { border-color: rgba(57, 255, 136, 0.35); }
  ol.steps li.ticked .s { color: var(--dim); text-decoration: line-through; }
  ol.steps li.ticked .n { color: var(--green); text-shadow: 0 0 8px rgba(57, 255, 136, 0.5); }

  .actions { display: flex; gap: 10px; align-items: center; padding: 10px 14px 14px; flex-wrap: wrap; }
  .actions .meta { color: var(--dim); font-size: 11px; margin-right: auto; }
  .btn { font: 900 12px var(--display); letter-spacing: 0.22em; padding: 11px 18px; cursor: pointer; background: rgba(57, 255, 136, 0.08);
    color: var(--green); border: 1px solid var(--green); text-shadow: 0 0 8px rgba(57, 255, 136, 0.6); box-shadow: 0 0 14px rgba(57, 255, 136, 0.15) inset; }
  .btn:hover { background: rgba(57, 255, 136, 0.18); }
  .btn.arm { color: var(--bg); background: var(--green); text-shadow: none; animation: blink 0.6s infinite; }
  .btn.ghost { color: var(--dim); border-color: var(--line); background: transparent; text-shadow: none; box-shadow: none; }
  .btn.ghost:hover { color: var(--cyan); border-color: var(--cyan); }
  .btn[disabled] { opacity: 0.5; cursor: wait; }

  .todo.done { border-color: rgba(57, 255, 136, 0.35); }
  .todo.done .title { color: var(--dim); text-decoration: line-through; text-shadow: none; }
  .todo.done h2, .todo.done h2::before { color: var(--green); background: none; }
  .todo.done h2::before { background: var(--green); box-shadow: 0 0 8px var(--green); }
  .todo.cancelled { opacity: 0.45; }
  .todo.leaving { animation: leave 0.7s ease-in forwards; }
  @keyframes leave { 0% { box-shadow: 0 0 40px rgba(57, 255, 136, 0.7) inset; border-color: var(--green); } 100% { opacity: 0; transform: scale(0.96) translateY(-6px); } }
  .todo.new { animation: arrive 1.2s ease-out; }
  @keyframes arrive { 0% { box-shadow: 0 0 40px rgba(255, 43, 214, 0.7) inset; border-color: var(--mag); transform: translateY(-6px); } 100% { box-shadow: none; } }

  .bigempty { padding: 60px 16px; text-align: center; font: 700 14px var(--display); letter-spacing: 0.3em; color: var(--green); text-shadow: 0 0 12px rgba(57, 255, 136, 0.5); }
  .bigempty small { display: block; margin-top: 10px; font: 11px var(--mono); letter-spacing: 0.1em; color: var(--dim); text-shadow: none; }
  .toast { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 60; padding: 10px 16px; border: 1px solid var(--red); color: var(--red);
    background: rgba(20, 0, 6, 0.92); font: 600 12px var(--mono); letter-spacing: 0.06em; display: none; max-width: calc(100vw - 32px); }
  .toast.on { display: block; }
</style>
</head>
<body>
<div class="tq">
  <header class="top">
    <div><div class="brand" id="brand">SPINE</div><div class="sub">OPERATOR TASK QUEUE</div></div>
    <div class="spacer"></div>
    <a class="chip nav" href="/hud">◂ HUD</a>
    <a class="chip nav" href="/hud/board">BOARD ▸</a>
    <span class="chip">EVT <b id="evt">0</b></span>
    <span class="chip link" id="link">LINKING</span>
    <span class="clock" id="clock">--:--:--</span>
  </header>

  <section class="kpis">
    <div class="panel kpi mag" id="k-open"><div class="label">OPEN TODOS</div><div class="val">0</div><div class="bar"><i></i></div></div>
    <div class="panel kpi green" id="k-done"><div class="label">DONE · 24H</div><div class="val">0</div><div class="bar"><i></i></div></div>
    <div class="panel kpi amber" id="k-age"><div class="label">OLDEST OPEN</div><div class="val">—</div><div class="bar"><i></i></div></div>
    <div class="panel kpi" id="k-agents"><div class="label">AGENTS ASKING</div><div class="val">0</div><div class="bar"><i></i></div></div>
  </section>

  <nav class="tabs" id="tabs"></nav>
  <section class="list" id="list"></section>
</div>
<div class="toast" id="toast"></div>
<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const digits = (s) => String(s).replace(/[0-9]/g, (d) => '<span class="dg">' + d + '</span>');
const hms = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
const ago = (iso) => {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return Math.floor(s) + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
};
const BT = String.fromCharCode(96);
const URL_RE = new RegExp('https?://[^ <"' + String.fromCharCode(10) + ']+', 'g');
const CODE_RE = new RegExp(BT + '([^' + BT + ']+)' + BT, 'g');
// escaped text with links and inline code made live
const rich = (s) => esc(s)
  .replace(CODE_RE, (m, c) => '<code>' + c + '</code>')
  .replace(URL_RE, (u) => '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>');

let todos = [];
let tab = 'open';
const known = new Set();
let first = true;

function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 4000);
}

// Per-step ticks are a scratchpad on this screen only.
const tickKey = (id) => 'spine.todo.ticks.' + id;
function ticks(id) { try { return JSON.parse(localStorage.getItem(tickKey(id)) || '[]'); } catch (_) { return []; } }
function setTicks(id, list) { try { localStorage.setItem(tickKey(id), JSON.stringify(list)); } catch (_) {} }

const shown = {};
function kpi(id, value, max, text) {
  const el = $(id), val = el.querySelector('.val');
  if (text != null) { val.textContent = text; }
  else {
    const from = shown[id] == null ? 0 : shown[id];
    shown[id] = value;
    const t0 = performance.now();
    const step = (t) => { const k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3); val.textContent = Math.round(from + (value - from) * e); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  el.querySelector('.bar i').style.width = (max ? Math.min(100, (value / max) * 100) : 0) + '%';
}

function card(t) {
  const done = ticks(t.id);
  const cls = 'panel todo ' + t.status + (!first && !known.has(t.id) ? ' new' : '');
  const steps = t.steps.map((s, i) => '<li data-step="' + i + '" class="' + (done.includes(i) ? 'ticked' : '') + '"><span class="n">' + pad(i + 1) + '</span><span class="s">' + rich(s) + '</span></li>').join('');
  let actions;
  if (t.status === 'open') actions = '<span class="meta">opened ' + ago(t.created_at) + ' ago</span><button class="btn" data-done="' + esc(t.id) + '">MARK DONE</button>';
  else if (t.status === 'done') actions = '<span class="meta">completed ' + ago(t.done_at) + ' ago</span><button class="btn ghost" data-reopen="' + esc(t.id) + '">REOPEN</button>';
  else actions = '<span class="meta">cancelled by the agent ' + ago(t.updated_at) + ' ago</span>';
  return '<article class="' + cls + '" data-id="' + esc(t.id) + '">' +
    '<h2>' + (t.status === 'done' ? 'DONE' : t.status === 'cancelled' ? 'CANCELLED' : 'TODO') + '<span class="tag">' + esc(t.project_name) + ' · ' + esc(t.agent_name || t.agent_id.slice(0, 8)) + '</span></h2>' +
    '<div class="tb"><div class="title">' + esc(t.title) + '</div>' +
    '<div><div class="lbl">WHY</div><div class="txt">' + rich(t.why) + '</div></div>' +
    '<div><div class="lbl">GOAL</div><div class="txt goal">' + rich(t.goal) + '</div></div>' +
    '<div><div class="lbl">STEPS</div><ol class="steps">' + steps + '</ol></div></div>' +
    '<div class="actions">' + actions + '</div></article>';
}

function render() {
  const open = todos.filter((t) => t.status === 'open');
  const dayAgo = Date.now() - 86400000;
  const done24 = todos.filter((t) => t.status === 'done' && t.done_at && new Date(t.done_at).getTime() > dayAgo);
  const oldest = open.length ? open.reduce((a, b) => (a.created_at < b.created_at ? a : b)) : null;
  kpi('k-open', open.length, Math.max(1, open.length + done24.length));
  kpi('k-done', done24.length, Math.max(1, open.length + done24.length));
  kpi('k-age', oldest ? Math.min(7, (Date.now() - new Date(oldest.created_at).getTime()) / 86400000) : 0, 7, oldest ? ago(oldest.created_at) : '—');
  kpi('k-agents', new Set(open.map((t) => t.agent_id)).size, Math.max(1, new Set(todos.map((t) => t.agent_id)).size));
  $('k-open').classList.toggle('alert', open.length > 0);

  const counts = { open: open.length, done: todos.filter((t) => t.status === 'done').length, all: todos.length };
  $('tabs').innerHTML = [['open', 'OPEN'], ['done', 'DONE'], ['all', 'ALL']].map(([k, l]) =>
    '<button data-tab="' + k + '" class="' + (tab === k ? 'on' : '') + '">' + l + '<b>' + counts[k] + '</b></button>').join('');

  const list = tab === 'all' ? todos : todos.filter((t) => t.status === tab);
  // open: oldest first, so the longest-waiting ask leads; otherwise newest first
  const sorted = list.slice().sort((a, b) => tab === 'open' ? a.created_at.localeCompare(b.created_at) : (b.done_at || b.updated_at).localeCompare(a.done_at || a.updated_at));
  $('list').innerHTML = sorted.length ? sorted.map(card).join('')
    : (tab === 'open' ? '<div class="bigempty">ALL CLEAR<small>No agent is waiting on a task from you.</small></div>' : '<div class="empty">NOTHING HERE</div>');
  for (const t of todos) known.add(t.id);
  first = false;
}

async function setStatus(id, status, el) {
  el.disabled = true;
  try {
    const res = await fetch('/todos/' + encodeURIComponent(id), {
      method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: status }),
    });
    if (res.status === 401) { location.href = '/hud/todos'; return; }
    if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.error || ('HTTP ' + res.status)); }
    const art = el.closest('.todo');
    if (status === 'done' && tab === 'open' && art) {
      art.classList.add('leaving');
      setTimeout(refresh, 650);
    } else refresh();
  } catch (err) {
    el.disabled = false;
    toast('Could not update: ' + err.message);
  }
}

document.addEventListener('click', (e) => {
  const tb = e.target.closest('[data-tab]');
  if (tb) { tab = tb.dataset.tab; render(); return; }
  if (e.target.closest('a')) return;
  const d = e.target.closest('[data-done]');
  if (d) {
    // two taps: a stray touch on the wall display shouldn't close a task
    if (!d.classList.contains('arm')) {
      d.classList.add('arm'); d.textContent = 'CONFIRM DONE';
      setTimeout(() => { if (d.isConnected && !d.disabled) { d.classList.remove('arm'); d.textContent = 'MARK DONE'; } }, 3000);
      return;
    }
    setStatus(d.dataset.done, 'done', d);
    return;
  }
  const r = e.target.closest('[data-reopen]');
  if (r) { setStatus(r.dataset.reopen, 'open', r); return; }
  const li = e.target.closest('[data-step]');
  if (li) {
    const id = li.closest('.todo').dataset.id, i = Number(li.dataset.step);
    const list = ticks(id), at = list.indexOf(i);
    if (at >= 0) list.splice(at, 1); else list.push(i);
    setTicks(id, list);
    li.classList.toggle('ticked');
  }
});

let pending = null;
async function refresh() {
  try {
    const res = await fetch('/todos?status=all', { credentials: 'same-origin' });
    if (res.status === 401) { location.href = '/hud/todos'; return; }
    if (!res.ok) throw new Error(String(res.status));
    todos = (await res.json()).todos;
    render();
  } catch (_) { setLink(false, 'FETCH ERR'); }
}
function scheduleRefresh() { clearTimeout(pending); pending = setTimeout(refresh, 200); }
function setLink(on, label) { const l = $('link'); l.className = 'chip link ' + (on ? 'on' : 'off'); l.textContent = label; }

function connect() {
  const es = new EventSource('/events');
  es.onopen = () => { setLink(true, 'UPLINK LIVE'); scheduleRefresh(); };
  es.onerror = () => setLink(false, 'RECONNECTING');
  es.addEventListener('ping', (e) => { $('evt').textContent = e.data; });
  for (const t of ['todo.created', 'todo.updated']) es.addEventListener(t, (e) => {
    try { $('evt').textContent = JSON.parse(e.data).id; } catch (_) {}
    const b = $('brand'); b.classList.remove('glitch'); void b.offsetWidth; b.classList.add('glitch');
    scheduleRefresh();
  });
}

setInterval(() => { $('clock').innerHTML = digits(hms(new Date())); }, 1000);
$('clock').innerHTML = digits(hms(new Date()));
refresh().then(connect);
setInterval(render, 60000);
</script>
</body>
</html>`;
