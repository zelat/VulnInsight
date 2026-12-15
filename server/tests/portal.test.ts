import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, type AppContext } from '../src/app.js';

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

    const adminProjectId = (
      harness.ctx.store.listAllProjects().find((row) => row.user_id !== 2)!
    ).id;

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
