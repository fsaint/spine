import { COLOR_JS } from './colors.js';

// Read-only, full-screen HUD for a wall display. Same data as the dashboard
// (/api/snapshot + /events), no controls. Client JS avoids backslashes and ${}
// so it can live inside this template literal unescaped.
/** Shared by /hud and /hud/todos so both read as one console. */
export const HUD_CSS = /* css */ `
  :root {
    --bg: #02050b; --panel: rgba(6, 18, 32, 0.72); --line: rgba(0, 240, 255, 0.22); --line-hi: rgba(0, 240, 255, 0.7);
    --cyan: #00f0ff; --mag: #ff2bd6; --amber: #ffb000; --green: #39ff88; --red: #ff3b5c;
    --ink: #d8f6ff; --dim: #5d7f95; --faint: #22394a;
    --display: 'Orbitron', ui-sans-serif, system-ui, sans-serif;
    --mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    background: var(--bg); color: var(--ink); font: 12px/1.45 var(--mono); overflow-x: hidden;
    background-image:
      radial-gradient(ellipse at 50% 40%, rgba(0, 140, 255, 0.10), transparent 60%),
      linear-gradient(rgba(0, 240, 255, 0.045) 1px, transparent 1px),
      linear-gradient(90deg, rgba(0, 240, 255, 0.045) 1px, transparent 1px);
    background-size: 100% 100%, 40px 40px, 40px 40px;
  }
  /* CRT scanlines + a slow sweeping band */
  body::before { content: ''; position: fixed; inset: 0; pointer-events: none; z-index: 50;
    background: repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0) 0 2px, rgba(0, 0, 0, 0.22) 3px); }
  body::after { content: ''; position: fixed; left: 0; right: 0; height: 22vh; top: -22vh; pointer-events: none; z-index: 51;
    background: linear-gradient(to bottom, transparent, rgba(0, 240, 255, 0.05), transparent); animation: sweep 7s linear infinite; }
  @keyframes sweep { to { top: 100vh; } }

  .hud { display: grid; gap: 12px; padding: 12px 16px 16px; min-height: 100vh;
    grid-template-columns: minmax(0, 1fr); grid-template-areas: 'top' 'kpi' 'wait' 'msgs' 'core' 'feed' 'roster' 'pipe' 'prog'; }
  @media (min-width: 1100px) {
    .hud { height: 100vh; overflow: hidden;
      grid-template-columns: minmax(300px, 1fr) minmax(420px, 1.35fr) minmax(300px, 1fr);
      grid-template-rows: auto auto minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 0.9fr);
      grid-template-areas: 'top top top' 'kpi kpi kpi' 'wait core msgs' 'roster core feed' 'pipe pipe prog'; }
  }

  /* ---------- panels ---------- */
  .panel { position: relative; background: var(--panel); border: 1px solid var(--line); min-width: 0; min-height: 0;
    display: flex; flex-direction: column; backdrop-filter: blur(3px);
    clip-path: polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 14px 100%, 0 calc(100% - 14px)); }
  .panel::before, .panel::after { content: ''; position: absolute; width: 14px; height: 14px; border: 2px solid var(--cyan); pointer-events: none; }
  .panel::before { top: -1px; left: -1px; border-right: 0; border-bottom: 0; }
  .panel::after { bottom: -1px; right: -1px; border-left: 0; border-top: 0; }
  .panel h2 { margin: 0; padding: 8px 12px 6px; font: 700 11px/1 var(--display); letter-spacing: 0.22em; color: var(--cyan);
    display: flex; align-items: center; gap: 8px; text-shadow: 0 0 8px rgba(0, 240, 255, 0.6); border-bottom: 1px solid var(--line); }
  .panel h2 .tag { margin-left: auto; font: 600 10px var(--mono); letter-spacing: 0.08em; color: var(--dim); text-shadow: none; }
  .panel h2::before { content: ''; width: 6px; height: 6px; background: var(--cyan); box-shadow: 0 0 8px var(--cyan); }
  .body { padding: 8px 12px; overflow: hidden; flex: 1; min-height: 0;
    -webkit-mask-image: linear-gradient(to bottom, #000 82%, transparent); mask-image: linear-gradient(to bottom, #000 82%, transparent); }
  .panel.flash { animation: flash 0.7s ease-out; }
  /* vertical ticker: lists taller than their panel roll in a seamless loop */
  .body.rolling { -webkit-mask-image: linear-gradient(to bottom, transparent, #000 10%, #000 88%, transparent);
    mask-image: linear-gradient(to bottom, transparent, #000 10%, #000 88%, transparent); }
  .roll { will-change: transform; }
  .roll-gap { height: 18px; border-top: 1px dashed var(--line); margin-top: 6px; }
  @keyframes flash { 0% { border-color: #fff; box-shadow: 0 0 24px rgba(0, 240, 255, 0.6) inset; } 100% { border-color: var(--line); box-shadow: none; } }
  .empty { color: var(--dim); letter-spacing: 0.12em; padding: 8px 0; }
  .empty::before { content: '// '; color: var(--faint); }

  /* ---------- top bar ---------- */
  .top { grid-area: top; display: flex; align-items: center; gap: 18px; flex-wrap: wrap; padding: 4px 2px; }
  .brand { font: 900 26px/1 var(--display); letter-spacing: 0.32em; color: #fff;
    text-shadow: 0 0 6px var(--cyan), 0 0 22px rgba(0, 240, 255, 0.7), 0 0 44px rgba(0, 140, 255, 0.5); position: relative; }
  .brand.glitch { animation: glitch 0.35s steps(2) 1; }
  @keyframes glitch { 0% { transform: translate(2px, 0); text-shadow: -3px 0 var(--mag), 3px 0 var(--cyan); }
    50% { transform: translate(-2px, 1px); text-shadow: 3px 0 var(--mag), -3px 0 var(--cyan); } 100% { transform: none; } }
  .sub { font: 600 10px var(--display); letter-spacing: 0.28em; color: var(--dim); }
  .top .spacer { flex: 1; }
  .chip { font: 600 10px var(--mono); letter-spacing: 0.14em; padding: 4px 10px; border: 1px solid var(--line); color: var(--dim); white-space: nowrap; }
  .chip b { color: var(--ink); font-weight: 600; }
  a.chip.nav { color: var(--cyan); border-color: var(--line-hi); text-decoration: none; }
  a.chip.nav:hover { background: rgba(0, 240, 255, 0.12); }
  a.kpi { color: inherit; text-decoration: none; cursor: pointer; }
  a.kpi:hover { border-color: var(--line-hi); }
  .kpi.alert.mag { animation: alert-mag 1.6s infinite; }
  @keyframes alert-mag { 50% { border-color: var(--mag); box-shadow: 0 0 22px rgba(255, 43, 214, 0.3) inset; } }
  .link.on { color: var(--green); border-color: rgba(57, 255, 136, 0.5); }
  .link.on::before { content: ''; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--green);
    box-shadow: 0 0 8px var(--green); margin-right: 7px; animation: blink 1.4s infinite; }
  .link.off { color: var(--amber); border-color: rgba(255, 176, 0, 0.5); }
  .ro { color: var(--mag); border-color: rgba(255, 43, 214, 0.45); }
  /* Orbitron has no tabular figures: each digit gets its own fixed-width cell so times don't jitter */
  .dg { display: inline-block; width: 0.8em; text-align: center; }
  .clock { font: 700 22px/1 var(--display); letter-spacing: 0.12em; color: var(--cyan); text-shadow: 0 0 10px rgba(0, 240, 255, 0.6); }
  @keyframes blink { 50% { opacity: 0.25; } }

  /* ---------- KPIs ---------- */
  .kpis { grid-area: kpi; display: grid; gap: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (min-width: 700px) { .kpis { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
  .kpi { padding: 10px 14px 12px; }
  .kpi .label { font: 600 9px var(--display); letter-spacing: 0.24em; color: var(--dim); }
  .kpi .val { font: 900 34px/1.1 var(--display); color: var(--cyan); text-shadow: 0 0 14px rgba(0, 240, 255, 0.55); font-variant-numeric: tabular-nums; }
  .kpi .bar { height: 3px; margin-top: 6px; background: var(--faint); overflow: hidden; }
  .kpi .bar i { display: block; height: 100%; width: 0; background: var(--cyan); box-shadow: 0 0 8px var(--cyan); transition: width 0.8s ease; }
  .kpi.amber .val { color: var(--amber); text-shadow: 0 0 14px rgba(255, 176, 0, 0.6); }
  .kpi.amber .bar i { background: var(--amber); box-shadow: 0 0 8px var(--amber); }
  .kpi.mag .val { color: var(--mag); text-shadow: 0 0 14px rgba(255, 43, 214, 0.55); }
  .kpi.mag .bar i { background: var(--mag); box-shadow: 0 0 8px var(--mag); }
  .kpi.green .val { color: var(--green); text-shadow: 0 0 14px rgba(57, 255, 136, 0.5); }
  .kpi.green .bar i { background: var(--green); box-shadow: 0 0 8px var(--green); }
  .kpi.alert { animation: alert 1.2s infinite; }
  @keyframes alert { 50% { border-color: var(--amber); box-shadow: 0 0 22px rgba(255, 176, 0, 0.35) inset; } }

  /* ---------- waiting ---------- */
  .wait { grid-area: wait; }
  .wait.hot { border-color: rgba(255, 176, 0, 0.6); }
  .wait.hot h2 { color: var(--amber); text-shadow: 0 0 8px rgba(255, 176, 0, 0.7); }
  .wait.hot h2::before { background: var(--amber); box-shadow: 0 0 8px var(--amber); animation: blink 0.8s infinite; }
  .w { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; padding: 7px 0 7px 10px; border-left: 2px solid var(--amber);
    margin-bottom: 6px; background: linear-gradient(90deg, rgba(255, 176, 0, 0.10), transparent 70%); }
  .loc { color: var(--cyan); font-size: 10px; font-weight: 400; letter-spacing: 0.08em; margin-left: 8px; text-decoration: none; opacity: 0.85; }
  a.loc:hover { text-decoration: underline; opacity: 1; }
  .w .n { font-weight: 600; color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .w .t { font: 700 15px var(--display); color: var(--amber); text-shadow: 0 0 8px rgba(255, 176, 0, 0.6); font-variant-numeric: tabular-nums; }
  .w.stale { border-left-color: var(--red); background: linear-gradient(90deg, rgba(255, 59, 92, 0.16), transparent 70%); }
  .w.stale .t { color: var(--red); text-shadow: 0 0 8px rgba(255, 59, 92, 0.7); }
  .w .x { display: none; grid-column: 1 / -1; font: 700 10px var(--mono); letter-spacing: 0.12em; color: var(--red); }
  .w.stale .x { display: block; }
  .w .r { grid-column: 1 / -1; color: var(--dim); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }

  /* ---------- roster ---------- */
  .roster { grid-area: roster; }
  .a { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto; gap: 0 8px; align-items: center; padding: 4px 0; border-bottom: 1px dashed var(--faint); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dim); }
  .dot.online { background: var(--green); box-shadow: 0 0 8px var(--green); }
  .dot.waiting { background: var(--amber); box-shadow: 0 0 10px var(--amber); animation: blink 1s infinite; }
  .dot.delegating { background: var(--cyan); box-shadow: 0 0 8px var(--cyan); }
  .a.paused { opacity: 0.4; }
  .dot.stale { background: var(--red); box-shadow: 0 0 10px var(--red); }
  .a .n { color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .a.tinted { padding-left: 8px; }
  .a .n small { color: var(--dim); font-size: 10px; margin-left: 6px; }
  .a .s { color: var(--dim); font-size: 10px; }
  .a .task { grid-column: 2 / -1; color: var(--dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* ---------- core (constellation) ---------- */
  .core { grid-area: core; min-height: 360px; }
  @media (max-width: 1099px) { .panel .body { max-height: 340px; } .core svg { height: auto; } }
  .core svg { width: 100%; height: 100%; display: block; flex: 1; min-height: 0; }
  .core .legend { display: flex; gap: 14px; padding: 6px 12px 8px; font-size: 10px; color: var(--dim); letter-spacing: 0.1em; flex-wrap: wrap; }
  .core .legend i { display: inline-block; width: 14px; height: 2px; vertical-align: middle; margin-right: 6px; }
  .flow { stroke-dasharray: 5 9; animation: flow 1.1s linear infinite; }
  @keyframes flow { to { stroke-dashoffset: -28; } }
  .spoke { stroke-dasharray: 2 6; animation: flow 3s linear infinite; }
  svg text { font-family: var(--mono); }

  /* ---------- feed ---------- */
  .feed { grid-area: feed; }
  .feed .body { font-size: 11px; }
  .ev { display: grid; grid-template-columns: auto auto minmax(0, 1fr); gap: 0 8px; padding: 2px 0; white-space: nowrap; }
  .ev.new { animation: evin 0.9s ease-out; }
  @keyframes evin { 0% { background: rgba(0, 240, 255, 0.35); transform: translateX(-8px); opacity: 0; } 30% { opacity: 1; } 100% { background: transparent; transform: none; } }
  .ev .ts { color: var(--faint); }
  .ev .ty { font-weight: 600; letter-spacing: 0.06em; }
  .ev .tx { color: var(--ink); overflow: hidden; text-overflow: ellipsis; }
  .ty.c { color: var(--cyan); } .ty.g { color: var(--green); } .ty.a { color: var(--amber); } .ty.m { color: var(--mag); } .ty.d { color: var(--dim); } .ty.r { color: var(--red); }
  .cursor::after { content: '_'; color: var(--cyan); animation: blink 1s steps(1) infinite; }

  /* ---------- message traffic ---------- */
  .msgs { grid-area: msgs; }
  .mg { padding: 6px 0 6px 10px; margin-bottom: 6px; border-left: 2px solid var(--green); }
  .mg.unread { border-left-color: var(--amber); background: linear-gradient(90deg, rgba(255, 176, 0, 0.08), transparent 70%); }
  .mg .hd { display: flex; gap: 6px; align-items: baseline; white-space: nowrap; overflow: hidden; }
  .mg .rt { color: #fff; overflow: hidden; text-overflow: ellipsis; }
  .mg .rt i { font-style: normal; color: var(--mag); padding: 0 4px; }
  .mg .k { font: 700 9px var(--display); letter-spacing: 0.16em; color: var(--dim); }
  .mg .st { margin-left: auto; font: 700 9px var(--display); letter-spacing: 0.14em; color: var(--green); }
  .mg.unread .st { color: var(--amber); animation: blink 1s infinite; }
  .mg .tx { color: var(--ink); overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .mg .rc { color: var(--dim); font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* ---------- pipeline ---------- */
  .pipe { grid-area: pipe; }
  .lanes { display: grid; gap: 10px; grid-template-columns: repeat(2, minmax(0, 1fr)); height: 100%; }
  @media (min-width: 700px) { .lanes { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  .lane { min-width: 0; display: flex; flex-direction: column; gap: 5px; }
  .lane h3 { margin: 0 0 2px; font: 700 10px var(--display); letter-spacing: 0.2em; display: flex; justify-content: space-between; padding-bottom: 4px; border-bottom: 2px solid currentColor; }
  .lane.proposed { color: var(--amber); } .lane.accepted { color: var(--mag); } .lane.in_progress { color: var(--cyan); } .lane.done { color: var(--green); }
  .card { border: 1px solid var(--faint); border-left: 2px solid currentColor; padding: 4px 7px; background: rgba(0, 0, 0, 0.25); }
  .card .what { color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card .route { color: var(--dim); font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* ---------- progress ---------- */
  .prog { grid-area: prog; }
  .p { padding: 4px 0; border-bottom: 1px dashed var(--faint); }
  .p .h { color: var(--dim); font-size: 10px; letter-spacing: 0.06em; }
  .p .h b { color: var(--cyan); font-weight: 600; }
  .p .m { color: var(--ink); overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation: none !important; transition: none !important; }
    .body.rolling { overflow-y: auto; }
  }
`;

