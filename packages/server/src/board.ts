import { TAB_HEX } from './colors.js';
import { HUD_CSS } from './hud.js';
import { renderMarkdown } from './markdown.js';

// The task board: every project's cards in To do / In progress / Done. Agents move
// cards; Felipe only ticks deployed. Moves animate (FLIP) so a change of column is
// never missed. No third-party script: the page holds the token, so markdown goes
// through our own escaping renderer and a CSP keeps it that way. Client JS avoids backslashes and ${} so it can live inside this
// template literal unescaped.
/** Only its own inline script, fonts from Google, data only from Spine. */
export const BOARD_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "connect-src 'self'",
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export const BOARD_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Spine Board</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;700;900&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
<style>
${HUD_CSS}
  .tq { display: grid; gap: 12px; padding: 12px 16px 24px; min-height: 100vh; grid-template-columns: minmax(0, 1fr); align-content: start; }
  .tq > * { grid-area: auto; }
  a.chip.nav { color: var(--cyan); border-color: var(--line-hi); text-decoration: none; }
  a.chip.nav:hover { background: rgba(0, 240, 255, 0.12); }

  .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
  .tabs button { font: 700 10px var(--display); letter-spacing: 0.2em; padding: 7px 14px; background: transparent; color: var(--dim);
    border: 1px solid var(--line); cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .tabs button.on { color: var(--cyan); border-color: var(--cyan); box-shadow: 0 0 12px rgba(0, 240, 255, 0.25) inset; text-shadow: 0 0 8px rgba(0, 240, 255, 0.6); }
  .tabs button b { color: var(--ink); }
  .sw { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--dim); }

  .board { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); align-items: start; }
  @media (min-width: 900px) { .board { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  .col { --c: var(--cyan); --glow: rgba(0, 240, 255, 0.7); }
  .col.in_progress { --c: var(--amber); --glow: rgba(255, 176, 0, 0.75); }
  .col.done { --c: var(--green); --glow: rgba(57, 255, 136, 0.7); }
  .col h2, .col h2 .n { color: var(--c); }
  .col h2::before { background: var(--c); box-shadow: 0 0 8px var(--c); }
  .col h2 .n { margin-left: 8px; font: 700 11px var(--display); }
  .cards { display: grid; gap: 10px; padding: 8px 10px 12px; min-height: 80px; }
  .more { font: 700 10px var(--display); letter-spacing: 0.2em; padding: 8px; background: transparent; color: var(--dim); border: 1px dashed var(--line); cursor: pointer; }
  .more:hover { color: var(--cyan); border-color: var(--cyan); }

  .tcard { position: relative; padding: 10px 12px; border: 1px solid var(--line); border-left: 3px solid var(--pc, var(--line-hi));
    background: rgba(0, 0, 0, 0.35); display: grid; gap: 6px; will-change: transform; }
  .tcard .x { position: absolute; top: 6px; right: 6px; width: 22px; height: 22px; padding: 0; font: 700 13px/1 var(--mono); cursor: pointer;
    color: var(--dim); background: transparent; border: 1px solid transparent; }
  .tcard .x:hover { color: var(--red); border-color: var(--red); background: rgba(255, 59, 92, 0.1); }
  .tcard.gone { animation: gone 0.45s ease-in forwards; pointer-events: none; }
  @keyframes gone { to { opacity: 0; transform: scale(0.94) translateX(14px); } }
  .tcard .pj { justify-self: start; font: 700 9px var(--display); letter-spacing: 0.18em; padding: 2px 7px; color: var(--bg); background: var(--pc, var(--cyan)); }
  .tcard .ti { font: 700 14px/1.3 var(--display); letter-spacing: 0.03em; color: #fff; overflow-wrap: anywhere; }
  .tcard .su { color: var(--ink); white-space: pre-wrap; overflow-wrap: anywhere; }
  .tcard .meta { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; color: var(--dim); font-size: 11px; }
  .tcard .who::before { content: '●'; margin-right: 4px; color: var(--faint); }
  .tcard .who.on::before { color: var(--green); text-shadow: 0 0 6px var(--green); }
  .tcard .ln { font: 600 10px var(--mono); letter-spacing: 0.08em; color: var(--mag); border: 1px solid rgba(255, 43, 214, 0.5); padding: 1px 6px; }
  .tcard .st { justify-self: start; font: 700 9px var(--display); letter-spacing: 0.22em; padding: 3px 8px; border: 1px solid currentColor;
    max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tcard .st small { font: 600 10px var(--mono); letter-spacing: 0.04em; margin-left: 8px; opacity: 0.85; }
  .tcard .st.working { color: var(--green); }
  .tcard .st.working::before { content: '●'; margin-right: 6px; animation: pulse 1.6s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: 0.25; } }
  .tcard .st.validation { color: var(--mag); text-shadow: 0 0 8px rgba(255, 43, 214, 0.5); }
  .tcard .st.waiting { color: var(--amber); text-shadow: 0 0 8px rgba(255, 176, 0, 0.6); }
  .tcard .st.idle, .tcard .st.gone { color: var(--dim); }
  .tcard .st.blink { animation: wait 1s steps(2, jump-none) infinite; }
  @keyframes wait { 0% { background: rgba(255, 176, 0, 0.22); box-shadow: 0 0 14px rgba(255, 176, 0, 0.55); } 100% { background: transparent; box-shadow: none; } }
  .tcard.waiting { border-color: rgba(255, 176, 0, 0.6); }
  .tcard .docs { display: flex; gap: 6px; margin-left: auto; }
  .tcard .docs button { font: 700 9px var(--display); letter-spacing: 0.2em; padding: 4px 8px; background: transparent; color: var(--cyan);
    border: 1px solid var(--line-hi); cursor: pointer; }
  .tcard .docs button:hover { background: rgba(0, 240, 255, 0.14); }
  .tcard .dep { display: inline-flex; gap: 6px; align-items: center; font: 700 9px var(--display); letter-spacing: 0.2em; color: var(--dim); cursor: pointer; }
  .tcard .dep input { accent-color: var(--green); width: 14px; height: 14px; margin: 0; cursor: pointer; }
  .tcard .dep.on { color: var(--green); text-shadow: 0 0 8px rgba(57, 255, 136, 0.6); }
  .tcard.landed { animation: landed 1.4s ease-out; }
  @keyframes landed { 0% { box-shadow: 0 0 36px var(--glow), 0 0 24px var(--glow) inset; border-color: var(--c); } 100% { box-shadow: none; } }
  .tcard.arrive { animation: arrive 1.2s ease-out; }
  @keyframes arrive { 0% { opacity: 0; transform: translateY(-10px) scale(0.97); box-shadow: 0 0 40px rgba(255, 43, 214, 0.7) inset; } 40% { opacity: 1; } 100% { box-shadow: none; } }

  .doc { position: fixed; top: 0; right: 0; bottom: 0; width: min(760px, 100vw); z-index: 40; background: rgba(2, 8, 16, 0.97);
    border-left: 1px solid var(--line-hi); box-shadow: -20px 0 60px rgba(0, 0, 0, 0.6); display: none; flex-direction: column; }
  .doc.on { display: flex; animation: slidein 0.25s ease-out; }
  @keyframes slidein { from { transform: translateX(40px); opacity: 0; } }
  .doc header { display: flex; gap: 10px; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  .doc header .t { font: 700 12px var(--display); letter-spacing: 0.16em; color: var(--cyan); overflow-wrap: anywhere; }
  .doc header button { margin-left: auto; font: 700 10px var(--display); letter-spacing: 0.2em; padding: 6px 12px; background: transparent; color: var(--dim);
    border: 1px solid var(--line); cursor: pointer; }
  .md { padding: 8px 20px 40px; overflow: auto; font: 13px/1.6 ui-sans-serif, system-ui, sans-serif; color: var(--ink); }
  .md h1, .md h2, .md h3 { font-family: var(--display); letter-spacing: 0.04em; color: #fff; margin: 1.2em 0 0.4em; }
  .md h1 { font-size: 20px; } .md h2 { font-size: 16px; color: var(--cyan); } .md h3 { font-size: 14px; color: var(--amber); }
  .md a { color: var(--cyan); }
  .md code { font: 12px var(--mono); color: var(--amber); background: rgba(255, 176, 0, 0.08); padding: 0 4px; }
  .md pre { background: rgba(0, 0, 0, 0.5); border: 1px solid var(--faint); padding: 10px 12px; overflow: auto; }
  .md pre code { background: none; padding: 0; color: var(--ink); }
  .md table { border-collapse: collapse; margin: 8px 0; }
  .md th, .md td { border: 1px solid var(--faint); padding: 4px 8px; text-align: left; vertical-align: top; }
  .md th { color: var(--cyan); }
  .md blockquote { margin: 0; padding-left: 12px; border-left: 2px solid var(--mag); color: var(--dim); }

  .toast { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 60; padding: 10px 16px; border: 1px solid var(--red); color: var(--red);
    background: rgba(20, 0, 6, 0.92); font: 600 12px var(--mono); letter-spacing: 0.06em; display: none; max-width: calc(100vw - 32px); }
  .toast.on { display: block; }
</style>
</head>
<body>
<div class="tq">
  <header class="top">
    <div><div class="brand" id="brand">SPINE</div><div class="sub">AGENT TASK BOARD</div></div>
    <div class="spacer"></div>
    <a class="chip nav" href="/hud">◂ HUD</a>
    <a class="chip nav" href="/hud/todos">TODOS ▸</a>
    <span class="chip">EVT <b id="evt">0</b></span>
    <span class="chip link" id="link">LINKING</span>
    <span class="clock" id="clock">--:--:--</span>
  </header>
  <nav class="tabs" id="tabs"></nav>
  <section class="board">
    <div class="panel col todo"><h2>TO DO<span class="n" id="n-todo">0</span></h2><div class="cards" id="c-todo"></div></div>
    <div class="panel col in_progress"><h2>IN PROGRESS<span class="n" id="n-in_progress">0</span></h2><div class="cards" id="c-in_progress"></div></div>
    <div class="panel col done"><h2>DONE<span class="n" id="n-done">0</span></h2><div class="cards" id="c-done"></div></div>
  </section>
</div>
<aside class="doc" id="doc"><header><span class="t" id="doc-t"></span><button id="doc-x">CLOSE ✕</button></header><div class="md" id="doc-md"></div></aside>
<div class="toast" id="toast"></div>
<script>
const TAB_HEX = ${JSON.stringify(TAB_HEX)};
${renderMarkdown.toString()}
const COLS = ['todo', 'in_progress', 'done'];
const DONE_SHOWN = 20;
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
const pcolor = (t) => (t.project_color && TAB_HEX[t.project_color]) || null;

let tasks = [];
let project = new URLSearchParams(location.search).get('project') || '';
let showAllDone = false;
let quiet = true; // no arrive animation on the first render or a filter change
const els = new Map(); // id -> card element, reused so moves can animate
const sig = new Map(); // id -> rendered signature, to skip rebuilding unchanged cards
const lastStatus = new Map();

function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 4000);
}

// The in-progress line: validation is set by the agent; working and waiting come live from its session.
function stateLine(t) {
  if (t.status !== 'in_progress') return '';
  const s = t.agent_status, waiting = s === 'waiting';
  const why = waiting && t.agent_waiting_reason ? '<small>' + esc(t.agent_waiting_reason) + '</small>' : '';
  const tip = waiting && t.agent_waiting_reason ? ' title="' + esc(t.agent_waiting_reason) + '"' : '';
  if (t.phase === 'validation') return '<div class="st validation' + (waiting ? ' blink' : '') + '"' + tip + '>IN VALIDATION' + (waiting ? ' · WAITING ON YOU' : '') + why + '</div>';
  if (waiting) return '<div class="st waiting blink"' + tip + '>WAITING ON YOU' + why + '</div>';
  if (s === 'online' || s === 'delegating') return '<div class="st working">WORKING</div>';
  if (s === 'idle') return '<div class="st idle">IDLE</div>';
  return '<div class="st gone">NO AGENT</div>';
}

function inner(t) {
  const online = t.agent_status && t.agent_status !== 'offline';
  const docs = (t.spec_artifact_id ? '<button data-doc="' + esc(t.spec_artifact_id) + '" data-label="SPEC · ' + esc(t.title) + '">SPEC</button>' : '') +
    (t.plan_artifact_id ? '<button data-doc="' + esc(t.plan_artifact_id) + '" data-label="PLAN · ' + esc(t.title) + '">PLAN</button>' : '');
  const dep = t.status === 'done'
    ? '<label class="dep' + (t.deployed ? ' on' : '') + '"><input type="checkbox" data-dep="' + esc(t.id) + '"' + (t.deployed ? ' checked' : '') + '>DEPLOYED</label>'
    : '';
  const x = t.status === 'done' ? '<button class="x" data-dismiss="' + esc(t.id) + '" title="Remove from the board">✕</button>' : '';
  return x + '<span class="pj">' + esc(t.project_name) + '</span>' +
    '<div class="ti">' + esc(t.title) + '</div>' + stateLine(t) +
    '<div class="su">' + esc(t.summary) + '</div>' +
    '<div class="meta"><span class="who' + (online ? ' on' : '') + '">' + esc(t.agent_name || (t.agent_id || '').slice(0, 8) || 'nobody') + '</span>' +
    '<span>' + ago(t.status_changed_at) + '</span>' + (t.linear_issue ? '<span class="ln" title="Linear issue">' + esc(t.linear_issue) + '</span>' : '') + dep + '<span class="docs">' + docs + '</span></div>';
}

function cardEl(t) {
  let el = els.get(t.id);
  if (!el) {
    el = document.createElement('article');
    el.className = 'tcard';
    el.dataset.id = t.id;
    el.addEventListener('animationend', () => el.classList.remove('landed', 'arrive'));
    el.addEventListener('transitionend', (e) => { if (e.propertyName === 'transform') el.style.transition = ''; });
    els.set(t.id, el);
  }
  const s = inner(t);
  if (sig.get(t.id) !== s) { el.innerHTML = s; sig.set(t.id, s); }
  el.classList.toggle('waiting', t.status === 'in_progress' && t.agent_status === 'waiting');
  const c = pcolor(t);
  if (c) el.style.setProperty('--pc', c); else el.style.removeProperty('--pc');
  return el;
}

function renderTabs() {
  const seen = new Map();
  for (const t of tasks) if (!seen.has(t.project_key)) seen.set(t.project_key, t);
  if (project && !seen.has(project)) seen.set(project, { project_key: project, project_name: project.split('/').pop(), project_color: null });
  const count = (k) => tasks.filter((t) => !k || t.project_key === k).length;
  $('tabs').innerHTML = '<button data-proj="" class="' + (project ? '' : 'on') + '">ALL<b>' + count('') + '</b></button>' +
    Array.from(seen.values()).map((p) => '<button data-proj="' + esc(p.project_key) + '" class="' + (project === p.project_key ? 'on' : '') + '">' +
      '<span class="sw" style="background:' + (pcolor(p) || 'var(--dim)') + '"></span>' + esc(p.project_name) + '<b>' + count(p.project_key) + '</b></button>').join('');
}

function render() {
  // FLIP, first: where every card is on screen now (mid-animation included)
  const first = new Map();
  for (const [id, el] of els) if (el.isConnected) first.set(id, el.getBoundingClientRect());

  renderTabs();
  const shown = tasks.filter((t) => !project || t.project_key === project);
  const keep = new Set();
  for (const col of COLS) {
    let list = shown.filter((t) => t.status === col).sort((a, b) => b.status_changed_at.localeCompare(a.status_changed_at));
    $('n-' + col).textContent = list.length;
    const total = list.length;
    if (col === 'done' && !showAllDone) list = list.slice(0, DONE_SHOWN);
    const box = $('c-' + col);
    list.forEach((t, i) => {
      const el = cardEl(t);
      keep.add(t.id);
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    });
    for (const extra of Array.from(box.children)) if (!keep.has(extra.dataset.id || '')) extra.remove();
    if (col === 'done' && total > DONE_SHOWN) {
      const more = document.createElement('button');
      more.className = 'more'; more.dataset.more = '1';
      more.textContent = showAllDone ? 'SHOW RECENT ' + DONE_SHOWN : 'SHOW ALL ' + total;
      box.appendChild(more);
    }
    if (!list.length) box.insertAdjacentHTML('beforeend', '<div class="empty">NOTHING HERE</div>');
  }
  for (const id of Array.from(els.keys())) if (!keep.has(id)) { els.get(id).remove(); els.delete(id); sig.delete(id); }

  // FLIP, last + invert + play
  for (const t of shown) {
    const el = els.get(t.id);
    if (!el) continue;
    const before = first.get(t.id);
    const moved = lastStatus.has(t.id) && lastStatus.get(t.id) !== t.status;
    if (before) {
      el.style.transition = 'none';
      el.style.transform = '';
      const after = el.getBoundingClientRect();
      const dx = before.left - after.left, dy = before.top - after.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        el.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
        void el.offsetWidth;
        el.style.transition = 'transform 650ms cubic-bezier(.2, .8, .2, 1)';
        el.style.transform = '';
      } else el.style.transition = '';
    } else if (!quiet) {
      el.classList.remove('arrive'); void el.offsetWidth; el.classList.add('arrive');
    }
    if (moved) { el.classList.remove('landed'); void el.offsetWidth; el.classList.add('landed'); }
  }
  lastStatus.clear();
  for (const t of tasks) lastStatus.set(t.id, t.status);
  quiet = false;
}

async function setDeployed(id, on, input) {
  input.disabled = true;
  try {
    const res = await fetch('/tasks/' + encodeURIComponent(id), {
      method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deployed: on }),
    });
    if (res.status === 401) { location.href = '/hud/board'; return; }
    if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.error || ('HTTP ' + res.status)); }
    refresh();
  } catch (err) {
    input.checked = !on; input.disabled = false;
    toast('Could not update: ' + err.message);
  }
}

