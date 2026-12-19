import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, type AppContext } from '../src/app.js';
import { insertTestProject } from './fixtures/project.js';

const FIXED_NOW = new Date('2026-12-15T08:00:00.000Z');

interface Harness {
  ctx: AppContext;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startHarness(isDshOwner?: () => boolean): Promise<Harness> {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'vulnsight-test-'));
  const ctx = createApp({
    dbPath: ':memory:',
    seed: true,
    isDshOwner,
    workspaceRoot,
    now: () => FIXED_NOW,
  });
  const server = ctx.app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    ctx,
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await ctx.close();
      rmSync(workspaceRoot, { recursive: true, force: true });
    },
  };
}

test('DSH owner sessions gate projects without portal credentials', async t => {
  let admitted = false;
  const harness = await startHarness(() => admitted);
  t.after(harness.close);
  const url = harness.baseUrl + '/api/';
  const me = () => fetch(url + 'user/me', { headers: { Authorization: 'Bearer stale' } });
  assert.equal((await me()).status, 403);
  admitted = true;
  const response = await me();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal((await response.json()).user.username, 'DSH');
  assert.equal((await fetch(url + 'admin/projects/dashboard?range=30')).status, 200);
  for (const action of ['login', 'register', 'logout']) {
    assert.equal((await fetch(url + 'auth/' + action, { method: 'POST' })).status, 404);
  }
  admitted = false;
  assert.equal((await fetch(url + 'user/projects')).status, 403);
});

async function login(baseUrl: string, username: string, password: string) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = (await response.json()) as {
    token?: string;
    user?: { id: number; username: string; isAdmin: boolean };
    error?: string;
  };
  return { status: response.status, data };
}

test('first startup creates an administrator and leaves the project list empty', async t => {
  const harness = await startHarness();
  t.after(harness.close);
  const admin = await login(harness.baseUrl, 'admin', 'Admin@12345');
  assert.equal(admin.status, 200);
  assert.equal(admin.data.user?.isAdmin, true);
  const headers = { Authorization: `Bearer ${admin.data.token}` };
  const list = await fetch(harness.baseUrl + '/api/user/projects', { headers });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).projects, []);
  const dashboard = await fetch(harness.baseUrl + '/api/admin/projects/dashboard', { headers });
  assert.equal(dashboard.status, 200);
  assert.equal((await dashboard.json()).overview.total, 0);
});