export const HUD_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Spine HUD</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;700;900&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
<style>
${HUD_CSS}</style>
</head>
<body>
<div class="hud">
  <header class="top">
    <div><div class="brand" id="brand">SPINE</div><div class="sub">AGENT COORDINATION GRID</div></div>
    <div class="spacer"></div>
    <a class="chip nav" href="/hud/todos">TODOS ▸</a>
    <a class="chip nav" href="/hud/board">BOARD ▸</a>
    <span class="chip ro">READ&#8209;ONLY</span>
    <span class="chip">HOST <b id="host"></b></span>
    <span class="chip">EVT <b id="evt">0</b></span>
    <span class="chip link" id="link">LINKING</span>
    <span class="clock" id="clock">--:--:--</span>
  </header>

  <section class="kpis">
    <div class="panel kpi green" id="k-live"><div class="label">AGENTS LIVE</div><div class="val">0</div><div class="bar"><i></i></div></div>
    <div class="panel kpi amber" id="k-wait"><div class="label">WAITING ON YOU</div><div class="val">0</div><div class="bar"><i></i></div></div>
    <div class="panel kpi mag" id="k-req"><div class="label">OPEN REQUESTS</div><div class="val">0</div><div class="bar"><i></i></div></div>
    <a class="panel kpi mag" id="k-todo" href="/hud/todos" title="Open your TODOs"><div class="label">TODOS FOR YOU ▸</div><div class="val">0</div><div class="bar"><i></i></div></a>
    <div class="panel kpi amber" id="k-unread"><div class="label">UNREAD MESSAGES</div><div class="val">0</div><div class="bar"><i></i></div></div>
    <div class="panel kpi green" id="k-done"><div class="label">DONE · 24H</div><div class="val">0</div><div class="bar"><i></i></div></div>
  </section>

  <section class="panel wait" id="wait"><h2>WAITING ON OPERATOR <span class="tag" id="wait-tag"></span></h2><div class="body" id="wait-list"></div></section>
  <section class="panel roster" id="roster"><h2>AGENT ROSTER <span class="tag" id="roster-tag"></span></h2><div class="body" id="roster-list"></div></section>

  <section class="panel core" id="core">
    <h2>CONSTELLATION <span class="tag">PROJECTS · AGENTS · REQUEST LINKS</span></h2>
    <svg id="sky" viewBox="0 0 600 600" preserveAspectRatio="xMidYMid meet" aria-label="Projects and agents">
      <defs>
        <radialGradient id="g-core"><stop offset="0" stop-color="#00f0ff" stop-opacity="0.55"/><stop offset="1" stop-color="#00f0ff" stop-opacity="0"/></radialGradient>
        <linearGradient id="g-sweep" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#00f0ff" stop-opacity="0"/><stop offset="1" stop-color="#00f0ff" stop-opacity="0.22"/></linearGradient>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      </defs>
      <g id="frame"></g>
      <g id="graph"></g>
      <g id="fx"></g>
    </svg>
    <div class="legend"><span><i style="background:#39ff88"></i>ONLINE</span><span><i style="background:#ffb000"></i>WAITING · PROPOSED</span><span><i style="background:#ff3b5c"></i>WAITING 2H+</span><span><i style="background:#ff2bd6"></i>CLAIMED REQUEST</span><span><i style="background:#5d7f95"></i>PAUSED</span></div>
  </section>

  <section class="panel msgs" id="msgs"><h2>MESSAGE TRAFFIC <span class="tag" id="msgs-tag"></span></h2><div class="body" id="msgs-list"></div></section>
  <section class="panel feed" id="feed"><h2>EVENT STREAM <span class="tag cursor">LIVE</span></h2><div class="body" id="feed-list"></div></section>
  <section class="panel pipe" id="pipe"><h2>REQUEST PIPELINE <span class="tag">PROPOSALS NEED YOUR GO</span></h2><div class="body"><div class="lanes" id="lanes"></div></div></section>
  <section class="panel prog" id="prog"><h2>PROGRESS LOG</h2><div class="body" id="prog-list"></div></section>