async function openDoc(id, label) {
  $('doc-t').textContent = label;
  $('doc-md').innerHTML = '<div class="empty">LOADING</div>';
  $('doc').classList.add('on');
  try {
    const res = await fetch('/artifacts/' + encodeURIComponent(id) + '/raw', { credentials: 'same-origin' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    $('doc-md').innerHTML = renderMarkdown(text); // escapes everything; no raw HTML gets through
  } catch (err) {
    $('doc-md').innerHTML = '<div class="empty">COULD NOT LOAD: ' + esc(err.message) + '</div>';
  }
}
// Felipe's X on a done card: it leaves the board until an agent moves it again.
async function dismiss(id, btn) {
  btn.disabled = true;
  const el = els.get(id);
  try {
    const res = await fetch('/tasks/' + encodeURIComponent(id), {
      method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: true }),
    });
    if (res.status === 401) { location.href = location.pathname + location.search; return; }
    if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.error || ('HTTP ' + res.status)); }
    if (el) el.classList.add('gone');
    setTimeout(refresh, 450);
  } catch (err) {
    btn.disabled = false;
    toast('Could not remove: ' + err.message);
  }
}

function closeDoc() { $('doc').classList.remove('on'); }

document.addEventListener('click', (e) => {
  const p = e.target.closest('[data-proj]');
  if (p) {
    project = p.dataset.proj; quiet = true;
    const u = new URL(location.href);
    if (project) u.searchParams.set('project', project); else u.searchParams.delete('project');
    history.replaceState(null, '', u.pathname + u.search);
    render(); return;
  }
  if (e.target.closest('[data-more]')) { showAllDone = !showAllDone; quiet = true; render(); return; }
  const d = e.target.closest('[data-doc]');
  if (d) { openDoc(d.dataset.doc, d.dataset.label); return; }
  const x = e.target.closest('[data-dismiss]');
  if (x) { dismiss(x.dataset.dismiss, x); return; }
  if (e.target.closest('#doc-x')) closeDoc();
});
document.addEventListener('change', (e) => {
  const i = e.target.closest('[data-dep]');
  if (i) setDeployed(i.dataset.dep, i.checked, i);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDoc(); });