test('dashboard endpoint requires admin auth, honors range, and sanitizes payload', async () => {
  const harness = await startHarness();
  try {
    const unauth = await fetch(`${harness.baseUrl}/api/admin/projects/dashboard`);
    assert.equal(unauth.status, 401);

    const admin = await login(harness.baseUrl, 'admin', 'Admin@12345');
    assert.equal(admin.status, 200);
    assert.equal(admin.data.user?.isAdmin, true);
    const token = admin.data.token!;

    insertTestProject(harness.ctx.store);
    // Seed a sensitive value to confirm the DTO whitelist never leaks it.
    harness.ctx.store.db
      .prepare('UPDATE portal_projects SET test_env_url = ?, ssh_username = ?, ssh_password = ?')
      .run('https://secret.internal', 'root', 'super-secret-password');

    const me = await fetch(`${harness.baseUrl}/api/user/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(me.status, 200);
    const meBody = (await me.json()) as { user: { isAdmin: boolean } };
    assert.equal(meBody.user.isAdmin, true);

    const response = await fetch(`${harness.baseUrl}/api/admin/projects/dashboard?range=30`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    const text = await response.text();
    assert.equal(text.includes('super-secret-password'), false);
    assert.equal(text.includes('secret.internal'), false);
    const snapshot = JSON.parse(text) as {
      generatedAt: string;
      rangeDays: number;
      overview: { total: number; inProgress: number; todayPending: number; dueSoon: number };
      statusDistribution: Array<{ status: string; count: number; ratio: number }>;
      trend: Array<{ date: string; completionRate: number }>;
      teamLoad: Array<{ team: string; total: number }>;
      delayedProjects: Array<Record<string, unknown>>;
      delayedTotal: number;
      projects: Array<Record<string, unknown>>;
    };
    assert.equal(snapshot.generatedAt, FIXED_NOW.toISOString());
    assert.equal(snapshot.rangeDays, 30);
    assert.equal(snapshot.overview.total, 1);
    assert.equal(snapshot.projects.length, 1);
    assert.equal(snapshot.statusDistribution.length, 5);
    assert.equal(snapshot.trend.length, 30);
    assert.equal(snapshot.trend.at(-1)!.date, '2026-12-15');
    assert.equal(snapshot.delayedProjects.length, snapshot.delayedTotal);
    assert.equal(snapshot.teamLoad.length > 0, true);

    const firstProject = snapshot.projects[0]!;
    for (const forbidden of ['testEnvUrl', 'sshPassword', 'sshUsername', 'test_env_url', 'ssh_password']) {
      assert.equal(forbidden in firstProject, false);
    }
    assert.equal(typeof firstProject.lifecycleStatus, 'string');

    const response90 = await fetch(`${harness.baseUrl}/api/admin/projects/dashboard?range=90`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const snapshot90 = (await response90.json()) as { rangeDays: number; trend: unknown[] };
    assert.equal(snapshot90.rangeDays, 90);
    assert.equal(snapshot90.trend.length, 90);

    const responseInvalid = await fetch(`${harness.baseUrl}/api/admin/projects/dashboard?range=7`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const snapshotInvalid = (await responseInvalid.json()) as { rangeDays: number };
    assert.equal(snapshotInvalid.rangeDays, 30);
  } finally {
    await harness.close();
  }
});

test('normal users are forbidden from admin endpoints', async () => {
  const harness = await startHarness();
  try {
    const register = await fetch(`${harness.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'normaluser', password: 'pass1234' }),
    });
    assert.equal(register.status, 201);
    const body = (await register.json()) as { token: string; user: { isAdmin: boolean } };
    assert.equal(body.user.isAdmin, false);

    const dashboard = await fetch(`${harness.baseUrl}/api/admin/projects/dashboard`, {
      headers: { Authorization: `Bearer ${body.token}` },
    });
    assert.equal(dashboard.status, 403);
    for (const method of ['GET', 'POST']) {
      const settings = await fetch(harness.baseUrl + '/api/admin/harness', {
        method, headers: { Authorization: 'Bearer ' + body.token },
      });
      assert.equal(settings.status, 403);
    }

    const remind = await fetch(`${harness.baseUrl}/api/admin/projects/remind?id=whatever`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${body.token}` },
    });
    assert.equal(remind.status, 403);
  } finally {
    await harness.close();
  }
});

test('remind requires bearer auth, updates lastRemindedAt, and validates id', async () => {
  const harness = await startHarness();
  try {
    insertTestProject(harness.ctx.store, { planDueAt: '2026-12-10', lifecycleStatus: 'delayed' });
    const admin = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const token = admin.data.token!;

    const snapshot = (await (
      await fetch(`${harness.baseUrl}/api/admin/projects/dashboard`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as { delayedProjects: Array<{ id: string; lastRemindedAt: string }> };
    const target = snapshot.delayedProjects[0]!;

    // Cookie-only must fail for write endpoints.
    const cookieOnly = await fetch(`${harness.baseUrl}/api/admin/projects/remind?id=${target.id}`, {
      method: 'POST',
      headers: { Cookie: `vulnsight_session=${token}` },
    });
    assert.equal(cookieOnly.status, 401);

    const missingId = await fetch(`${harness.baseUrl}/api/admin/projects/remind`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(missingId.status, 400);

    const notFound = await fetch(`${harness.baseUrl}/api/admin/projects/remind?id=not-exist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(notFound.status, 404);

    const ok = await fetch(`${harness.baseUrl}/api/admin/projects/remind?id=${target.id}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(ok.status, 200);
    const okBody = (await ok.json()) as { project: { id: string; lastRemindedAt: string } };
    assert.equal(okBody.project.id, target.id);
    assert.equal(okBody.project.lastRemindedAt, FIXED_NOW.toISOString());

    const after = (await (
      await fetch(`${harness.baseUrl}/api/admin/projects/dashboard`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as { delayedProjects: Array<{ id: string; lastRemindedAt: string }> };
    const updated = after.delayedProjects.find((item) => item.id === target.id)!;
    assert.equal(updated.lastRemindedAt, FIXED_NOW.toISOString());
  } finally {
    await harness.close();
  }
});

test('user project create/update supports new fields and completion timestamp', async () => {
  const harness = await startHarness();
  try {
    const admin = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const token = admin.data.token!;

    const create = await fetch(`${harness.baseUrl}/api/user/projects/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: '新监控项目',
        team: '安全研发组',
        plan_due: '2026-12-20',
        blocker_reason: '',
        lifecycle_status: 'in_progress',
        pending_tasks: 9,
        product: 'VulnSight',
        version: 'v2.0',
      }),
    });
    assert.equal(create.status, 201);
    const created = (await create.json()) as {
      project: { id: string; team: string; planDueAt: string; pendingTasks: number };
    };
    assert.equal(created.project.team, '安全研发组');
    assert.equal(created.project.planDueAt, '2026-12-20');
    assert.equal(created.project.pendingTasks, 9);

    const update = await fetch(`${harness.baseUrl}/api/user/projects/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: created.project.id, lifecycleStatus: 'completed' }),
    });
    assert.equal(update.status, 200);
    const updated = (await update.json()) as { project: { lifecycleStatus: string } };
    assert.equal(updated.project.lifecycleStatus, 'completed');

    const list = await fetch(`${harness.baseUrl}/api/user/projects`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const listBody = (await list.json()) as { projects: Array<{ id: string }> };
    assert.equal(listBody.projects.some((p) => p.id === created.project.id), true);

    const dashboard = (await (
      await fetch(`${harness.baseUrl}/api/admin/projects/dashboard`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as { overview: { total: number } };
    assert.equal(dashboard.overview.total, 1);
  } finally {
    await harness.close();
  }
});

test('AI endpoints report missing DSH configuration and reject chat with 503', async () => {
  const previousHome = process.env.DSH_HOME;
  delete process.env.DSH_HOME;
  const harness = await startHarness();
  try {
    const admin = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const token = admin.data.token!;
    const headers = { Authorization: `Bearer ${token}` };

    const status = await fetch(`${harness.baseUrl}/api/ai/status`, { headers });
    assert.equal(status.status, 200);
    const statusBody = (await status.json()) as { configured: boolean; missing: string[] };
    assert.equal(statusBody.configured, false);
    assert.deepEqual(statusBody.missing, ['DSH_HOME']);

    const chat = await fetch(`${harness.baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '总结当前项目风险' }),
    });
    assert.equal(chat.status, 503);
    const chatBody = (await chat.json()) as { error: string; missing: string[] };
    assert.match(chatBody.error, /DSH/);
    assert.deepEqual(chatBody.missing, ['DSH_HOME']);

    process.env.DSH_HOME = '/tmp/fake-dsh-home';
    const statusConfigured = await fetch(`${harness.baseUrl}/api/ai/status`, { headers });
    const statusConfiguredBody = (await statusConfigured.json()) as { configured: boolean };
    assert.equal(statusConfiguredBody.configured, true);
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    await harness.close();
  }
});