</div>
<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const hms = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
const ago = (iso) => {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return Math.floor(s) + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
};
const digits = (s) => String(s).replace(/[0-9]/g, (d) => '<span class="dg">' + d + '</span>');
const elapsed = (iso) => {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return (h ? h + ':' + pad(m) : m) + ':' + pad(s % 60);
};
// Waiting counts against work hours only: Mon-Fri 09:15-14:45, local time.
// Past STALE_MS of that, the session should be closed or worked.
const WORK_START = 9 * 60 + 15, WORK_END = 14 * 60 + 45, STALE_MS = 2 * 3600 * 1000;
function workMs(iso, now) {
  const from = new Date(iso).getTime(), to = now || Date.now();
  if (!(from < to)) return 0;
  let total = 0;
  const day = new Date(from); day.setHours(0, 0, 0, 0);
  for (; day.getTime() < to; day.setDate(day.getDate() + 1)) {
    const dow = day.getDay();
    if (dow === 0 || dow === 6) continue;
    const a = new Date(day); a.setHours(0, WORK_START, 0, 0);
    const b = new Date(day); b.setHours(0, WORK_END, 0, 0);
    total += Math.max(0, Math.min(to, b.getTime()) - Math.max(from, a.getTime()));
  }
  return total;
}
// Paused with /spine:pause: gray, and not waiting on anyone, until the project is active again.
const isPaused = (pid) => !!(state && state.projects.some((p) => p.id === pid && p.paused_at));
const isStale = (a) => a.status === 'waiting' && !isPaused(a.project_id) && !!a.waiting_since && workMs(a.waiting_since) >= STALE_MS;
const OPEN = ['proposed', 'accepted', 'in_progress'];
// Terminal app and tab, e.g. WARP · TAB 4. Warp's link focuses the tab, on the Mac it runs on.
function loc(a) {
  if (!a.terminal_app) return '';
  const label = esc((a.terminal_app + (a.terminal_tab ? ' · ' + a.terminal_tab : '')).toUpperCase());
  return a.terminal_url && a.terminal_url.indexOf('warp://') === 0
    ? '<a class="loc" href="' + esc(a.terminal_url) + '" title="Focus this tab in Warp">' + label + '</a>'
    : '<span class="loc">' + label + '</span>';
}
let state = null;
${COLOR_JS}
// Colored projects (/color in Claude Code) are the important ones: first in every list, at the top of the sky.
const colorFirst = (pid) => (projColor(pid) ? 0 : 1);
const stripe = (pid) => (projColor(pid) ? ' style="border-left-color:' + projColor(pid) + '; box-shadow: inset 3px 0 0 ' + projColor(pid) + '"' : '');
let positions = new Map();