let pending = null;
let seq = 0;
async function refresh() {
  const n = ++seq; // a slower, older response must not overwrite a newer one
  try {
    const res = await fetch('/tasks', { credentials: 'same-origin' });
    if (n !== seq) return;
    if (res.status === 401) { location.href = '/hud/board'; return; }
    if (!res.ok) throw new Error(String(res.status));
    const body = await res.json();
    if (n !== seq) return;
    tasks = body.tasks;
    render();
  } catch (_) { setLink(false, 'FETCH ERR'); }
}
function scheduleRefresh() { clearTimeout(pending); pending = setTimeout(refresh, 150); }
function setLink(on, label) { const l = $('link'); l.className = 'chip link ' + (on ? 'on' : 'off'); l.textContent = label; }

function connect() {
  const es = new EventSource('/events');
  es.onopen = () => { setLink(true, 'UPLINK LIVE'); scheduleRefresh(); };
  es.onerror = () => setLink(false, 'RECONNECTING');
  es.addEventListener('ping', (e) => { $('evt').textContent = e.data; });
  for (const t of ['task.created', 'task.updated', 'agent.registered', 'agent.updated', 'agent.ended', 'project.colored']) es.addEventListener(t, (e) => {
    try { $('evt').textContent = JSON.parse(e.data).id; } catch (_) {}
    if (t.indexOf('task.') === 0) { const b = $('brand'); b.classList.remove('glitch'); void b.offsetWidth; b.classList.add('glitch'); }
    scheduleRefresh();
  });
}

setInterval(() => { $('clock').innerHTML = digits(hms(new Date())); }, 1000);
$('clock').innerHTML = digits(hms(new Date()));
refresh().then(connect);
setInterval(() => { quiet = true; refresh(); }, 60000);
</script>
</body>
</html>`;
