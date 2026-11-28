import { serve } from '@hono/node-server';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { Store } from './store.js';
import { createApp } from './app.js';

const dataDir = resolve(process.env.SPINE_DATA || '.spine-data');
const port = Number(process.env.SPINE_PORT || 7700);
// Comma-separated: e.g. loopback for the Cloudflare tunnel plus the Tailscale IP.
const hostnames = (process.env.SPINE_HOST || '127.0.0.1').split(',').map((h) => h.trim()).filter(Boolean);
const token = process.env.SPINE_TOKEN || null;
// Read-only token (GET only), for the /hud wall display.
const viewToken = process.env.SPINE_VIEW_TOKEN || null;
// Set when Spine sits behind a proxy (e.g. https://spine.btv.pw), so artifact links use it.
const publicUrl = process.env.SPINE_PUBLIC_URL?.replace(/\/+$/, '') || null;
const staleHours = Number(process.env.SPINE_STALE_HOURS || 12);

mkdirSync(dataDir, { recursive: true });
const store = new Store(openDb(join(dataDir, 'spine.db')), dataDir);
// Built next to main.js by scripts/build.mjs; served at /plugin/ for installs.
const pluginZipPath = process.env.SPINE_PLUGIN_ZIP || join(dirname(fileURLToPath(import.meta.url)), 'spine-plugin.zip');
const pluginZip = existsSync(pluginZipPath) ? readFileSync(pluginZipPath) : null;
if (!pluginZip) console.warn(`[spine] no plugin zip at ${pluginZipPath}; /plugin/ is disabled`);
const app = createApp(store, { token, viewToken, publicUrl, pluginZip });

if (!token && (publicUrl || hostnames.some((h) => !['127.0.0.1', '::1', 'localhost'].includes(h)))) {
  console.warn('[spine] WARNING: reachable beyond loopback without SPINE_TOKEN');
}

const sweep = () => {
  const n = store.sweepStale(staleHours);
  if (n) console.log(`[spine] marked ${n} stale agent(s) offline`);
  store.pruneFocus(30);
};
sweep();
setInterval(sweep, 15 * 60_000).unref();

for (const hostname of hostnames) {
  serve({ fetch: app.fetch, port, hostname }, (info) => {
    console.log(`[spine] listening on ${info.address}:${info.port} (data: ${dataDir})`);
  });
}
if (publicUrl) console.log(`[spine] public URL ${publicUrl}`);