test('personal connector inventory is isolated and rejects stale revisions', async () => {
  const harness = await startHarness();
  try {
    const url = harness.baseUrl + '/api/user/connectors/inventory';
    async function register(username: string) {
      const result = await fetch(harness.baseUrl + '/api/auth/register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'pass1234' }),
      });
      assert.equal(result.status, 201);
      return ((await result.json()) as { token: string }).token;
    }
    const first = await register('inventoryfirst');
    const second = await register('inventorysecond');
    const save = (token: string, revision: number, label: string) => fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'nessus', kind: 'mcp', owner: 'team', status: 'unknown', version: '', label, revision,
      }),
    });
    const one = await save(first, 0, 'A');
    assert.equal(one.status, 200);
    const { history } = await one.json() as { history: { id: number }[] };
    assert.equal((await save(first, 0, 'outdated')).status, 409);
    assert.equal((await save(first, history[0].id, 'B')).status, 200);
    const other = await save(second, 0, 'C');
    assert.equal(other.status, 200);
    const otherData = await other.json() as { history: { label: string }[] };
    assert.deepEqual(otherData.history.map(row => row.label), ['C']);
    const response = await fetch(harness.baseUrl + '/api/user/connectors/catalog', {
      headers: { Authorization: 'Bearer ' + first },
    });
    const catalog = await response.json() as { entries: { slug: string; history: { label: string }[] }[] };
    assert.deepEqual(catalog.entries.find(row => row.slug === 'nessus')?.history.map(row => row.label), ['B', 'A']);
  } finally {
    await harness.close();
  }
});

test('workbench login rotates the demo password and logout revokes the browser session', async () => {
  const harness = await startHarness();
  try {
    const submit = (body: object, path = 'login') => fetch(harness.baseUrl + '/api/auth/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const admin = { username: 'admin', password: 'Admin@12345', workbench: true };
    const member = { username: 'member', password: 'test-password', workbench: true };
    const registered = await submit(member, 'register');
    assert.equal(registered.status, 201);
    const ordinary = await submit(member);
    assert.equal(ordinary.status, 200);
    assert.equal((await ordinary.json() as {workbenchPort?: number}).workbenchPort, undefined);
    const initial = await submit(admin);
    assert.equal(initial.status, 428);
    const changed = await submit({ ...admin, newPassword: 'temporary-test-1234' });
    assert.equal(changed.status, 200);
    assert.equal((await submit(admin)).status, 401);
    const cookies = changed.headers.getSetCookie().filter(line => !line.includes('=;'));
    assert.ok(cookies.some(line => line.startsWith('vi_workbench=') && line.includes('HttpOnly')));
    const cookie = cookies.map(line => line.split(';')[0]).join('; ');
    const {token} = await changed.json() as {token: string};
    const headers = { cookie, Authorization: 'Bearer ' + token };
    const me = () => fetch(harness.baseUrl + '/api/user/me', { headers });
    assert.equal((await me()).status, 200);
    await fetch(harness.baseUrl + '/api/auth/logout', { method: 'POST', headers });
    assert.equal((await me()).status, 401);
    assert.equal(harness.ctx.store.db.prepare('SELECT COUNT(*) AS n FROM portal_sessions WHERE workbench_hash IS NOT NULL').get()?.n, 0);
  } finally {
    await harness.close();
  }
});
