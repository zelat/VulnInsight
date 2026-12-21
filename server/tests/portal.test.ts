import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, type AppContext } from '../src/app.js';
import { Store } from '../src/db.js';
import { createWorkbenchContext } from '../src/project-context.js';
import { insertTestProject } from './fixtures/project.js';

const FIXED_NOW = new Date('2026-12-15T08:00:00.000Z');

interface Harness {
  ctx: AppContext;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startHarness(): Promise<Harness> {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'vulnsight-portal-'));
  const ctx = createApp({
    dbPath: ':memory:',
    seed: true,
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

async function login(baseUrl: string, username: string, password: string) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = (await response.json()) as { token?: string; error?: string };
  return data.token!;
}

async function register(baseUrl: string, username: string, password: string) {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = (await response.json()) as { token?: string; error?: string };
  return data.token!;
}

function authJson(token: string, body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  };
}

test('project workspace lifecycle: env fields, scan parsing, artifacts, links, release and delete', async () => {
  const harness = await startHarness();
  try {
    const token = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const headers = { Authorization: `Bearer ${token}` };

    const createRes = await fetch(
      `${harness.baseUrl}/api/user/projects/create`,
      authJson(token, {
        name: '工作区演示项目',
        product: 'VulnSight',
        version: 'v2.2',
        status: 'scanning',
        lifecycleStatus: 'in_progress',
        team: '安全研发组',
        owner: '管理员',
        planDueAt: '2026-12-30',
        pendingTasks: 4,
        description: '用于验证项目工作区与产物管理',
        pipelineStage: 'scanning',
        envName: '预发测试环境',
        envUrl: 'https://env-demo.internal',
        sshUsername: 'vulnops',
        sshPassword: 'Demo@12345',
        envRemark: '仅内网访问',
      }),
    );
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      project: {
        id: string;
        description: string;
        pipelineStage: string;
        testEnv: { name: string; url: string; sshUsername: string; sshPassword: string; remark: string };
      };
    };
    const projectId = created.project.id;
    assert.equal(created.project.description, '用于验证项目工作区与产物管理');
    assert.equal(created.project.pipelineStage, 'vuln_scan');
    assert.deepEqual(created.project.testEnv, {
      name: '预发测试环境',
      url: 'https://env-demo.internal',
      sshUsername: 'vulnops',
      sshPassword: 'Demo@12345',
      remark: '仅内网访问',
    });

    const detail0 = (await (
      await fetch(`${harness.baseUrl}/api/user/projects/detail?id=${projectId}`, { headers })
    ).json()) as {
      scans: unknown[];
      artifacts: { reports: unknown[]; patches: unknown[] };
      versions: Array<{ action: string; flowVersion: string }>;
      sessions: unknown[];
    };
    assert.equal(detail0.scans.length, 0);
    assert.equal(detail0.versions.length, 1);
    assert.equal(detail0.versions[0]!.action, 'create');
    assert.equal(detail0.versions[0]!.flowVersion, 'v1');

    const reportHtml = `<!doctype html>
<html><head><title>工作区演示项目 扫描报告</title></head><body>
  <p>任务名称: 全量扫描任务</p>
  <p>目标: https://demo.internal</p>
  <p>扫描策略: 深度扫描</p>
  <p>开始时间: 2026-12-15T01:00:00Z</p>
  <p>结束时间: 2026-12-15T01:30:00Z</p>
  <p>耗时: 30 分钟</p>
  <p>主机数: 2</p>
  <table>
    <tr><td>严重</td><td>2</td></tr>
    <tr><td>高危</td><td>3</td></tr>
    <tr><td>中危</td><td>1</td></tr>
    <tr><td>低危</td><td>4</td></tr>
    <tr><td>信息</td><td>2</td></tr>
  </table>
</body></html>`;

    const uploadReport = await fetch(
      `${harness.baseUrl}/api/user/projects/artifacts/upload`,
      authJson(token, {
        projectId,
        kind: 'report',
        fileName: 'scan-report.html',
        contentBase64: Buffer.from(reportHtml, 'utf8').toString('base64'),
      }),
    );
    assert.equal(uploadReport.status, 201);
    const uploadReportBody = (await uploadReport.json()) as {
      artifact: { name: string; kind: string; size: number };
      scans: Array<{
        id: string;
        fileName: string;
        severity: { critical: number; high: number; medium: number; low: number; info: number };
        totalFindings: number;
        taskName: string;
        target: string;
        scanPolicy: string;
        hostCount: number;
      }>;
    };
    assert.equal(uploadReportBody.artifact.name, 'scan-report.html');
    assert.equal(uploadReportBody.scans.length, 1);
    const scan = uploadReportBody.scans[0]!;
    assert.deepEqual(scan.severity, { critical: 2, high: 3, medium: 1, low: 4, info: 2 });
    assert.equal(scan.totalFindings, 12);
    assert.equal(scan.taskName, '全量扫描任务');
    assert.equal(scan.target, 'https://demo.internal');
    assert.equal(scan.scanPolicy, '深度扫描');
    assert.equal(scan.hostCount, 2);

    const uploadPatch = await fetch(
      `${harness.baseUrl}/api/user/projects/artifacts/upload`,
      authJson(token, {
        projectId,
        kind: 'patch',
        fileName: 'fix-demo.diff',
        contentBase64: Buffer.from('--- a/app.ts\n+++ b/app.ts\n', 'utf8').toString('base64'),
      }),
    );
    assert.equal(uploadPatch.status, 201);

    const linkRes = await fetch(
      `${harness.baseUrl}/api/user/projects/patch-links/add`,
      authJson(token, {
        projectId,
        patchFile: 'fix-demo.diff',
        reportFile: 'scan-report.html',
      }),
    );
    assert.equal(linkRes.status, 201);

    const download = await fetch(
      `${harness.baseUrl}/api/user/projects/artifacts/download?id=${projectId}&kind=report&name=scan-report.html`,
      { headers },
    );
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-type') ?? '', /text\/html/);
    assert.match(await download.text(), /全量扫描任务/);

    const updateStage = await fetch(
      `${harness.baseUrl}/api/user/projects/update`,
      authJson(token, { id: projectId, pipelineStage: 'verify', note: '进入漏洞验证' }),
    );
    assert.equal(updateStage.status, 200);
    const updatedStage = (await updateStage.json()) as { project: { pipelineStage: string } };
    assert.equal(updatedStage.project.pipelineStage, 'vuln_verify');

    const releaseRes = await fetch(
      `${harness.baseUrl}/api/user/projects/release`,
      authJson(token, {
        projectId,
        patchFile: 'fix-demo.diff',
        reportFile: 'scan-report.html',
        note: '已完成验证并发布',
      }),
    );
    assert.equal(releaseRes.status, 200);
    const released = (await releaseRes.json()) as {
      project: { status: string; lifecycleStatus: string; pipelineStage: string; delayDays: number };
      version: { action: string; flowVersion: string };
    };
    assert.equal(released.project.status, 'patch_released');
    assert.equal(released.project.lifecycleStatus, 'completed');
    assert.equal(released.project.pipelineStage, 'release');
    assert.equal(released.version.action, 'release');
    assert.equal(released.version.flowVersion, 'v3');

    const detail1 = (await (
      await fetch(`${harness.baseUrl}/api/user/projects/detail?id=${projectId}`, { headers })
    ).json()) as {
      scans: Array<{ id: string }>;
      patchLinks: Array<{ patchFile: string; reportFile: string }>;
      versions: Array<{ action: string; flowVersion: string }>;
    };
    assert.equal(detail1.scans.length, 1);
    assert.equal(detail1.patchLinks.length, 1);
    assert.equal(detail1.patchLinks[0]!.patchFile, 'fix-demo.diff');
    assert.deepEqual(
      detail1.versions.map((item) => item.flowVersion),
      ['v3', 'v2', 'v1'],
    );

    const deleteScanRes = await fetch(
      `${harness.baseUrl}/api/user/projects/scans/delete`,
      authJson(token, { projectId, scanId: detail1.scans[0]!.id }),
    );
    assert.equal(deleteScanRes.status, 200);
    const detail2 = (await (
      await fetch(`${harness.baseUrl}/api/user/projects/detail?id=${projectId}`, { headers })
    ).json()) as {
      scans: unknown[];
      artifacts: { reports: unknown[]; patches: Array<{ name: string }> };
      patchLinks: unknown[];
    };
    assert.equal(detail2.scans.length, 0);
    assert.equal(detail2.artifacts.reports.length, 0);
    assert.equal(detail2.patchLinks.length, 0);
    assert.equal(detail2.artifacts.patches.some((item) => item.name === 'fix-demo.diff'), true);

    const deleteRes = await fetch(
      `${harness.baseUrl}/api/user/projects/delete`,
      authJson(token, { id: projectId }),
    );
    assert.equal(deleteRes.status, 200);
    assert.equal(existsSync(join(harness.ctx.workspaceRoot, projectId)), false);
    const afterDelete = await fetch(`${harness.baseUrl}/api/user/projects/detail?id=${projectId}`, {
      headers,
    });
    assert.equal(afterDelete.status, 404);
  } finally {
    await harness.close();
  }
});

