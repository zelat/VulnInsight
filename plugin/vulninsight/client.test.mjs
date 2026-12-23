import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { preparePlugin } from './prepare.mjs';
import { projectWorkspaceSync } from './workspaces.js';

test('DSH keeps same-name projects separate and preserves unrelated workspaces', async t => {
  const root = mkdtempSync(join(tmpdir(), 'vi-workspaces-'));
  const db = new DatabaseSync(':memory:');
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  db.exec(`
    CREATE TABLE portal_users (id INTEGER, is_admin INTEGER);
    INSERT INTO portal_users VALUES (1, 1), (2, 0);
    CREATE TABLE portal_projects (id TEXT, user_id INTEGER, name TEXT, created_at INTEGER);
  `);
  const [first, second, third] = [1, 1, 2].map((owner, index) => {
    const id = randomUUID();
    mkdirSync(join(root, id));
    db.prepare("INSERT INTO portal_projects VALUES (?, ?, '同名', ?)").run(id, owner, index);
    return id;
  });
  const entries = new Map([['default', { id: 'default', path: root }]]);
  const sync = projectWorkspaceSync(db, {
    list: () => [...entries.values()],
    create(path, title) {
      const entry = { id: randomUUID(), path, title, setTitle(name) { this.title = name; } };
      entries.set(entry.id, entry);
      return entry;
    },
    delete: id => entries.delete(id),
  }, root);
  const mappings = await sync();
  await sync();
  assert.deepEqual([...entries.values()].map(w => w.path), [
    root, join(root, first), join(root, second), join(root, third),
  ]);
  assert.deepEqual(mappings.map(({ projectId, workspaceId, userId }) =>
    [projectId, entries.get(workspaceId)?.path, userId]), [
    [first, join(root, first), 1],
    [second, join(root, second), 1],
    [third, join(root, third), 2],
  ]);
  const remaining = [...entries.values()][2];
  const thirdEntry = [...entries.values()][3];
  db.prepare('DELETE FROM portal_projects WHERE id = ?').run(first);
  db.prepare("UPDATE portal_projects SET name = '改名' WHERE id = ?").run(second);
  await sync();
  assert.deepEqual([...entries.keys()].sort(), ['default', remaining.id, thirdEntry.id].sort());
  assert.equal(remaining.title, '改名');
});

