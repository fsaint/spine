/** Public install material: a prompt to paste into Claude Code, and a page that shows it. */

export const installPrompt = (base: string) => `Install the Spine plugin for Claude Code and connect it to ${base}.

1. In a shell, run:
     claude plugin marketplace add ${base}/plugin/marketplace.json
     claude plugin install spine@spine
   If the "spine" marketplace is already registered from another source, run
   \`claude plugin marketplace remove spine\` first, then retry.

2. Ask me for the Spine access token. Don't guess it or look for it elsewhere.
   Then write ~/.config/spine/config.json with permissions 600:
     { "url": "${base}", "token": "<the token I give you>" }
   Create ~/.config/spine/ if it doesn't exist. If the file already exists,
   show me its url (not the token) and ask before overwriting it.

3. Check the token works: run
     curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer <token>" ${base}/agents
   It must print 200. Don't print the token itself in your reply.

4. Run \`claude plugin list\` and confirm spine@spine is enabled.

5. Tell me to restart Claude Code. The Spine hooks and tools load in new
   sessions, and each session then registers itself and appears on the
   dashboard at ${base}.
`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const installHtml = (base: string) => /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Install Spine</title>
<style>
  :root { --bg: #f6f5f2; --panel: #fff; --ink: #1d1d1b; --muted: #6b6a66; --line: #e3e1db; --accent: #3d5afe; --code: #f0efeb; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #151514; --panel: #1f1f1d; --ink: #ecebe7; --muted: #a09e98; --line: #33322f; --accent: #8c9eff; --code: #2a2a27; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 32px 16px 48px; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  h2 { margin: 28px 0 8px; font-size: 16px; }
  p { margin: 0 0 12px; color: var(--muted); }
  pre { margin: 0; padding: 14px; background: var(--code); border: 1px solid var(--line); border-radius: 8px;
    overflow-x: auto; font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; }
  .box { position: relative; }
  button { position: absolute; top: 8px; right: 8px; font: inherit; font-size: 12px; padding: 3px 10px; border-radius: 6px;
    border: 1px solid var(--line); background: var(--panel); color: var(--ink); cursor: pointer; }
  a { color: var(--accent); }
  ul { padding-left: 20px; color: var(--muted); }
</style>
</head>
<body>
<main>
  <h1>Install Spine</h1>
  <p>The Claude Code plugin that connects each session to Spine at <a href="${esc(base)}/">${esc(base)}</a>.</p>

  <h2>Paste this into Claude Code</h2>
  <p>Claude installs the plugin, asks you for the access token, and checks the connection.</p>
  <div class="box"><button data-copy="prompt">Copy</button><pre id="prompt">${esc(installPrompt(base))}</pre></div>

  <h2>Or by hand</h2>
  <div class="box"><button data-copy="manual">Copy</button><pre id="manual">claude plugin marketplace add ${esc(base)}/plugin/marketplace.json
claude plugin install spine@spine</pre></div>
  <p style="margin-top:12px">Then put <code>{"url": "${esc(base)}", "token": "…"}</code> in <code>~/.config/spine/config.json</code> and restart Claude Code.</p>

  <h2>Links</h2>
  <ul>
    <li>Marketplace: <a href="${esc(base)}/plugin/marketplace.json">${esc(base)}/plugin/marketplace.json</a></li>
    <li>Plugin download: <a href="${esc(base)}/plugin/spine.zip">${esc(base)}/plugin/spine.zip</a></li>
    <li>Prompt as plain text: <a href="${esc(base)}/install.txt">${esc(base)}/install.txt</a></li>
  </ul>
</main>
<script>
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  await navigator.clipboard.writeText(document.getElementById(b.dataset.copy).textContent);
  b.textContent = 'Copied';
  setTimeout(() => (b.textContent = 'Copy'), 1500);
});
</script>
</body>
</html>`;