test('project workspace resources are isolated per owner and project AI reports 503 when unconfigured', async () => {
  const previousHome = process.env.DSH_HOME;
  delete process.env.DSH_HOME;
  const harness = await startHarness();
  try {
    const adminToken = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const normalToken = await register(harness.baseUrl, 'owneruser', 'pass1234');

    const createRes = await fetch(
      `${harness.baseUrl}/api/user/projects/create`,
      authJson(normalToken, {
        name: '普通用户项目',
        pipelineStage: 'patch_dev',
        envName: '测试环境',
        envUrl: 'https://normal.internal',
        sshUsername: 'normal',
        sshPassword: 'secret-pass',
      }),
    );
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { project: { id: string; pipelineStage: string } };
    const projectId = created.project.id;
    assert.equal(created.project.pipelineStage, 'patch_dev');

    const adminProjectId = insertTestProject(harness.ctx.store).id;

    // Another user must not see, modify, delete or read a project they do not own.
    const detailForbidden = await fetch(
      `${harness.baseUrl}/api/user/projects/detail?id=${adminProjectId}`,
      { headers: { Authorization: `Bearer ${normalToken}` } },
    );
    assert.equal(detailForbidden.status, 404);

    const updateForbidden = await fetch(
      `${harness.baseUrl}/api/user/projects/update`,
      authJson(normalToken, { id: adminProjectId, name: '非法修改' }),
    );
    assert.equal(updateForbidden.status, 404);

    const uploadForbidden = await fetch(
      `${harness.baseUrl}/api/user/projects/artifacts/upload`,
      authJson(normalToken, {
        projectId: adminProjectId,
        kind: 'report',
        fileName: 'x.html',
        contentBase64: Buffer.from('<html></html>').toString('base64'),
      }),
    );
    assert.equal(uploadForbidden.status, 404);

    const deleteForbidden = await fetch(
      `${harness.baseUrl}/api/user/projects/delete`,
      authJson(normalToken, { id: adminProjectId }),
    );
    assert.equal(deleteForbidden.status, 404);

    // Dashboard output remains sanitized even though owner-scoped API exposes test env.
    const ownerList = (await (
      await fetch(`${harness.baseUrl}/api/user/projects`, {
        headers: { Authorization: `Bearer ${normalToken}` },
      })
    ).json()) as { projects: Array<{ id: string; testEnv: { sshPassword: string } }> };
    const owned = ownerList.projects.find((item) => item.id === projectId)!;
    assert.equal(owned.testEnv.sshPassword, 'secret-pass');

    const adminDashboard = await (
      await fetch(`${harness.baseUrl}/api/admin/projects/dashboard`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).text();
    assert.equal(adminDashboard.includes('secret-pass'), false);
    assert.equal(adminDashboard.includes('normal.internal'), false);

    // Session history is only readable by the session owner.
    const adminUserId = harness.ctx.store.findUserByUsername('admin')!.id;
    harness.ctx.store.createSession(
      'session-private',
      adminProjectId,
      adminUserId,
      '管理员会话',
      FIXED_NOW.toISOString(),
    );
    harness.ctx.store.addMessage('session-private', 'user', '分析项目风险', FIXED_NOW.toISOString());
    const messagesForbidden = await fetch(
      `${harness.baseUrl}/api/user/sessions/messages?sessionId=session-private`,
      { headers: { Authorization: `Bearer ${normalToken}` } },
    );
    assert.equal(messagesForbidden.status, 404);
    const messagesAllowed = await fetch(
      `${harness.baseUrl}/api/user/sessions/messages?sessionId=session-private`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(messagesAllowed.status, 200);
    const messagesBody = (await messagesAllowed.json()) as { messages: Array<{ content: string }> };
    assert.equal(messagesBody.messages[0]!.content, '分析项目风险');

    // Project AI status and chat: configured check is shared with admin service.
    const userStatus = await fetch(`${harness.baseUrl}/api/user/ai/status`, {
      headers: { Authorization: `Bearer ${normalToken}` },
    });
    assert.equal(userStatus.status, 200);
    assert.equal(((await userStatus.json()) as { configured: boolean }).configured, false);

    const chat503 = await fetch(
      `${harness.baseUrl}/api/user/ai/chat`,
      authJson(normalToken, { projectId, message: '帮我分析当前项目' }),
    );
    assert.equal(chat503.status, 503);
    const chatBody = (await chat503.json()) as { missing: string[]; error: string };
    assert.deepEqual(chatBody.missing, ['DSH_HOME']);
    assert.match(chatBody.error, /DSH/);

    const chatNotFound = await fetch(
      `${harness.baseUrl}/api/user/ai/chat`,
      authJson(normalToken, { projectId: adminProjectId, message: '越权访问' }),
    );
    assert.equal(chatNotFound.status, 404);

    const invalidStage = await fetch(
      `${harness.baseUrl}/api/user/projects/update`,
      authJson(normalToken, { id: projectId, pipelineStage: 'unknown-stage' }),
    );
    assert.equal(invalidStage.status, 400);
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    await harness.close();
  }
});

test('project context follows version and environment changes and excludes SSH credentials', async t => {
  const { baseUrl, ctx, close } = await startHarness();
  t.after(close);
  const token = await login(baseUrl, 'admin', 'Admin@12345');
  const other = await register(baseUrl, 'member-context', 'test-documents-123');
  const post = (path: string, body: object, auth = token) =>
    fetch(baseUrl + '/api/user/' + path, authJson(auth, body));
  const password = '  test-"password" {{value}} token=example!  ';
  const create = await post('projects/create', {
    name: '归档项目', description: '第一版', sshUsername: 'qa-user', sshPassword: password,
    envUrl: 'https://user:SECRET-URL@192.0.2.10:8443/docs?access=SECRET-QUERY',
    envRemark: 'token=SECRET-TOKEN',
  });
  const projectId = (await create.json()).project.id;
  const make = async (number: string) => {
    const response = await post('projects/versions/create', { projectId, number });
    return (await response.json()).version.id;
  };
  const first = await make('v1');
  const second = await make('v2');
  const cwd = join(ctx.workspaceRoot, projectId);
  const read = createWorkbenchContext(ctx.store.db, ctx.workspaceRoot);
  const parse = (source: string) => JSON.parse(source.slice(source.indexOf('{')));
  assert.equal(read(ctx.workspaceRoot), '');
  assert.equal(parse(read(cwd)).currentVersion.id, second);
  const choice = { projectId, versionId: first };
  assert.equal((await post('projects/ai-version', choice, other)).status, 404);
  assert.equal((await post('projects/ai-version', { projectId, versionId: 'invalid' })).status, 404);
  assert.equal((await post('projects/ai-version', choice)).status, 200);
  assert.equal(parse(read(cwd)).currentVersion.id, first);
  const binding = { ...choice, sessionId: 'first-session' };
  assert.equal((await post('projects/version-sessions', binding, other)).status, 404);
  assert.deepEqual(await (await post('projects/version-sessions', binding)).json(), { ids: ['first-session'] });
  assert.equal((await post('projects/version-sessions', { ...binding, versionId: second })).status, 409);
  const secondBinding = { projectId, versionId: second, sessionId: 'second-session' };
  assert.equal((await post('projects/version-sessions', secondBinding)).status, 200);
  assert.equal(parse(read(cwd, 'first-session')).currentVersion.id, first);
  assert.equal(parse(read(cwd, 'second-session')).currentVersion.id, second);
  assert.deepEqual(await (await post('projects/version-sessions', choice)).json(), { ids: ['first-session'] });
  const initial = parse(read(cwd)).project.testEnv;
  assert.equal(initial.ip, '192.0.2.10');
  assert.equal(initial.url, 'https://192.0.2.10:8443/docs');
  assert.equal(initial.sshUsername, undefined);
  assert.equal(initial.sshPassword, undefined);
  assert.doesNotMatch(read(cwd), /SECRET|qa-user|sshPassword|sshUsername/);

  const status = ctx.ai.status();
  ctx.ai.status = () => ({ ...status, configured: true });
  const prompts: string[] = [];
  ctx.ai.chat = async input => {
    prompts.push(input.context!);
    return { sessionId: input.sessionId!, reply: '已收到', finishReason: null };
  };
  const request = { ...choice, message: '项目进度' };
  const { sessionId } = await (await post('ai/chat', request)).json();
  assert.equal(sessionId, 'v1');
  assert.equal(ctx.store.findSession('v1')?.versionId, first);
  await post('projects/update', {
    id: projectId, description: '更新后的内容', envUrl: '[2001:db8::2]:2222',
    sshUsername: 'updated-user', sshPassword: 'new-test-password',
  });
  writeFileSync(join(cwd, 'versions', first, 'reports', 'notes.md'), 'private file body');
  assert.equal((await post('ai/chat', { ...request, sessionId })).status, 200);
  assert.equal(parse(prompts[0]!).project.description, '第一版');
  assert.equal(parse(prompts[0]!).project.testEnv.sshPassword, undefined);
  for (const text of [read(cwd), prompts[1]!]) {
    assert.equal(parse(text).project.description, '更新后的内容');
    const env = parse(text).project.testEnv;
    assert.equal(env.ip, '2001:db8::2');
    assert.equal(env.sshUsername, undefined);
    assert.equal(env.sshPassword, undefined);
    assert.equal(parse(text).artifacts.reports[0].name, 'notes.md');
    assert.doesNotMatch(text, /SECRET|private file body/);
  }
  await post('projects/update', { id: projectId, envUrl: 'test.example.invalid:2222', sshPassword: '' });
  const domain = parse(read(cwd)).project.testEnv;
  assert.equal(domain.host, 'test.example.invalid');
  assert.equal(domain.ip, '');
  assert.equal(domain.sshPassword, undefined);
  assert.equal((await post('projects/ai-version', { projectId, versionId: second })).status, 200);
  assert.equal(parse(read(cwd)).artifacts.reports.length, 0);
  assert.equal((await post('projects/versions/delete', { projectId, versionId: second })).status, 200);
  assert.equal(parse(read(cwd)).currentVersion.id, first);
});

test('AI collaboration session ids prefer version numbers and avoid collisions', async t => {
  const harness = await startHarness();
  t.after(harness.close);
  const token = await register(harness.baseUrl, 'sessionv', 'test-session-12345');
  const post = (path: string, body: object) => fetch(harness.baseUrl + '/api/user/' + path, authJson(token, body));
  const status = harness.ctx.ai.status();
  harness.ctx.ai.status = () => ({ ...status, configured: true });
  harness.ctx.ai.chat = async input => ({ sessionId: input.sessionId!, reply: '收到', finishReason: null });

  const projectId = (await (await post('projects/create', { name: '会话版本号项目' })).json()).project.id;
  const v21 = (await (await post('projects/versions/create', { projectId, number: 'v2.1' })).json()).version.id;
  const v22 = (await (await post('projects/versions/create', { projectId, number: 'v2.2' })).json()).version.id;

  const firstChat = await (await post('ai/chat', { projectId, versionId: v21, message: '分析版本' })).json();
  assert.equal(firstChat.sessionId, 'v2.1');
  assert.equal(harness.ctx.store.findSession('v2.1')?.versionId, v21);
  assert.equal((await post('ai/chat', { projectId, versionId: v21, message: '继续', sessionId: 'v2.1' })).status, 200);

  const secondChat = await (await post('ai/chat', { projectId, versionId: v21, message: '新对话' })).json();
  assert.equal(secondChat.sessionId, 'v2.1-2');
  assert.equal(harness.ctx.store.findSession('v2.1-2')?.versionId, v21);
  const otherVersion = await (await post('ai/chat', { projectId, versionId: v22, message: '另一个版本' })).json();
  assert.equal(otherVersion.sessionId, 'v2.2');
  assert.equal(harness.ctx.store.findSession('v2.2')?.versionId, v22);

  const otherProject = (await (await post('projects/create', { name: '另一个会话项目' })).json()).project.id;
  const otherV21 = (await (await post('projects/versions/create', { projectId: otherProject, number: 'v2.1' })).json()).version.id;
  const collided = await (await post('ai/chat', { projectId: otherProject, versionId: otherV21, message: '跨项目同版本号' })).json();
  assert.equal(collided.sessionId, 'v2.1-3');
  assert.equal(harness.ctx.store.findSession('v2.1-3')?.projectId, otherProject);

  assert.equal((await post('ai/chat', { projectId, versionId: v21, message: '非法会话', sessionId: 'bad/id' })).status, 400);
});

test('product versions isolate same-name documents, history, and links', async t => {
  const harness = await startHarness();
  t.after(harness.close);
  const token = await register(harness.baseUrl, 'versionowner', 'test-documents-123');
  const base = harness.baseUrl + '/api/user/projects/';
  const post = (path: string, data: object) => fetch(base + path, authJson(token, data));
  const headers = { Authorization: 'Bearer ' + token };
  const create = async () => (await (await post('create', { name: '文档归档' })).json()).project.id;
  const projectId = await create();
  const getDetail = async (versionId = '') => (await fetch(base + 'detail?id=' + projectId +
    (versionId ? '&versionId=' + versionId : ''), { headers })).json();
  assert.equal((await getDetail()).selectedVersionId, null);
  const upload = (versionId: string | undefined, kind: 'report' | 'patch', text: string) =>
    post('artifacts/upload', { projectId, versionId, kind, fileName: kind === 'report' ? 'notes.md' : 'delivery.txt',
      contentBase64: Buffer.from(text).toString('base64') });
  assert.equal((await upload(undefined, 'report', 'none')).status, 400);
  const make = async (number: string) => {
    const response = await post('versions/create', { projectId, number });
    assert.equal(response.status, 201);
    return (await response.json()).version.id;
  };
  const a = await make('v1.0');
  const b = await make('v2.0');
  const changeStage = { projectId, versionId: a, pipelineStage: 'patch_dev' };
  assert.equal((await post('versions/stage', { ...changeStage, versionId: undefined })).status, 400);
  assert.equal((await post('versions/stage', { ...changeStage, pipelineStage: 'unknown' })).status, 400);
  assert.equal((await post('versions/stage', { ...changeStage, projectId: await create() })).status, 404);
  assert.equal((await post('versions/stage', changeStage)).status, 200);
  const stages = async () => (await getDetail()).productVersions
    .map(({ id, pipelineStage }: { id: string; pipelineStage: string }) => [id, pipelineStage]);
  assert.deepEqual(await stages(), [[b, 'vuln_scan'], [a, 'patch_dev']]);
  assert.equal((await getDetail()).versions[0].productVersionId, a);
  const dir = join(harness.ctx.workspaceRoot, projectId, 'versions', a);
  writeFileSync(join(dir, 'reports', 'notes.md'), 'document ' + a);
  writeFileSync(join(dir, 'patches', 'delivery.txt'), 'delivery');
  const generated = await getDetail(a);
  assert.equal(generated.artifacts.reports[0].name, 'notes.md');
  assert.equal(generated.artifacts.patches[0].name, 'delivery.txt');
  assert.deepEqual((await getDetail(b)).artifacts, { reports: [], patches: [] });
  assert.equal((await post('versions/create', { projectId, number: ' V1.0 ' })).status, 409);
  assert.equal((await post('versions/create', { projectId, number: ' ' })).status, 400);
  assert.equal((await post('versions/update', { projectId: await create(), versionId: a, number: 'v3' })).status, 404);
  assert.equal((await upload(undefined, 'report', 'none')).status, 400);
  const link = { projectId, reportFile: 'notes.md', patchFile: 'delivery.txt' };
  for (const versionId of [a, b]) {
    if (versionId === b) {
      assert.equal((await upload(versionId, 'report', 'document ' + versionId)).status, 201);
      assert.equal((await post('patch-links/add', { ...link, versionId })).status, 400);
      assert.equal((await upload(versionId, 'patch', 'delivery')).status, 201);
    }
    assert.equal((await post('patch-links/add', { ...link, versionId })).status, 201);
  }
  const one = await getDetail(a);
  const two = await getDetail();
  assert.equal(two.selectedVersionId, b);
  assert.equal(one.scans.length, 1);
  assert.equal(one.scans[0].versionId, a);
  assert.equal(two.artifacts.reports[0].versionId, b);
  assert.notEqual(one.scans[0].id, two.scans[0].id);
  const labels = { projectId, versionId: a, scanId: one.scans[0].id, scanTool: '内部审计', scanDate: '2026-12-10' };
  assert.equal((await post('scans/labels', { ...labels, versionId: b })).status, 404);
  assert.equal((await post('scans/labels', { ...labels, scanDate: '2026-02-30' })).status, 400);
  assert.equal((await post('scans/labels', labels)).status, 200);
  assert.equal((await getDetail(a)).scans[0].scanDate, labels.scanDate);
  assert.equal((await getDetail(a)).scans[0].scanTool, labels.scanTool);
  assert.equal((await getDetail(b)).scans[0].scanTool, undefined);
  assert.equal((await post('scans/delete', { projectId, versionId: b, scanId: one.scans[0].id })).status, 404);
  assert.equal((await post('patch-links/remove', { projectId, versionId: b, linkId: one.patchLinks[0].id })).status, 404);
  assert.equal((await post('versions/delete', { projectId, versionId: a })).status, 409);
  assert.equal((await post('versions/update', { projectId, versionId: a, number: 'v1.1' })).status, 200);
  const download = await fetch(base + 'artifacts/download?id=' + projectId + '&versionId=' + a +
    '&kind=report&name=notes.md', { headers });
  assert.equal(await download.text(), 'document ' + a);
  assert.equal((await post('artifacts/delete', { projectId, versionId: a, kind: 'report', name: 'notes.md' })).status, 200);
  assert.equal((await getDetail(a)).patchLinks.length, 0);
  assert.equal(harness.ctx.store.db.prepare('SELECT 1 FROM report_labels WHERE scan_id=?').get(labels.scanId), undefined);
  assert.equal((await getDetail(b)).patchLinks.length, 1);
  assert.equal((await getDetail(b)).scans[0].id, two.scans[0].id);
  const empty = await make('v3');
  assert.equal((await post('versions/delete', { projectId, versionId: empty })).status, 200);
  assert.equal((await getDetail()).project.version, 'v2.0');
  assert.equal((await post('release', { ...link, versionId: a })).status, 400);
  assert.equal((await post('release', { ...link, versionId: b })).status, 200);
  assert.equal((await getDetail()).versions[0].productVersionId, b);
  assert.deepEqual(await stages(), [[b, 'release'], [a, 'patch_dev']]);
});

test('version stage migration preserves attributed releases and runs only once', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vulnsight-stage-'));
  const dbPath = join(dir, 'portal.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = createApp({ dbPath, seed: true, workspaceRoot: dir });
  const at = FIXED_NOW.toISOString();
  const { db } = original.store;
  const project = insertTestProject(original.store, { version: 'v1' });
  original.store.saveProductVersion({
    id: 'next', projectId: project.id, number: 'next', description: '', createdAt: at, updatedAt: at,
    pipelineStage: 'vuln_scan', stageUpdatedAt: at,
  });
  original.store.addVersion(project.id, project.user_id, {
    productVersionId: project.id, action: 'release', stage: 'release', status: 'patch_released', createdAt: at,
  });
  original.store.updateProject(project.id, project.user_id, { pipelineStage: 'release', stageUpdatedAt: at });
  db.exec('ALTER TABLE product_versions DROP COLUMN pipeline_stage; ALTER TABLE product_versions DROP COLUMN stage_updated_at');
  await original.close();

  const migrated = new Store(dbPath);
  const stages = (store: Store) => store.listProductVersions(project.id).map(v => v.pipelineStage);
  try {
    assert.deepEqual(stages(migrated), ['vuln_scan', 'release']);
    migrated.setProductVersionStage(project.id, 'next', 'patch_dev', at);
  } finally {
    migrated.close();
  }
  const reopened = new Store(dbPath);
  try {
    assert.deepEqual(stages(reopened), ['patch_dev', 'release']);
  } finally {
    reopened.close();
  }
});

test('managed patch releases require two independent clean scans and the installed archive', async t => {
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const harness = await startHarness();
  t.after(harness.close);
  const token = await register(harness.baseUrl, 'patchtest', 'test-patch-12345');
  const base = harness.baseUrl + '/api/user/projects/';
  const post = (path: string, body: object) => fetch(base + path, authJson(token, body));
  const target = '192.0.2.10';
  const projectId = (await (await post('create', { name: '补丁验证', envUrl: target })).json()).project.id;
  const versionId = (await (await post('versions/create', { projectId, number: 'v1' })).json()).version.id;
  const ids = { projectId, versionId };
  const headers = { Authorization: 'Bearer ' + token };
  const detail = async () => (await fetch(base + 'detail?id=' + projectId + '&versionId=' + versionId, { headers })).json();
  const folder = join(harness.ctx.workspaceRoot, projectId, 'versions', versionId);
  const script = join(import.meta.dirname, '../../skills/vuln-patch-mg/scripts/workflow.mjs');
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [script, folder, ...args],
    { encoding: 'utf8', stdio: 'pipe' }));
  const scan = (phase: string, id: string, severity: string) => {
    run('started', id);
    const now = new Date();
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    const path = join(folder, 'result.json');
    writeFileSync(path, JSON.stringify({
      policy: { verified: true, policy_id: 4, published_through: day, modified_through: day },
      result: { target, scan_id: id, simulated: false, complete: true, status: 'completed',
        start_time: now, end_time: now, hosts: [{ host: target, credentialed: true }],
        summary: { total_hosts: 1, total_vulnerabilities: 1 },
        vulnerabilities: [{ plugin_id: 10, name: '</script><img src=x>', count: 3, severity,
          plugin_output: 'Path : /opt/demo.jar' }] },
    }));
    return run(phase, path);
  };
  run('begin', target);
  assert.equal((await post('release', ids)).status, 409);
  assert.equal((await post('versions/stage', { ...ids, pipelineStage: 'release' })).status, 409);
  const baseline = scan('baseline', '10', 'high').reports.baseline.name;
  const afterBaseline = await detail();
  assert.equal(afterBaseline.productVersions.find((v: { id: string }) => v.id === versionId).pipelineStage, 'vuln_report');
  run('report');
  const initial = await detail();
  assert.equal(initial.productVersions.find((v: { id: string }) => v.id === versionId).pipelineStage, 'patch_dev');
  assert.equal(initial.scans[0].severity.high, 3);
  assert.equal(initial.scans[0].scanTool, 'Nessus');
  const html = await fetch(base + 'artifacts/download?id=' + projectId + '&versionId=' + versionId +
    '&kind=report&inline=1&name=' + encodeURIComponent(baseline), { headers });
  assert.equal(html.status, 200);
  const text = await html.text();
  assert.match(text, /demo.jar/);
  assert.doesNotMatch(text, /<img src=x>|192\.168\.200\.102/);
  const patchFile = 'fix.tar.gz';
  const patch = join(folder, 'patches', patchFile);
  writeFileSync(patch, 'fixture');
  const hash = createHash('sha256').update('fixture').digest('hex');
  run('package', patchFile, hash);
  run('install', hash);
  assert.equal(scan('first', '11', 'medium').next, 'package');
  assert.equal((await post('release', ids)).status, 409);
  run('package', patchFile, hash);
  run('install', hash);
  scan('first', '12', 'low');
  assert.throws(() => run('reinstall', hash));
  run('restore', 'ops-42');
  assert.throws(() => run('reinstall', 'wrong'));
  run('reinstall', hash);
  assert.equal((await post('release', ids)).status, 409);
  const reportFile = scan('second', '13', 'info').reports.second.name;
  const payload = { ...ids, patchFile, reportFile };
  assert.equal((await detail()).patchWorkflow.ready, true);
  writeFileSync(patch, 'modified');
  assert.equal((await post('release', payload)).status, 409);
  writeFileSync(patch, 'fixture');
  assert.equal((await post('release', payload)).status, 200);
});