$('host').textContent = location.host.toUpperCase();

function agentName(id) {
  const a = state && (state.agents.find((x) => x.id === id) || (state.directory || []).find((x) => x.id === id));
  return a ? (a.session_name || a.project_name || projectName(a.project_id)) : String(id || '').slice(0, 8);
}
// Requests and replies as one stream, newest first; read = someone other than the author has it.
function messages() {
  const out = [];
  for (const r of state.requests) {
    out.push({ kind: 'REQ', at: r.created_at, from: r.from_agent, to: r.to_agent ? agentName(r.to_agent) : projectName(r.to_project) + '/*',
      text: r.what + (r.why ? ' · ' + r.why : ''), reads: (r.reads || []).filter((x) => x.agent_id !== r.from_agent) });
    for (const s of r.responses) {
      out.push({ kind: 'RE', at: s.created_at, from: s.from_agent, to: s.from_agent === r.from_agent ? (r.to_agent ? agentName(r.to_agent) : projectName(r.to_project)) : agentName(r.from_agent),
        text: s.body, reads: (s.reads || []).filter((x) => x.agent_id !== s.from_agent) });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
function projectName(id) {
  const p = state && state.projects.find((x) => x.id === id);
  return p ? p.display_name : String(id || '').slice(0, 10);
}
function flash(id) {
  const el = $(id);
  if (!el) return;
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}

// ---------- KPIs: tweened counters ----------
const shown = {};
function kpi(id, value, max) {
  const el = $(id), val = el.querySelector('.val');
  const from = shown[id] == null ? 0 : shown[id];
  if (from !== value) flash(id);
  shown[id] = value;
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3);
    val.textContent = Math.round(from + (value - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  el.querySelector('.bar i').style.width = (max ? Math.min(100, (value / max) * 100) : 0) + '%';
}

// ---------- constellation ----------
const C = 300;
const SWEEP_S = 9; // one radar turn; labels light up when the beam crosses them
function drawFrame() {
  let s = '<circle cx="300" cy="300" r="282" fill="none" stroke="#00f0ff" stroke-opacity="0.10"/>' +
    '<circle cx="300" cy="300" r="200" fill="none" stroke="#00f0ff" stroke-opacity="0.16" stroke-dasharray="1 5"/>' +
    '<circle cx="300" cy="300" r="120" fill="none" stroke="#00f0ff" stroke-opacity="0.08"/>';
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2, r1 = i % 6 ? 276 : 268;
    s += '<line x1="' + (C + Math.cos(a) * r1) + '" y1="' + (C + Math.sin(a) * r1) + '" x2="' + (C + Math.cos(a) * 282) + '" y2="' + (C + Math.sin(a) * 282) + '" stroke="#00f0ff" stroke-opacity="' + (i % 6 ? 0.18 : 0.5) + '"/>';
  }
  // radar sweep
  s += '<g><path d="M300 300 L582 300 A282 282 0 0 0 541 154 Z" fill="url(#g-sweep)"/>' +
    '<animateTransform attributeName="transform" type="rotate" from="0 300 300" to="360 300 300" dur="' + SWEEP_S + 's" repeatCount="indefinite"/></g>';
  // core
  s += '<circle cx="300" cy="300" r="70" fill="url(#g-core)"/>' +
    '<g><circle cx="300" cy="300" r="44" fill="none" stroke="#00f0ff" stroke-width="1.5" stroke-dasharray="18 10" filter="url(#glow)"/>' +
    '<animateTransform attributeName="transform" type="rotate" from="0 300 300" to="360 300 300" dur="14s" repeatCount="indefinite"/></g>' +
    '<g><circle cx="300" cy="300" r="54" fill="none" stroke="#ff2bd6" stroke-opacity="0.6" stroke-dasharray="3 7"/>' +
    '<animateTransform attributeName="transform" type="rotate" from="360 300 300" to="0 300 300" dur="22s" repeatCount="indefinite"/></g>' +
    '<polygon points="300,272 324,286 324,314 300,328 276,314 276,286" fill="rgba(0,240,255,0.08)" stroke="#00f0ff" stroke-width="1.2"/>' +
    '<text x="300" y="304" text-anchor="middle" font-size="11" font-weight="600" fill="#fff" letter-spacing="2">SPINE</text>';
  $('frame').innerHTML = s;
}

// On the desktop grid the panel is wider than tall: widen the viewBox to fill it, so
// side nodes have room for session names. Returns the half-width in SVG units.
const wide = matchMedia('(min-width: 1100px)');
function skyBox() {
  const svg = $('sky'), w = svg.clientWidth, h = svg.clientHeight;
  const W = wide.matches && w && h ? Math.max(600, Math.min(1400, (600 * w) / h)) : 600;
  svg.setAttribute('viewBox', (C - W / 2) + ' 0 ' + W + ' 600');
  return W / 2;
}
const RED = '#ff3b5c', AMBER = '#ffb000';
const dotColor = (a) => isPaused(a.project_id) ? '#5d7f95' : isStale(a) ? RED : a.status === 'waiting' ? AMBER : a.status === 'delegating' ? '#00f0ff' : a.status === 'online' ? '#39ff88' : '#5d7f95';

function drawGraph() {
  const hw = skyBox();
  const open = state.requests.filter((r) => OPEN.includes(r.status));
  const agentsBy = new Map();
  for (const a of state.agents) {
    if (!agentsBy.has(a.project_id)) agentsBy.set(a.project_id, []);
    agentsBy.get(a.project_id).push(a);
  }
  const ids = [...agentsBy.keys()];
  for (const r of open) {
    const fromA = state.agents.find((a) => a.id === r.from_agent);
    for (const pid of [r.to_project, fromA && fromA.project_id]) if (pid && !ids.includes(pid)) ids.push(pid);
  }
  ids.sort((x, y) => colorFirst(x) - colorFirst(y));
  const shownIds = ids.slice(0, 14);
  const n = shownIds.length, R = n <= 1 ? 0 : n <= 4 ? 170 : 200;
  positions = new Map();
  shownIds.forEach((pid, i) => {
    const a = -Math.PI / 2 + (i / Math.max(1, n)) * Math.PI * 2;
    positions.set(pid, { x: n === 1 ? C : C + Math.cos(a) * R, y: n === 1 ? C - 170 : C + Math.sin(a) * R, a: a });
  });

  let s = '';
  for (const [pid, p] of positions) {
    s += '<line class="spoke" x1="300" y1="300" x2="' + p.x + '" y2="' + p.y + '" stroke="#00f0ff" stroke-opacity="0.35"/>';
  }
  // request links between projects
  for (const r of open) {
    const fromA = state.agents.find((a) => a.id === r.from_agent);
    const p1 = fromA && positions.get(fromA.project_id), p2 = positions.get(r.to_project);
    if (!p1 || !p2) continue;
    const col = r.status === 'proposed' ? '#ffb000' : '#ff2bd6';
    let d;
    if (p1 === p2) {
      const ox = Math.cos(p1.a) * 70, oy = Math.sin(p1.a) * 70;
      d = 'M' + p1.x + ' ' + p1.y + ' C' + (p1.x + ox - oy * 0.6) + ' ' + (p1.y + oy + ox * 0.6) + ' ' + (p1.x + ox + oy * 0.6) + ' ' + (p1.y + oy - ox * 0.6) + ' ' + p1.x + ' ' + p1.y;
    } else {
      const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
      d = 'M' + p1.x + ' ' + p1.y + ' Q' + (mx + (C - mx) * 0.55) + ' ' + (my + (C - my) * 0.55) + ' ' + p2.x + ' ' + p2.y;
    }
    s += '<path class="flow" d="' + d + '" fill="none" stroke="' + col + '" stroke-width="1.6" filter="url(#glow)"><title>' + esc(r.what) + '</title></path>';
  }
  // project nodes with orbiting agents
  for (const [pid, p] of positions) {
    const agents = agentsBy.get(pid) || [];
    const paused = isPaused(pid);
    const waiting = !paused && agents.some((a) => a.status === 'waiting'), stale = agents.some(isStale);
    const hot = stale ? RED : AMBER;
    const tint = projColor(pid);
    const col = paused ? '#5d7f95' : waiting ? hot : tint || (agents.length ? '#00f0ff' : '#5d7f95');
    s += '<g transform="translate(' + p.x + ' ' + p.y + ')">';
    if (waiting) s += '<circle r="16" fill="none" stroke="' + hot + '"><animate attributeName="r" values="16;34" dur="1.6s" repeatCount="indefinite"/><animate attributeName="opacity" values="0.9;0" dur="1.6s" repeatCount="indefinite"/></circle>';
    s += '<circle r="30" fill="none" stroke="' + col + '" stroke-opacity="0.25" stroke-dasharray="2 4"/>';
    if (tint && !paused) s += '<circle r="22" fill="none" stroke="' + tint + '" stroke-width="2" stroke-opacity="0.85" filter="url(#glow)"/>';
    s += '<rect x="-9" y="-9" width="18" height="18" transform="rotate(45)" fill="rgba(0,10,20,0.9)" stroke="' + col + '" stroke-width="1.5" filter="url(#glow)"/>';
    s += '<text y="3.5" text-anchor="middle" font-size="9" font-weight="600" fill="' + col + '">' + agents.length + '</text>';
    if (agents.length) {
      // orbit phase from the wall clock so re-renders don't make the dots jump
      const dur = 24 + (pid.length % 5) * 4, ph = ((Date.now() / 1000) % dur) / dur * 360;
      s += '<g><animateTransform attributeName="transform" type="rotate" from="' + ph + '" to="' + (ph + 360) + '" dur="' + dur + 's" repeatCount="indefinite"/>';
      agents.forEach((a, j) => {
        const t = (j / agents.length) * Math.PI * 2, ac = dotColor(a);
        s += '<circle cx="' + (Math.cos(t) * 30) + '" cy="' + (Math.sin(t) * 30) + '" r="' + (a.status === 'waiting' ? 4.5 : 3.5) + '" fill="' + ac + '" filter="url(#glow)"><title>' + esc((a.session_name || a.id.slice(0, 8)) + ' · ' + a.status) + '</title></circle>';
      });
      s += '</g>';
    }
    // Session names beside nodes left or right of center, when the panel leaves room.
    const side = n === 1 ? 1 : p.x > C + 40 ? 1 : p.x < C - 40 ? -1 : 0;
    const room = side > 0 ? C + hw - 8 - (p.x + 48) : side < 0 ? p.x - 48 - (C - hw + 8) : 0;
    const fit = Math.floor(room / 7.4);
    if (side && fit >= 8 && agents.length) {
      const rank = (a) => isStale(a) ? 0 : a.status === 'waiting' ? 1 : a.status === 'delegating' || a.status === 'online' ? 2 : 3;
      const list = agents.slice().sort((x, y) => rank(x) - rank(y));
      const shown = list.slice(0, list.length > 6 ? 5 : 6), more = list.length - shown.length;
      const lines = shown.length + (more ? 1 : 0), y0 = -((lines - 1) * 16) / 2;
      // Like a radar blip: the beam's leading edge sits at angle 0 at t=0 and turns clockwise, so it
      // crosses this node at (angle / 360) of a turn. SMIL begin times share the sweep's clock.
      const deg = ((Math.atan2(p.y - C, p.x - C) * 180) / Math.PI + 360) % 360;
      s += matchMedia('(prefers-reduced-motion: reduce)').matches ? '<g>' : '<g opacity="0"><animate attributeName="opacity" values="1;0.6;0;0" keyTimes="0;0.3;0.8;1" dur="' +
        SWEEP_S + 's" begin="' + ((deg / 360) * SWEEP_S).toFixed(2) + 's" repeatCount="indefinite"/>';
      shown.forEach((a, k) => {
        const name = a.session_name || a.id.slice(0, 8), txt = name.length > fit ? name.slice(0, fit - 1) + '…' : name, y = y0 + k * 16;
        s += '<circle cx="' + side * 42 + '" cy="' + y + '" r="2.6" fill="' + dotColor(a) + '"/>' +
          '<text x="' + side * 48 + '" y="' + (y + 4) + '" text-anchor="' + (side > 0 ? 'start' : 'end') + '" font-size="12" fill="' +
          (paused ? '#5d7f95' : isStale(a) ? RED : a.status === 'waiting' ? AMBER : '#d8f6ff') + '">' + esc(txt) + '</text>';
      });
      if (more) s += '<text x="' + side * 48 + '" y="' + (y0 + shown.length * 16 + 4) + '" text-anchor="' + (side > 0 ? 'start' : 'end') + '" font-size="9" fill="#5d7f95" letter-spacing="1">+' + more + ' MORE</text>';
      s += '</g>';
    }
    const below = p.y >= C - 1, lx = 0, ly = below ? 50 : -42;
    // the project's name opens its task board
    s += '<a href="/hud/board?project=' + encodeURIComponent((state.projects.find((x) => x.id === pid) || {}).key || '') + '"><title>Task board</title>' +
      '<text x="' + lx + '" y="' + ly + '" text-anchor="middle" font-size="11" font-weight="600" style="cursor:pointer" fill="' + (paused ? '#5d7f95' : tint || '#d8f6ff') + '">' + esc(projectName(pid).slice(0, 26)) + (paused ? ' · PAUSED' : '') + '</text></a>';
    s += '</g>';
  }
  if (!positions.size) s += '<text x="300" y="380" text-anchor="middle" font-size="11" fill="#5d7f95" letter-spacing="3">NO LIVE AGENTS</text>';
  $('graph').innerHTML = s;
}

function pulse(pid, color) {
  const p = (pid && positions.get(pid)) || { x: C, y: C };
  const ns = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(ns, 'g');
  g.innerHTML = '<circle cx="' + p.x + '" cy="' + p.y + '" r="10" fill="none" stroke="' + color + '" stroke-width="2">' +
    '<animate attributeName="r" from="10" to="70" dur="1.4s" fill="freeze"/><animate attributeName="opacity" from="1" to="0" dur="1.4s" fill="freeze"/></circle>' +
    '<line x1="300" y1="300" x2="' + p.x + '" y2="' + p.y + '" stroke="' + color + '" stroke-width="2"><animate attributeName="opacity" from="0.9" to="0" dur="0.9s" fill="freeze"/></line>';
  $('fx').appendChild(g);
  setTimeout(() => g.remove(), 1500);
}

// ---------- ticker ----------
// A list taller than its panel is rendered twice and scrolled upward forever;
// the offset survives re-renders so live updates don't jump it back to the top.
const ROLL_PX_PER_SEC = 16;
const rolls = {};
const still = matchMedia('(prefers-reduced-motion: reduce)');
function roll(id, html) {
  const el = $(id);
  const r = rolls[id] || (rolls[id] = { el, off: 0, cycle: 0, hover: false });
  if (!r.bound) {
    r.bound = true;
    el.addEventListener('mouseenter', () => { r.hover = true; });
    el.addEventListener('mouseleave', () => { r.hover = false; });
  }
  el.innerHTML = '<div class="roll">' + html + '</div>';
  const inner = el.firstChild;
  const fits = inner.offsetHeight <= el.clientHeight;
  el.classList.toggle('rolling', !fits);
  if (fits || still.matches) { r.cycle = 0; r.off = 0; return; }
  inner.innerHTML = html + '<div class="roll-gap"></div>';
  r.cycle = inner.offsetHeight;
  inner.innerHTML += html;
  r.off = r.off % r.cycle;
  inner.style.transform = 'translateY(' + (-r.off) + 'px)';
}
let rollLast = 0;
function rollStep(t) {
  const dt = rollLast ? Math.min(t - rollLast, 100) / 1000 : 0;
  rollLast = t;
  for (const id in rolls) {
    const r = rolls[id];
    if (!r.cycle || r.hover) continue;
    r.off = (r.off + ROLL_PX_PER_SEC * dt) % r.cycle;
    if (r.el.firstChild) r.el.firstChild.style.transform = 'translateY(' + (-r.off) + 'px)';
  }
  requestAnimationFrame(rollStep);
}
requestAnimationFrame(rollStep);
addEventListener('resize', () => state && render());

// ---------- panels ----------
function render() {
  const live = state.agents.filter((a) => a.status !== 'offline');
  const waiting = live.filter((a) => a.status === 'waiting' && !isPaused(a.project_id))
    .sort((a, b) => (colorFirst(a.project_id) - colorFirst(b.project_id)) || (a.waiting_since || '').localeCompare(b.waiting_since || ''));
  const open = state.requests.filter((r) => OPEN.includes(r.status));
  const dayAgo = Date.now() - 86400000;
  const done24 = state.requests.filter((r) => r.status === 'done' && new Date(r.updated_at).getTime() > dayAgo);

  kpi('k-live', live.length, Math.max(8, live.length));
  kpi('k-wait', waiting.length, Math.max(1, live.length));
  kpi('k-req', open.length, Math.max(10, open.length));
  const todos = state.todos || [];
  kpi('k-todo', todos.length, Math.max(1, todos.length + (state.todos_done_24h || 0)));
  $('k-todo').classList.toggle('alert', todos.length > 0);
  const msgs = messages();
  const unread = msgs.filter((m) => !m.reads.length);
  kpi('k-unread', unread.length, Math.max(1, msgs.length));
  $('k-unread').classList.toggle('alert', unread.length > 0);
  $('msgs-tag').textContent = msgs.length + ' MSGS · ' + unread.length + ' UNREAD';
  $('msgs-list').innerHTML = msgs.length ? msgs.slice(0, 30).map((m) =>
    '<div class="mg' + (m.reads.length ? '' : ' unread') + '"><div class="hd"><span class="k">' + m.kind + '</span><span class="rt">' + esc(agentName(m.from)) + '<i>→</i>' + esc(m.to) + '</span>' +
    '<span class="st">' + (m.reads.length ? 'READ' : 'UNREAD') + '</span></div><div class="tx">' + esc(m.text) + '</div>' +
    '<div class="rc">' + ago(m.at) + ' ago' + (m.reads.length ? ' · read by ' + esc(m.reads.map((x) => agentName(x.agent_id)).join(', ')) + ' ' + ago(m.reads[0].read_at) + ' ago via ' + esc(m.reads[0].via) : ' · awaiting delivery') + '</div></div>').join('')
    : '<div class="empty">NO MESSAGES</div>';
  kpi('k-done', done24.length, Math.max(1, done24.length + open.length));
  $('k-wait').classList.toggle('alert', waiting.length > 0);
  $('evt').textContent = state.cursor;

  $('wait').classList.toggle('hot', waiting.length > 0);
  const stale = waiting.filter(isStale).length;
  $('wait-tag').textContent = waiting.length ? waiting.length + ' BLOCKED' + (stale ? ' · ' + stale + ' STALE' : '') : 'ALL CLEAR';
  roll('wait-list', waiting.length ? waiting.map((a) =>
    '<div class="w' + (isStale(a) ? ' stale' : '') + '"' + (projColor(a.project_id) ? ' style="border-left-color:' + projColor(a.project_id) + '"' : '') + '><span class="n">' + esc(a.session_name || a.id.slice(0, 8)) + loc(a) + '</span><span class="t" data-since="' + esc(a.waiting_since) + '">' + (a.waiting_since ? digits(elapsed(a.waiting_since)) : '') + '</span>' +
    '<span class="x">OVER 2H OF WORK TIME · CLOSE IT OR WORK IT</span>' +
    '<span class="r">' + esc(a.project_name) + ' · ' + esc(a.waiting_reason || 'awaiting input') + '</span></div>').join('')
    : '<div class="empty">NO AGENT IS BLOCKED ON YOU</div>');

  const order = { waiting: 0, delegating: 1, online: 1, idle: 2, offline: 3 };
  const rank = (a) => isPaused(a.project_id) ? 4 : order[a.status];
  const roster = live.slice().sort((a, b) => (colorFirst(a.project_id) - colorFirst(b.project_id)) || (rank(a) - rank(b)) || a.project_name.localeCompare(b.project_name));
  $('roster-tag').textContent = roster.length + ' SESSIONS' + (state.hidden ? ' · ' + state.hidden + ' HEADLESS HIDDEN' : '');
  roll('roster-list', roster.length ? roster.map((a) =>
    '<div class="a' + (isPaused(a.project_id) ? ' paused' : '') + (projColor(a.project_id) ? ' tinted' : '') + '"' + stripe(a.project_id) + '><span class="dot ' + (isPaused(a.project_id) ? 'paused' : a.status) + (isStale(a) ? ' stale' : '') + '"></span><span class="n">' + esc(a.session_name || a.id.slice(0, 8)) + loc(a) + '<small>' + esc(a.host) + '</small></span><span class="s">' + ago(a.last_seen) + '</span>' +
    '<span class="task">' + esc(a.status === 'delegating' ? a.waiting_reason : a.current_task || a.last_progress || a.project_key) + '</span></div>').join('')
    : '<div class="empty">NO LIVE SESSIONS</div>');

  const lanes = [['proposed', 'PROPOSED'], ['accepted', 'ACCEPTED'], ['in_progress', 'IN PROGRESS'], ['done', 'DONE 24H']];
  $('lanes').innerHTML = lanes.map(([k, label]) => {
    const rs = k === 'done' ? done24 : open.filter((r) => r.status === k);
    return '<div class="lane ' + k + '"><h3><span>' + label + '</span><span>' + rs.length + '</span></h3>' +
      (rs.length ? rs.slice(0, 5).map((r) => '<div class="card"><div class="what">' + esc(r.what) + '</div><div class="route">' +
        esc(agentName(r.from_agent)) + ' → ' + esc(r.to_agent ? agentName(r.to_agent) : projectName(r.to_project)) + ' · ' + ago(r.created_at) + '</div></div>').join('')
        : '<div class="empty">EMPTY</div>') + '</div>';
  }).join('');

  const prog = state.progress.filter((p) => !headlessIds.has(p.agent_id));
  $('prog-list').innerHTML = prog.length ? prog.map((p) =>
    '<div class="p"><div class="h"><b>' + esc(projectName(p.project_id)) + '</b> · ' + esc(p.session_name || '') + ' · ' + ago(p.created_at) + '</div><div class="m">' + esc(p.message) + '</div></div>').join('')
    : '<div class="empty">NO PROGRESS REPORTED</div>';

  drawGraph();
}

// ---------- event stream ----------
const TYPES = {
  'agent.registered': ['ONLINE', 'g', '#39ff88'], 'agent.updated': ['UPDATE', 'c', '#00f0ff'], 'agent.ended': ['OFFLINE', 'd', '#5d7f95'],
  'progress': ['PROGRESS', 'c', '#00f0ff'], 'request.created': ['REQUEST', 'a', '#ffb000'], 'request.updated': ['STATUS', 'm', '#ff2bd6'],
  'request.released': ['RELEASED', 'r', '#ff3b5c'], 'response.created': ['RESPONSE', 'm', '#ff2bd6'], 'artifact.created': ['ARTIFACT', 'g', '#39ff88'],
  'project.created': ['PROJECT', 'c', '#00f0ff'], 'message.read': ['READ', 'g', '#39ff88'], 'agent.renamed': ['RENAME', 'c', '#00f0ff'],
  'project.paused': ['PAUSED', 'd', '#5d7f95'], 'project.resumed': ['RESUMED', 'c', '#00f0ff'], 'project.colored': ['COLOR', 'm', '#ff2bd6'],
  'todo.created': ['TODO', 'm', '#ff2bd6'], 'todo.updated': ['TODO', 'g', '#39ff88'], 'agent.moved': ['TERMINAL', 'd', '#5d7f95'],
};
function describe(ev) {
  const p = ev.payload || {}, who = ev.agent_id ? agentName(ev.agent_id) : '';
  switch (ev.type) {
    case 'agent.registered': return who + ' @ ' + (p.host || '') + (p.branch ? ' [' + p.branch + ']' : '');
    case 'agent.updated':
      if ('waiting' in p) return who + (p.waiting ? ' WAITING: ' + p.waiting : ' resumed');
      if ('delegating' in p) return who + (p.delegating ? ' delegated: ' + p.delegating : ' resumed');
      if ('current_task' in p) return who + ' task: ' + (p.current_task || 'cleared');
      return who;
    case 'agent.moved': return who + ' in ' + (p.app || '') + (p.tab ? ' · ' + p.tab : '');
    case 'agent.ended': return who + (p.released ? ' · released ' + p.released : '');
    case 'progress': return who + ': ' + (p.message || '');
    case 'request.created': return who + ' → ' + (p.to_agent ? agentName(p.to_agent) : projectName(ev.project_id));
    case 'request.updated': return who + ' ' + (p.from || '') + ' → ' + (p.status || '');
    case 'request.released': return 'back to ' + projectName(ev.project_id);
    case 'response.created': return who + ' replied';
    case 'artifact.created': return who + ' stored ' + (p.name || '');
    case 'project.created': return p.key || '';
    case 'project.paused': return projectName(ev.project_id) + (who ? ' by ' + who : '');
    case 'project.colored': return projectName(ev.project_id) + ' · ' + (p.color || 'no color') + (who ? ' by ' + who : '');
    case 'project.resumed': return projectName(ev.project_id) + (who ? ' · ' + who + ' is active' : '');
    case 'todo.created': return who + ' asks you: ' + (p.title || '');
    case 'todo.updated': return (p.by === 'human' ? 'you' : who) + ' ' + (p.status === 'done' ? 'completed' : p.status === 'open' ? 'reopened' : p.status) + ' a TODO';
    case 'agent.renamed': return (p.from || '?') + ' is now ' + (p.to || '');
    case 'message.read': return who + ' read ' + ((p.ids || []).length) + ' ' + (p.kind || 'message') + ((p.ids || []).length === 1 ? '' : 's') + ' via ' + (p.via || '');
    default: return who;
  }
}
function log(type, cls, text, when, fresh) {
  const el = document.createElement('div');
  el.className = 'ev' + (fresh ? ' new' : '');
  el.innerHTML = '<span class="ts">' + hms(when) + '</span><span class="ty ' + cls + '">' + esc(type.padEnd(8)) + '</span><span class="tx">' + esc(text) + '</span>';
  const list = $('feed-list');
  list.prepend(el);
  while (list.children.length > 80) list.lastChild.remove();
}
function onEvent(e) {
  let ev;
  try { ev = JSON.parse(e.data); } catch (_) { return; }
  if (ev.type === 'agent.registered' && headlessKind(ev.payload && ev.payload.kind)) headlessIds.add(ev.agent_id);
  if (ev.agent_id && headlessIds.has(ev.agent_id)) { scheduleRefresh(); return; }
  const t = TYPES[ev.type] || [ev.type.toUpperCase(), 'c', '#00f0ff'];
  // waiting is the one update worth shouting about
  const hot = ev.type === 'agent.updated' && ev.payload && ev.payload.waiting;
  log(hot ? 'WAITING' : t[0], hot ? 'a' : t[1], describe(ev), new Date(ev.created_at || Date.now()), true);
  pulse(ev.project_id, hot ? '#ffb000' : t[2]);
  flash('feed');
  $('brand').classList.remove('glitch'); void $('brand').offsetWidth; $('brand').classList.add('glitch');
  scheduleRefresh();
}

// ---------- data ----------
const headlessIds = new Set();
const headlessKind = (k) => /-headless$/.test(k || '');

let pending = null;
async function refresh() {
  try {
    const res = await fetch('/api/snapshot', { credentials: 'same-origin' });
    if (res.status === 401) { location.href = '/hud'; return; }
    if (!res.ok) throw new Error(String(res.status));
    const snap = await res.json();
    // Unattended runs (claude -p, scheduled jobs) are hidden; their names stay in directory for messages.
    for (const d of snap.directory || []) if (headlessKind(d.kind)) headlessIds.add(d.id);
    snap.hidden = snap.agents.filter((a) => headlessKind(a.kind)).length;
    snap.agents = snap.agents.filter((a) => !headlessKind(a.kind));
    snap.projects = snap.projects.map((p) => Object.assign({}, p, { live_agents: snap.agents.filter((a) => a.project_id === p.id).length }));
    state = snap;
    render();
  } catch (err) {
    setLink(false, 'SNAPSHOT ERR');
  }
}
function scheduleRefresh() { clearTimeout(pending); pending = setTimeout(refresh, 250); }
function setLink(on, label) { const l = $('link'); l.className = 'chip link ' + (on ? 'on' : 'off'); l.textContent = label; }

function connect() {
  const es = new EventSource('/events');
  es.onopen = () => { setLink(true, 'UPLINK LIVE'); scheduleRefresh(); };
  es.onerror = () => setLink(false, 'RECONNECTING');
  for (const t of Object.keys(TYPES)) es.addEventListener(t, onEvent);
}

function tick() {
  $('clock').innerHTML = digits(hms(new Date()));
  for (const el of document.querySelectorAll('[data-since]')) if (el.dataset.since) el.innerHTML = digits(elapsed(el.dataset.since));
}

async function boot() {
  drawFrame();
  tick();
  setInterval(tick, 1000);
  const lines = ['SPINE HUD // READ-ONLY CONSOLE', 'HANDSHAKE ' + location.host, 'SUBSCRIBING TO /events'];
  lines.forEach((l, i) => log('SYS', 'd', l, new Date(), false));
  await refresh();
  if (state) {
    for (const p of state.progress.filter((p) => !headlessIds.has(p.agent_id)).slice(0, 12).reverse()) log('PROGRESS', 'c', (p.session_name || projectName(p.project_id)) + ': ' + p.message, new Date(p.created_at), false);
    log('SYS', 'd', 'SNAPSHOT @ EVT ' + state.cursor + ' · ' + state.agents.length + ' AGENTS', new Date(), true);
  }
  connect();
  setInterval(() => state && render(), 30000);
  // keep a wall display awake when the browser allows it
  try { if (navigator.wakeLock) { const lock = () => navigator.wakeLock.request('screen').catch(() => {}); lock(); document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && lock()); } } catch (_) {}
}
// F toggles fullscreen; nothing else on this page takes input.
document.addEventListener('keydown', (e) => {
  if (e.key === 'f' || e.key === 'F') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {});
});
boot();
</script>
</body>
</html>`;