test('DSH sidebar entries open the matching project panels without forwarding host URL parameters', t => {
  const directory = mkdtempSync(join(tmpdir(), 'vi-plugin-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  preparePlugin(directory, 8787);
  preparePlugin(directory, 5173);
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  const source = readFileSync(join(directory, manifest.exports['./client']), 'utf8');
  const slots = [];
  const context = {
    slots: {
      inject: (_, register) => register(),
      register: (options, view) => slots.push({ ...options, view }),
    },
  };
  const load = script => runInNewContext(script, {
    location: new URL('http://127.0.0.1:3080/?test=host-only'),
    URL,
    window: { __ModuleLoader__: { load(module) {
      assert.equal(module.id, manifest.name);
      const plugin = module.factory(() => ({
        useRef: current => ({ current }), useEffect: () => {}, useState: value => [value],
        createElement: (tag, props, ...children) => ({ tag, ...props, children, text: children[0] }),
      }));
      plugin.apply(context);
    } } },
  });
  load(readFileSync(new URL('./client.js', import.meta.url), 'utf8'));
  assert.equal(slots.some(slot => slot.name.startsWith('sidebar.brand.') || slot.name === 'sidebar.workspaces'), false);
  assert.deepEqual(slots.filter(slot => slot.name === 'sidebar.panellist').map(slot => slot.label),
    ['项目管理', '项目监控看板']);
  slots.length = 0;
  load(source);
  assert.equal(slots.find(slot => slot.name === 'sidebar.brand.name').view().text, 'VulnInsight');
  const workspaces = slots.find(slot => slot.name === 'sidebar.workspaces');
  assert.ok(workspaces.priority < 0);
  assert.equal(workspaces.view(), null);
  const links = slots.filter(slot => slot.name === 'sidebar.panellist');
  assert.deepEqual(links.map(link => link.label), ['项目管理', '项目监控看板']);
  for (const [i, link] of links.entries()) {
    const panel = slots.find(slot => slot.name === 'main' && slot.key === link.id);
    const root = panel.view({ useTheme: select => select({ active: { colorScheme: 'dark' } }) });
    const [frame, chat] = root.children;
    assert.equal(frame.tag, 'iframe');
    assert.equal(chat, null);
    assert.equal(frame.title, link.label);
    assert.equal(frame.src, 'http://127.0.0.1:5173/?shell=dsh&hostPort=3080&projectChat=native#/' + ['projects', 'admin'][i]);
    assert.equal(frame.style.colorScheme, 'dark');
    assert.equal(frame.referrerPolicy, 'no-referrer');
    const slot = link.id + '.conversation';
    assert.equal(panel.children[slot].scope, 'session');
    const embedded = slots.find(entry => entry.name === slot).view({
      renderFactorySlot: (name, props) => ({ name, ...props }),
    });
    assert.equal(embedded.name, 'conversation.content');
    assert.equal(embedded.variant, 'embedded');
    assert.equal(embedded.hero, false);
  }
});

test('AI chat file links open in a new tab when the right sidebar surface is unavailable', async () => {
  const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
    .replace('function apply(ctx) {', 'function apply(ctx) { return { installSidebarFileFallback };');
  let helpers;
  const opened = [];
  const blobs = [];
  const revoked = [];
  const tab = { opener: 'source', location: { href: '' }, document: { title: '', body: { textContent: '' } } };
  class FakeBlob {
    constructor(parts, options) { this.parts = parts; this.type = options?.type; }
  }
  runInNewContext(source, {
    window: {
      __ModuleLoader__: { load(module) { helpers = module.factory(() => ({})).apply({}); } },
      open: (url, target) => { opened.push([url, target]); return tab; },
      setTimeout: fn => { fn(); return 1; },
    },
    URL: {
      createObjectURL: blob => { blobs.push(blob); return 'blob:report'; },
      revokeObjectURL: url => revoked.push(url),
    },
    Blob: FakeBlob,
  });
  let bytesArgs;
  const remote = {
    workspaceFiles: {
      readBytes: async (sessionId, path, options) => {
        bytesArgs = [sessionId, path, options];
        return { ok: true, value: { data: new Uint8Array([60, 104, 49, 62, 104, 105, 60, 47, 104, 49, 62]) } };
      },
    },
  };
  class FakeSidebar {
    openResource() { throw new Error('sidebarRight: no session surface is mounted'); }
  }
  const sidebarRight = new FakeSidebar();
  helpers.installSidebarFileFallback({ sidebarRight, remote });
  assert.doesNotThrow(() => sidebarRight.openResource(
    'dsh-resource://file/session/s%201/workspace/%E6%8A%A5%E5%91%8A.html'));
  assert.deepEqual(opened, [['', '_blank']]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(bytesArgs[0], 's 1');
  assert.equal(bytesArgs[1], 'workspace/报告.html');
  assert.equal(typeof bytesArgs[2], 'object');
  assert.equal(blobs[0].type, 'text/html;charset=utf-8');
  assert.deepEqual([...blobs[0].parts[0]], [60, 104, 49, 62, 104, 105, 60, 47, 104, 49, 62]);
  assert.equal(tab.location.href, 'blob:report');
  assert.equal(tab.opener, null);
  assert.deepEqual(revoked, ['blob:report']);
  assert.throws(() => sidebarRight.openResource('https://example.com/demo'),
    /sidebarRight: no session surface is mounted/);
});

test('DSH recreates missing version goals and only controls the matching goal', () => {
  // Expose the private command selector only in this VM, before registering any views.
  const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
    .replace('function apply(ctx) {', 'function apply(ctx) { return goalCommand;');
  let select;
  runInNewContext(source, {
    window: { __ModuleLoader__: { load(module) {
      select = module.factory(() => ({})).apply({});
    } } },
  });
  const objective = '[VulnInsight project/version] review existing reports';
  const prompt = '/goal ' + objective;
  const request = { projectId: 'project', versionId: 'version', prompt, purpose: 'resume' };
  assert.equal(select(request, null), prompt);
  assert.equal(select(request, { objective, phase: 'paused' }), '/goal resume');
  assert.equal(select({ ...request, purpose: 'start' }, null), prompt);
  assert.equal(select({ ...request, purpose: 'pause' }, null), null);
  assert.equal(select({ ...request, purpose: 'pause' }, { objective, phase: 'active' }), '/goal pause');
  assert.throws(() => select(request, { objective: '[VulnInsight project/other] task', phase: 'paused' }), /不属于此版本/);
  assert.throws(() => select({ ...request, prompt: '/goal resume' }, null), /版本任务缺失/);
});

test('Versions get distinct sessions even with a reusable blank in the workspace', async () => {
  const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
    .replace('function apply(ctx) {', 'function apply(ctx) { return openProject;');
  const saved = new Map();
  const items = [{ workspaceId: 'workspace', path: '/project', sessionIds: ['old'] }];
  const byId = { old: { id: 'old', cwd: '/project', blank: true } };
  const ctx = {
    workspaces: { list: { getSnapshot: () => ({ items, archivedSessionIds: [], phase: 'ready' }) } },
    sessions: {
      list: { getSnapshot: () => ({ byId, phase: 'ready' }) },
      create: async ({ workspaceId }) => {
        assert.equal(workspaceId, 'workspace');
        const id = randomUUID();
        items[0].sessionIds.push(id);
        byId[id] = { id, cwd: '/project', blank: true };
        return id;
      },
    },
  };
  let open;
  runInNewContext(source, {
    window: { __ModuleLoader__: { load(module) { open = module.factory(() => ({})).apply(ctx); } } },
    fetch: async (path, init) => {
      if (path === '/vulninsight/workspaces') return { ok: true, json: () => [{ projectId: 'p', workspaceId: 'workspace' }] };
      const { projectId, versionId, sessionId } = JSON.parse(init.body);
      assert.equal(projectId, 'p');
      if (sessionId) saved.set(versionId, [sessionId]);
      return { ok: true, json: () => ({ ids: saved.get(versionId) ?? [] }) };
    },
  });
  const signal = new AbortController().signal;
  const first = await open('p', 'v1', true, signal);
  const second = await open('p', 'v2', true, signal);
  assert.notEqual(first.id, 'old');
  assert.notEqual(first.id, second.id);
  assert.equal((await open('p', 'v1', true, signal)).id, first.id);
  assert.equal((await open('p', 'v2', true, signal)).id, second.id);
});