test('workflow stage stays in scanning until a completed scan and its raw results are persisted', async t => {
  const { execFileSync } = await import('node:child_process');
  const harness = await startHarness();
  t.after(harness.close);
  const token = await register(harness.baseUrl, 'stagtest', 'test-stage-12345');
  const base = harness.baseUrl + '/api/user/projects/';
  const post = (path: string, body: object) => fetch(base + path, authJson(token, body));
  const headers = { Authorization: 'Bearer ' + token };
  const target = '192.0.2.11';
  const projectId = (await (await post('create', { name: '阶段验证', envUrl: target })).json()).project.id;
  const versionId = (await (await post('versions/create', { projectId, number: 'v1' })).json()).version.id;
  const detail = async () => (await fetch(base + 'detail?id=' + projectId + '&versionId=' + versionId, { headers })).json();
  const stageOf = async () => {
    const data = await detail();
    return {
      stage: data.productVersions.find((v: { id: string }) => v.id === versionId).pipelineStage,
      message: data.patchWorkflow?.message as string | undefined,
      summaryStage: data.versionSummaries.find((v: { versionId: string }) => v.versionId === versionId).pipelineStage,
      scans: data.scans as unknown[],
    };
  };
  const folder = join(harness.ctx.workspaceRoot, projectId, 'versions', versionId);
  const script = join(import.meta.dirname, '../../skills/vuln-patch-mg/scripts/workflow.mjs');
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [script, folder, ...args],
    { encoding: 'utf8', stdio: 'pipe' }));
  const resultPath = join(folder, 'result.json');
  const writeResult = (id: string, overrides: { status?: string; complete?: boolean } = {}) => {
    const now = new Date();
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    writeFileSync(resultPath, JSON.stringify({
      policy: { verified: true, policy_id: 4, published_through: day, modified_through: day },
      result: {
        target, scan_id: id, simulated: false, complete: overrides.complete ?? true,
        status: overrides.status ?? 'completed', start_time: now, end_time: now,
        hosts: [{ host: target, credentialed: true }],
        summary: { total_hosts: 1, total_vulnerabilities: 1 },
        vulnerabilities: [{ plugin_id: 10, name: 'demo', count: 1, severity: 'high', plugin_output: 'Path : /opt/demo.jar' }],
      },
    }));
  };

  run('begin', target);
  assert.equal((await stageOf()).stage, 'vuln_scan');
  run('started', '21');
  const scanning = await stageOf();
  assert.equal(scanning.stage, 'vuln_scan');
  assert.equal(scanning.summaryStage, 'vuln_scan');
  assert.match(scanning.message ?? '', /漏洞扫描中/);

  writeResult('21', { status: 'running' });
  assert.throws(() => run('baseline', resultPath), /已完成真实扫描/);
  assert.equal((await stageOf()).stage, 'vuln_scan');

  writeResult('21', { complete: false });
  const incomplete = run('baseline', resultPath);
  assert.equal(incomplete.next, 'baseline');
  assert.equal(incomplete.reports.baseline.valid, false);
  const afterIncomplete = await stageOf();
  assert.equal(afterIncomplete.stage, 'vuln_scan');
  assert.match(afterIncomplete.message ?? '', /扫描覆盖未核实/);

  run('started', '22');
  writeResult('22');
  const baselineState = run('baseline', resultPath);
  assert.equal(baselineState.next, 'report');
  assert.equal(baselineState.reports.baseline.raw, '.vuln-patch-mg-raw/baseline-22.json');
  const rawPath = join(folder, baselineState.reports.baseline.raw);
  const rawContent = readFileSync(rawPath, 'utf8');
  const ready = await stageOf();
  assert.equal(ready.stage, 'vuln_report');
  assert.equal(ready.summaryStage, 'vuln_report');
  assert.match(ready.message ?? '', /核对漏洞分析报告/);
  assert.equal(ready.scans.length, 2);

  writeFileSync(rawPath, rawContent.replace('"complete":true', '"complete":false'));
  assert.throws(() => run('report'), /原始扫描结果/);
  const tampered = await stageOf();
  assert.equal(tampered.stage, 'vuln_scan');
  assert.match(tampered.message ?? '', /等待初扫扫描任务完成且原始扫描结果完整入库/);

  writeFileSync(rawPath, rawContent);
  assert.equal((await stageOf()).stage, 'vuln_report');
  assert.equal(run('report').next, 'package');
  assert.equal((await stageOf()).stage, 'patch_dev');
});

