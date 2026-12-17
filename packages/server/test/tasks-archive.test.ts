import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpineClient } from '@spine/shared';
import { openDb } from '../src/db.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/app.js';

const TOKEN = 'test-token';
const VIEW = 'view-token';
let dir: string;
let store: Store;
let app: ReturnType<typeof createApp>;

const client = (sessionId: string | null) =>
  new SpineClient({
    url: 'http://spine.test',
    token: TOKEN,
    sessionId,
    fetch: ((input: string, init?: RequestInit) => app.request(input, init)) as typeof fetch,
  });
const view = (method: string, path: string, body?: string) =>
  app.request(path, { method, headers: { authorization: `Bearer ${VIEW}`, 'content-type': 'application/json' }, body });

async function agent(id: string) {
  const c = client(id);
  await c.register({
    session_id: id, host: 'mac', cwd: '/Users/f/git/spine', git_remote: 'git@github.com:fsaint/spine.git',
    git_toplevel: '/Users/f/git/spine', branch: 'main', session_name: id, kind: 'claude-code',
  });
  return c;
}
const card = { title: 'Ship it', summary: 'A finished piece of work' };
const titles = async (c: SpineClient, status?: 'all') => (await c.listTasks(status ? { status } : {})).tasks.map((t) => t.title);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spine-test-'));
  store = new Store(openDb(':memory:'), dir);
  app = createApp(store, { token: TOKEN, viewToken: VIEW, publicUrl: 'https://spine.example', pluginZip: Buffer.from('PK') });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('done cards leave the board', () => {
  it('a done and deployed card drops off 24 hours after it was deployed', async () => {
    const a = await agent('a1');
    const { task: t } = await a.createTask({ ...card, status: 'done' });
    const on = (await a.updateTask(t.id, { deployed: true })).task;
    expect(on.deployed_at).toBeTruthy();
    expect(await titles(a)).toContain('Ship it');
    store.db.prepare('UPDATE tasks SET deployed_at = ? WHERE id = ?').run(new Date(Date.now() - 23 * 3600e3).toISOString(), t.id);
    expect(await titles(a)).toContain('Ship it');
    store.db.prepare('UPDATE tasks SET deployed_at = ? WHERE id = ?').run(new Date(Date.now() - 25 * 3600e3).toISOString(), t.id);
    expect(await titles(a)).not.toContain('Ship it');
    expect(await titles(a, 'all')).toContain('Ship it');
    // done but never deployed: stays
    await a.createTask({ ...card, title: 'Not deployed', status: 'done' });
    expect(await titles(a)).toContain('Not deployed');
    // unticking deployed clears the clock
    expect((await a.updateTask(t.id, { deployed: false })).task.deployed_at).toBeNull();
    expect(await titles(a)).toContain('Ship it');
  });

  it('Felipe dismisses a done card with the X; it comes back if the card moves again', async () => {
    const a = await agent('a1');
    const { task: t } = await a.createTask({ ...card, status: 'done' });
    const res = await view('PATCH', `/tasks/${t.id}`, '{"archived":true}');
    expect(res.status).toBe(200);
    expect((await res.json()).task.archived_at).toBeTruthy();
    expect(await titles(a)).not.toContain('Ship it');
    expect(await titles(a, 'all')).toContain('Ship it');
    // only done cards can be dismissed
    const { task: open } = await a.createTask({ ...card, title: 'Open' });
    expect((await view('PATCH', `/tasks/${open.id}`, '{"archived":true}')).status).toBe(400);
    // an agent moving it again brings it back
    expect((await a.updateTask(t.id, { status: 'in_progress' })).task.archived_at).toBeNull();
    expect(await titles(a)).toContain('Ship it');
  });

  it('the board offers the X on done cards and refetches each minute', async () => {
    const html = await (await app.request('/hud/board', { headers: { authorization: `Bearer ${TOKEN}` } })).text();
    expect(html).toContain('data-dismiss');
    expect(html).toContain('JSON.stringify({ archived: true })');
    expect(html).toContain('setInterval(() => { quiet = true; refresh(); }, 60000)');
  });
});