test('version workflow returns native prompt and supports start, pause, resume and conflict guards', async () => {
  const harness = await startHarness();
  try {
    const token = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const auth = { Authorization: `Bearer ${token}` };
    const post = (path: string, body: unknown) =>
      fetch(`${harness.baseUrl}/api/user/${path}`, authJson(token, body));
    const waitFor = async (
      predicate: () => boolean | Promise<boolean>,
      timeout = 1000,
    ) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if (await predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error('waitFor timed out');
    };
    const create = await post('projects/create', { name: '流程项目', version: 'v1.0' });
    assert.equal(create.status, 201);
    const projectId = (await create.json()).project.id as string;
    const initialDetail = (await (await fetch(
      `${harness.baseUrl}/api/user/projects/detail?id=${projectId}`, { headers: auth },
    )).json()) as {
      selectedVersionId: string;
      productVersions: Array<{ id: string; number: string }>;
    };
    const versionId = initialDetail.selectedVersionId;
    const versionNumber = initialDetail.productVersions[0]!.number;
    const workflowUrl = `${harness.baseUrl}/api/user/projects/workflow`;

    const statusOf = async () => {
      const response = await fetch(`${workflowUrl}/status?projectId=${projectId}&versionId=${versionId}`, { headers: auth });
      assert.equal(response.status, 200);
      return ((await response.json()) as {
        workflow: { status: string; sessionId?: string; message: string; error: string; revision: number };
      }).workflow;
    };
    const messagesOf = async (sessionId: string) => {
      const response = await fetch(`${harness.baseUrl}/api/user/sessions/messages?sessionId=${sessionId}`, { headers: auth });
      assert.equal(response.status, 200);
      return ((await response.json()) as {
        session: { kind?: string; versionId?: string; title: string };
        messages: Array<{ role: string; content: string }>;
      });
    };

    assert.equal((await statusOf()).status, 'idle');
    harness.ctx.ai.status = () => ({
      configured: false,
      missing: ['DSH_HOME'],
      profile: 'sdk',
      provider: 'deepseek-official',
      model: 'test-model',
      dshHomeConfigured: false,
      dshBinConfigured: false,
      apiKeyProvided: false,
      hint: '请配置 DSH_HOME',
    });
    const unconfigured = await post('projects/workflow/start', { projectId, versionId });
    assert.equal(unconfigured.status, 503);
    assert.deepEqual(await statusOf(), {
      projectId, versionId, status: 'idle', message: '尚未启动', error: '', revision: 0, updatedAt: '',
    });

    harness.ctx.ai.status = () => ({
      configured: true,
      missing: [],
      profile: 'default',
      provider: 'deepseek',
      model: 'test-model',
      dshHomeConfigured: true,
      dshBinConfigured: true,
      apiKeyProvided: true,
    });
    const chatCalls: unknown[] = [];
    harness.ctx.ai.chat = async (input) => {
      chatCalls.push(input);
      return { sessionId: input.sessionId ?? 'unused', reply: '不应由服务端直接触发', finishReason: 'stop' };
    };

    const firstStart = await post('projects/workflow/start', { projectId, versionId });
    assert.equal(firstStart.status, 200);
    const started = (await firstStart.json()) as {
      workflow: { status: string; sessionId?: string; message: string };
      prompt: string;
    };
    assert.equal(started.workflow.status, 'running');
    assert.equal(started.workflow.sessionId, undefined);
    assert.equal(chatCalls.length, 0, '启动仅返回上下文 prompt，不应由服务端直接调用 AI');
    assert.match(started.prompt, /^\/goal /);
    assert.ok(started.prompt.startsWith(`/goal [VulnInsight ${projectId}/${versionId}] `));
    assert.match(started.prompt, /整理已有报告/);
    assert.doesNotMatch(started.prompt, /sshPassword|sshUsername/);
    assert.ok(started.prompt.includes(`版本「${versionNumber}」`));
    assert.match(started.prompt, /漏洞处理流程任务/);
    assert.match(started.prompt, /项目资料/);
    assert.match(started.prompt, /"productVersion"|"name"|流程项目/);
    assert.ok(started.prompt.length > 300);

    const duplicate = await post('projects/workflow/start', { projectId, versionId });
    assert.equal(duplicate.status, 409);
    assert.match(((await duplicate.json()) as { error: string }).error, /运行中/);

    const detail = (await (await fetch(
      `${harness.baseUrl}/api/user/projects/detail?id=${projectId}&versionId=${versionId}`, { headers: auth },
    )).json()) as {
      workflow: { status: string; sessionId?: string };
      sessions: Array<{ id: string; kind?: string; versionId?: string }>;
    };
    assert.equal(detail.workflow.status, 'running');
    assert.equal(detail.workflow.sessionId, undefined);
    assert.equal(detail.sessions.some(item => item.kind === 'workflow'), false);

    const pause = await post('projects/workflow/pause', { projectId, versionId });
    assert.equal(pause.status, 200);
    const paused = ((await pause.json()) as { workflow: { status: string; message: string } }).workflow;
    assert.equal(paused.status, 'paused');
    assert.match(paused.message, /暂停/);
    assert.equal((await post('projects/workflow/pause', { projectId, versionId })).status, 409);
    const startWhilePaused = await post('projects/workflow/start', { projectId, versionId });
    assert.equal(startWhilePaused.status, 409);
    assert.match(((await startWhilePaused.json()) as { error: string }).error, /已暂停/);
    assert.equal((await statusOf()).status, 'paused');

    const resume = await post('projects/workflow/resume', { projectId, versionId });
    assert.equal(resume.status, 200);
    assert.equal(((await resume.json()) as { workflow: { status: string } }).workflow.status, 'running');
    assert.equal((await post('projects/workflow/resume', { projectId, versionId })).status, 409);
    assert.equal((await statusOf()).status, 'running');

    const longMessage = '上'.repeat(9000);
    const longChat = await fetch(`${harness.baseUrl}/api/user/ai/chat`, authJson(token, {
      projectId,
      message: longMessage,
    }));
    assert.equal(longChat.status, 200);
    await longChat.text();
  } finally {
    await harness.close();
  }
});
