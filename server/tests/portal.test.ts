import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, type AppContext } from '../src/app.js';
import { Store } from '../src/db.js';
import { createWorkbenchContext } from '../src/project-context.js';
import type { RemediationSnapshotDto } from '../src/types.js';
import type { PolicyCredentialSync } from '../src/workflow-service.js';
import { versionDir } from '../src/workspace.js';
import { insertTestProject } from './fixtures/project.js';

const FIXED_NOW = new Date('2026-12-15T08:00:00.000Z');

const COVERAGE_TEMPLATE_MARKER = '<!-- vuln-patch-mg:coverage-report-template:v1.0 -->';

function standardPatchBytes() {
  const work = mkdtempSync(join(tmpdir(), 'patch-fixture-'));
  const rootName = 'UBT-B001-P001-CUMULATIVE';
  const root = join(work, rootName);
  const files: Record<string, string> = {
    'README.md': '# 使用说明\n',
    'release-note.md': '# 补丁发布说明 UBT-B001-P001\n',
    'packages/deb/demo_1.0-2_amd64.deb': 'deb-fixture',
    'repo/deb/Packages': 'Package: demo\nVersion: 1.0-2\nArchitecture: amd64\nFilename: packages/deb/demo_1.0-2_amd64.deb\n\n',
    'repo/deb/Release': 'Origin: Ubuntu\nLabel: UBT-B001-P001\nSuite: offline\nCodename: B001\nArchitectures: amd64\n',
    'scripts/precheck.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho precheck\n',
    'scripts/backup.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho backup\n',
    'scripts/install.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho install\n',
    'scripts/verify.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho verify\n',
    'scripts/rollback.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho rollback\n',
    'security/cve-list.json': JSON.stringify({ patch_id: 'UBT-B001-P001', os_family: 'deb', vulnerabilities: [] }),
    'security/advisory.json': JSON.stringify({ patch_id: 'UBT-B001-P001', os_family: 'deb', advisories: [] }),
    'security/sbom.json': JSON.stringify({ bomFormat: 'CycloneDX', components: [] }),
    'metadata/source-versions.json': JSON.stringify({
      patch_id: 'UBT-B001-P001', os_family: 'deb', baseline: 'B001', target_version: 'P001', supported_sources: ['B000'],
    }),
    'metadata/target-packages.list': 'demo|amd64|1.0-2\n',
    'policy/compatibility-matrix.json': JSON.stringify({ patch_id: 'UBT-B001-P001' }),
    'policy/service-restart.json': JSON.stringify({ patch_id: 'UBT-B001-P001' }),
    'policy/rollback-policy.json': JSON.stringify({ patch_id: 'UBT-B001-P001' }),
  };
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(root, rel);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, content);
    }
    const list = (rel: string): string[] => readdirSync(join(root, rel)).flatMap((name) => {
      const childRel = `${rel}/${name}`;
      return statSync(join(root, childRel)).isDirectory() ? list(childRel) : [childRel];
    });
    const protectedFiles = ['packages', 'repo', 'scripts', 'security', 'metadata'].flatMap(list).sort();
    const sums = protectedFiles.map((rel) => `${createHash('sha256').update(readFileSync(join(root, rel))).digest('hex')}  ${rel}`).join('\n') + '\n';
    writeFileSync(join(root, 'SHA256SUMS'), sums);
    const manifest = {
      patch_id: 'UBT-B001-P001',
      patch_name: '演示补丁',
      patch_type: 'cumulative',
      baseline: 'B001',
      target_version: 'P001',
      os_family: 'deb',
      os_name: 'Ubuntu',
      os_version: '24.04 LTS',
      architecture: 'amd64',
      package_manager: 'apt',
      package_dir: 'packages/deb',
      repo_dir: 'repo/deb',
      supported_products: ['V1.0.0'],
      source_versions_file: 'metadata/source-versions.json',
      target_packages_file: 'metadata/target-packages.list',
      checksum_file: 'SHA256SUMS',
      checksum_file_sha256: createHash('sha256').update(sums).digest('hex'),
      reboot_required: false,
      rollback_supported: true,
      package_count: 1,
      fixed_cve_count: 0,
      release_date: '2026-12-15',
    };
    writeFileSync(join(root, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(join(root, 'manifest.sig'), 'fixture-signature');
    const out = join(work, 'patch.tar.gz');
    execFileSync('bash', ['-c', `tar --mtime=@0 --owner=0 --group=0 --numeric-owner --sort=name -cf - -C "${work}" "${rootName}" | gzip -n -9 > "${out}"`]);
    return readFileSync(out);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function standardCoverageReport(note = '- 已覆盖目标漏洞') {
  return `${COVERAGE_TEMPLATE_MARKER}
# 演示产品 v1 补丁覆盖与阻塞报告

> 本报告为 vuln-patch-mg 流程节点「补丁制作 → 补丁覆盖与阻塞报告」的强制产出，供用户确认接收或退回补丁。

## 基本信息

| 项目 | 内容 |
| --- | --- |
| 项目 / 产品 | 演示产品（项目 ID \`p1\`） |
| 版本 | v1（版本 ID \`v1\`） |
| 测试目标 | \`10.0.0.1\`（单目标，已授权） |
| 目标系统 | Ubuntu 24.04 LTS，amd64 |
| 初扫任务 | Nessus 策略 4，扫描 ID \`1\` |
| 初扫时间 | 2026-12-15T00:00:00Z |
| 初扫结果 | ${note} |
| 补丁归档 | \`fix.tar.gz\` |
| 补丁 SHA-256 | \`${'a'.repeat(64)}\` |
| 补丁大小 | 1,024 字节 |
| Platform | \`ubuntu 24.04 amd64\` |
| 制包/试装日期 | 2026-12-15 |

## 补丁覆盖范围

### 一、覆盖总体

- 补丁在**全新的一次性构建克隆**（非复用旧归档）中制作，构建目录 \`build-1\`。
- 归档包含：\`install.sh\`、\`platform\`、\`packages/\`。
- ${note}
- 与目标基线逐条比对（\`dpkg --compare-versions\`）：1 条升级。
- 安全更新覆盖：已覆盖 1 条 USN。
- 无兼容处理说明。
- 归档校验：通过。

### 二、已修复软件包清单（目标版本 → 补丁版本）

> 共 1 个唯一软件包。

| 软件包 | 目标已安装版本 | 补丁版本 | 架构 |
| --- | --- | --- | --- |
| demo | 1.0-1 | 1.0-2 | amd64 |

### 三、覆盖的 USN 安全公告清单

- 已覆盖：1 条；未覆盖：0 条。

| 插件 ID | 级别 | 公告 | 覆盖状态 |
| --- | --- | --- | --- |
| 1 | 高危 | 演示公告 | 已覆盖 |

### 四、覆盖的组件/路径

- 覆盖系统软件包管理路径。
- 覆盖系统安全域。
- **未覆盖路径/组件**：无。

## 阻塞点说明

以下阻塞点不在可修复范围内。

### 一、内核（未覆盖）

- 内核不在补丁范围。
- 已锁定内核包。
- 阻塞原因：无可用内核安全更新。

### 二、系统安全更新缺口（0 条 USN 未覆盖）

| 插件 ID | 级别 | 公告 | 未覆盖原因 |
| --- | --- | --- | --- |
| 1 | 低危 | 演示公告 | 无缺口 |

- 处理建议：无。

### 三、应用自带组件（非 dpkg 管理，无法由 Ubuntu 补丁覆盖）

应用自带组件不在系统补丁范围内。

| 类别 | 插件数 | 严重 | 高危 | 中危 | 阻断级实例 | 典型发现示例 |
| --- | --- | --- | --- | --- | --- | --- |
| 演示组件 | 1 | 0 | 1 | 0 | 1 | 演示发现 |

- 典型组件：演示组件。
- 其他组件与插件：无。
- 处理建议：由应用维护方升级。

### 四、其他发现（无路径证据等）

- 无其他发现。
- 配置项需单独处理。

## 风险评估

### 一、残留风险等级

- **综合残留风险等级：低**。
- 依据：补丁覆盖全部目标 USN。

### 二、影响范围

- 主机：演示主机。
- 暴露面：系统层已收敛。

### 三、结论

- 本补丁可作为系统软件包安全基线补丁使用。
- 不构成完整漏洞修复的部分已说明。
- 建议：确认接收并进入安装与复扫验证。
`;
}

interface Harness {
  ctx: AppContext;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startHarness(options: { syncPolicyCredentials?: PolicyCredentialSync } = {}): Promise<Harness> {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'vulnsight-portal-'));
  const ctx = createApp({
    dbPath: ':memory:',
    seed: true,
    workspaceRoot,
    now: () => FIXED_NOW,
    syncPolicyCredentials: options.syncPolicyCredentials,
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
    const { createHash } = await import('node:crypto');
    const uploadPatchBody = (await uploadPatch.json()) as { artifact: { sha256?: string } };
    assert.equal(
      uploadPatchBody.artifact.sha256,
      createHash('sha256').update('--- a/app.ts\n+++ b/app.ts\n').digest('hex'),
    );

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

test('all authenticated users can view and manage shared projects with sanitized dashboard output', async () => {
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

    const adminProjectId = insertTestProject(harness.ctx.store, { version: 'v1' }).id;

    // Every authenticated user can see and operate every project.
    const detailShared = await fetch(
      `${harness.baseUrl}/api/user/projects/detail?id=${adminProjectId}`,
      { headers: { Authorization: `Bearer ${normalToken}` } },
    );
    assert.equal(detailShared.status, 200);

    const updateShared = await fetch(
      `${harness.baseUrl}/api/user/projects/update`,
      authJson(normalToken, { id: adminProjectId, name: '共享修改' }),
    );
    assert.equal(updateShared.status, 200);

    const uploadShared = await fetch(
      `${harness.baseUrl}/api/user/projects/artifacts/upload`,
      authJson(normalToken, {
        projectId: adminProjectId,
        kind: 'report',
        fileName: 'x.html',
        contentBase64: Buffer.from('<html></html>').toString('base64'),
      }),
    );
    assert.equal(uploadShared.status, 201);

    const deleteTarget = insertTestProject(harness.ctx.store).id;
    const deleteShared = await fetch(
      `${harness.baseUrl}/api/user/projects/delete`,
      authJson(normalToken, { id: deleteTarget }),
    );
    assert.equal(deleteShared.status, 200);

    // The project list is shared, while dashboard output remains sanitized.
    const sharedList = (await (
      await fetch(`${harness.baseUrl}/api/user/projects`, {
        headers: { Authorization: `Bearer ${normalToken}` },
      })
    ).json()) as { projects: Array<{ id: string; testEnv: { sshPassword: string } }> };
    const owned = sharedList.projects.find((item) => item.id === projectId)!;
    assert.equal(owned.testEnv.sshPassword, 'secret-pass');
    assert.equal(sharedList.projects.some((item) => item.id === adminProjectId), true);

    const adminDashboard = await (
      await fetch(`${harness.baseUrl}/api/admin/projects/dashboard`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).text();
    assert.equal(adminDashboard.includes('secret-pass'), false);
    assert.equal(adminDashboard.includes('normal.internal'), false);
    const normalDashboard = await fetch(`${harness.baseUrl}/api/admin/projects/dashboard`, {
      headers: { Authorization: `Bearer ${normalToken}` },
    });
    assert.equal(normalDashboard.status, 200);
    assert.equal((await normalDashboard.text()).includes('secret-pass'), false);

    // Project session history is shared with all authenticated users.
    const adminUserId = harness.ctx.store.findUserByUsername('admin')!.id;
    harness.ctx.store.createSession(
      'session-shared',
      adminProjectId,
      adminUserId,
      '管理员会话',
      FIXED_NOW.toISOString(),
    );
    harness.ctx.store.addMessage('session-shared', 'user', '分析项目风险', FIXED_NOW.toISOString());
    const messagesShared = await fetch(
      `${harness.baseUrl}/api/user/sessions/messages?sessionId=session-shared`,
      { headers: { Authorization: `Bearer ${normalToken}` } },
    );
    assert.equal(messagesShared.status, 200);
    const messagesBody = (await messagesShared.json()) as { messages: Array<{ content: string }> };
    assert.equal(messagesBody.messages[0]!.content, '分析项目风险');
    const messagesAllowed = await fetch(
      `${harness.baseUrl}/api/user/sessions/messages?sessionId=session-shared`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(messagesAllowed.status, 200);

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

    const chatShared503 = await fetch(
      `${harness.baseUrl}/api/user/ai/chat`,
      authJson(normalToken, { projectId: adminProjectId, message: '共享项目对话' }),
    );
    assert.equal(chatShared503.status, 503);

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
  assert.equal((await post('projects/ai-version', choice, other)).status, 200);
  assert.equal((await post('projects/ai-version', { projectId, versionId: 'invalid' })).status, 404);
  assert.equal((await post('projects/ai-version', choice)).status, 200);
  assert.equal(parse(read(cwd)).currentVersion.id, first);
  const binding = { ...choice, sessionId: 'first-session' };
  assert.equal((await post('projects/version-sessions', binding, other)).status, 200);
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
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    const date = new Date(today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - 1);
    const day = date.toISOString().slice(0, 10);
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
  const baselineSummary = afterBaseline.versionSummaries.find((v: { versionId: string }) => v.versionId === versionId);
  assert.equal(baselineSummary.reports[0].phase, 'baseline');
  assert.equal(baselineSummary.reports[0].scan.severity.high, 3);
  assert.match(baselineSummary.reports[0].scan.scanDate, /^\d{4}-\d{2}-\d{2}$/);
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
  const patchBytes = standardPatchBytes();
  writeFileSync(patch, patchBytes);
  const hash = createHash('sha256').update(patchBytes).digest('hex');
  const coverageName = '补丁覆盖与阻塞报告-v1.md';
  const writeCoverage = () => writeFileSync(join(folder, 'reports', coverageName),
    standardCoverageReport('- 已覆盖本次高危与中危漏洞'));
  writeCoverage();
  assert.equal(run('package', patchFile, hash, coverageName).next, 'coverage');
  const pendingReview = await detail();
  assert.equal(pendingReview.patchWorkflow.stage, 'patch_review');
  assert.equal(pendingReview.patchWorkflow.review.status, 'pending');
  assert.equal(pendingReview.versionSummaries.find((v: { versionId: string }) => v.versionId === versionId)
    .coverageReport.name, coverageName);
  assert.equal(run('accept').next, 'install');
  run('install', hash);
  assert.equal(scan('first', '11', 'medium').next, 'package');
  assert.equal((await post('release', ids)).status, 409);
  writeCoverage();
  assert.equal(run('package', patchFile, hash, coverageName).next, 'coverage');
  assert.equal(run('accept').next, 'install');
  run('install', hash);
  scan('first', '12', 'low');
  assert.throws(() => run('reinstall', hash));
  run('restore', 'ops-42');
  assert.throws(() => run('reinstall', 'wrong'));
  run('reinstall', hash);
  assert.equal((await post('release', ids)).status, 409);
  const reportFile = scan('second', '13', 'info').reports.second.name;
  const payload = { ...ids, patchFile, reportFile };
  const finalDetail = await detail();
  assert.equal(finalDetail.patchWorkflow.ready, true);
  assert.equal(finalDetail.patchWorkflow.review.status, 'accepted');
  assert.equal(finalDetail.patchWorkflow.coverageReport.name, coverageName);
  const finalSummary = finalDetail.versionSummaries.find((v: { versionId: string }) => v.versionId === versionId);
  assert.equal(finalSummary.coverageReport.name, coverageName);
  assert.ok(finalSummary.reports.every((report: { file: { name: string } }) => report.file.name !== coverageName));
  const phases = finalSummary.reports.map((report: { phase: string }) => report.phase);
  assert.ok(phases.includes('baseline'));
  assert.ok(phases.includes('first'));
  assert.ok(phases.includes('second'));
  for (const report of finalSummary.reports) {
    assert.ok(report.file.name);
    assert.match(report.scan.scanDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(report.scan.totalFindings > 0);
  }
  const progressResponse = await fetch(
    base + 'workflow/status?projectId=' + projectId + '&versionId=' + versionId, { headers });
  assert.equal(progressResponse.status, 200);
  const progress = (await progressResponse.json()) as {
    summary: { pipelineStage: string; reports: Array<{ file: { name: string }; scan?: { totalFindings: number } }> };
    artifacts: { reports: Array<{ name: string }> };
  };
  assert.equal(progress.summary.pipelineStage, finalSummary.pipelineStage);
  assert.equal(progress.summary.reports.length, finalSummary.reports.length);
  assert.equal(progress.summary.reports.find(report => report.file.name === baseline)?.scan?.totalFindings, 3);
  assert.equal(progress.artifacts.reports.length, finalSummary.reports.length + 1);
  writeFileSync(patch, 'modified');
  assert.equal((await post('release', payload)).status, 409);
  writeFileSync(patch, standardPatchBytes());
  assert.equal((await post('release', payload)).status, 200);
});

test('patch coverage report gates patch install and review rework rolls back to patching', async t => {
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const harness = await startHarness();
  t.after(harness.close);
  const token = await register(harness.baseUrl, 'reviewtest', 'test-review-12345');
  const base = harness.baseUrl + '/api/user/projects/';
  const post = (path: string, body: object) => fetch(base + path, authJson(token, body));
  const headers = { Authorization: 'Bearer ' + token };
  const target = '192.0.2.12';
  const projectId = (await (await post('create', { name: '补丁确认验证', envUrl: target })).json()).project.id;
  const versionId = (await (await post('versions/create', { projectId, number: 'v1' })).json()).version.id;
  const ids = { projectId, versionId };
  const detail = async () => (await fetch(base + 'detail?id=' + projectId + '&versionId=' + versionId, { headers })).json();
  const folder = join(harness.ctx.workspaceRoot, projectId, 'versions', versionId);
  const script = join(import.meta.dirname, '../../skills/vuln-patch-mg/scripts/workflow.mjs');
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [script, folder, ...args],
    { encoding: 'utf8', stdio: 'pipe' }));
  const scan = (phase: string, id: string) => {
    run('started', id);
    const now = new Date();
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    const date = new Date(today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - 1);
    const day = date.toISOString().slice(0, 10);
    const path = join(folder, 'result.json');
    writeFileSync(path, JSON.stringify({
      policy: { verified: true, policy_id: 4, published_through: day, modified_through: day },
      result: { target, scan_id: id, simulated: false, complete: true, status: 'completed',
        start_time: now, end_time: now, hosts: [{ host: target, credentialed: true }],
        summary: { total_hosts: 1, total_vulnerabilities: 1 },
        vulnerabilities: [{ plugin_id: 51, name: '演示漏洞', count: 1, severity: 'low',
          plugin_output: 'Path : /opt/demo.jar' }] },
    }));
    return run(phase, path);
  };
  run('begin', target);
  assert.equal(scan('baseline', '51').next, 'report');
  run('report');
  const patchFile = 'fix.tar.gz';
  const patch = join(folder, 'patches', patchFile);
  const patchBytes = standardPatchBytes();
  writeFileSync(patch, patchBytes);
  const hash = createHash('sha256').update(patchBytes).digest('hex');
  const reportName = '补丁覆盖与阻塞报告-v1.md';
  const reportPath = join(folder, 'reports', reportName);
  assert.throws(() => run('package', patchFile, hash), /补丁覆盖与阻塞报告/);
  writeFileSync(reportPath, '# 补丁覆盖与阻塞报告\n\n## 补丁覆盖范围\n\n- 已覆盖演示漏洞\n');
  assert.throws(() => run('package', patchFile, hash, reportName), /阻塞点说明/);
  writeFileSync(reportPath, standardCoverageReport('- 已覆盖演示漏洞'));
  assert.equal(run('package', patchFile, hash, reportName).next, 'coverage');
  const pending = await detail();
  assert.equal(pending.patchWorkflow.stage, 'patch_review');
  assert.equal(pending.patchWorkflow.review.status, 'pending');
  assert.match(pending.patchWorkflow.message, /确认/);
  assert.throws(() => run('install', hash), /步骤不符|补丁尚未确认接收/);

  assert.equal((await post('workflow/patch-review', { ...ids, action: 'rework', feedback: '   ' })).status, 400);
  const rework = await post('workflow/patch-review', {
    ...ids, action: 'rework', feedback: '缺少 libssl3 依赖修复，请补充对应 deb 包',
  });
  assert.equal(rework.status, 200);
  const reworkBody = (await rework.json()) as {
    prompt: string;
    summary: { pipelineStage: string; coverageReport?: unknown };
    patchWorkflow: { stage: string; message: string; review: { status: string; feedback: string } };
  };
  assert.equal(reworkBody.summary.pipelineStage, 'patch_dev');
  assert.equal(reworkBody.summary.coverageReport, undefined);
  assert.equal(reworkBody.patchWorkflow.stage, 'patch_dev');
  assert.match(reworkBody.patchWorkflow.message, /缺少 libssl3 依赖修复/);
  assert.equal(reworkBody.patchWorkflow.review.status, 'rework');
  assert.equal(reworkBody.patchWorkflow.review.feedback, '缺少 libssl3 依赖修复，请补充对应 deb 包');
  assert.match(reworkBody.prompt, /缺少 libssl3 依赖修复/);
  const afterRework = await detail();
  assert.equal(afterRework.versionSummaries.find((v: { versionId: string }) => v.versionId === versionId)
    .coverageReport, undefined);

  const patchBytes2 = standardPatchBytes();
  writeFileSync(patch, patchBytes2);
  const hash2 = createHash('sha256').update(patchBytes2).digest('hex');
  writeFileSync(reportPath, standardCoverageReport('- 已补充 libssl3 依赖包'));
  assert.equal(run('package', patchFile, hash2, reportName).next, 'coverage');
  const accept = await post('workflow/patch-review', { ...ids, action: 'accept' });
  assert.equal(accept.status, 200);
  const acceptedBody = (await accept.json()) as {
    prompt: string;
    summary: { pipelineStage: string; coverageReport: { name: string } };
    patchWorkflow: { stage: string; review: { status: string } };
  };
  assert.equal(acceptedBody.summary.pipelineStage, 'patch_install');
  assert.equal(acceptedBody.summary.coverageReport.name, reportName);
  assert.equal(acceptedBody.patchWorkflow.stage, 'patch_install');
  assert.equal(acceptedBody.patchWorkflow.review.status, 'accepted');
  assert.match(acceptedBody.prompt, /next=install/);
  assert.equal(run('install', hash2).next, 'first');
});

test('workflow status syncs live progress messages and completes on release', async t => {
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const harness = await startHarness({
    syncPolicyCredentials: async () => ({
      status: 'skipped',
      policyId: 4,
      verified: false,
      syncedAt: FIXED_NOW.toISOString(),
      message: '测试环境未配置 SSH 账号，跳过策略凭据同步',
    }),
  });
  t.after(harness.close);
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
  const token = await register(harness.baseUrl, 'synctest', 'test-sync-12345');
  const base = harness.baseUrl + '/api/user/projects/';
  const headers = { Authorization: 'Bearer ' + token };
  const post = (path: string, body: object) => fetch(base + path, authJson(token, body));
  const target = '192.0.2.12';
  const projectId = (await (await post('create', { name: '状态同步', envUrl: target })).json()).project.id;
  const versionId = (await (await post('versions/create', { projectId, number: 'v1' })).json()).version.id;
  const ids = { projectId, versionId };
  const detail = async () => (await fetch(base + 'detail?id=' + projectId + '&versionId=' + versionId, { headers })).json();
  const status = async () => (await fetch(
    base + 'workflow/status?projectId=' + projectId + '&versionId=' + versionId, { headers },
  )).json() as Promise<{
    workflow: { status: string; message: string; revision: number; completedAt?: string; error: string };
    summary: { pipelineStage: string };
  }>;
  const folder = join(harness.ctx.workspaceRoot, projectId, 'versions', versionId);
  const script = join(import.meta.dirname, '../../skills/vuln-patch-mg/scripts/workflow.mjs');
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [script, folder, ...args],
    { encoding: 'utf8', stdio: 'pipe' }));
  const resultPath = join(folder, 'result.json');
  const writeResult = (id: string, severity: string) => {
    const now = new Date();
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    const date = new Date(today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - 1);
    const day = date.toISOString().slice(0, 10);
    writeFileSync(resultPath, JSON.stringify({
      policy: { verified: true, policy_id: 4, published_through: day, modified_through: day },
      result: { target, scan_id: id, simulated: false, complete: true, status: 'completed',
        start_time: now, end_time: now, hosts: [{ host: target, credentialed: true }],
        summary: { total_hosts: 1, total_vulnerabilities: 1 },
        vulnerabilities: [{ plugin_id: 10, name: 'demo', count: 1, severity, plugin_output: 'Path : /opt/demo.jar' }] },
    }));
  };

  const start = await post('workflow/start', ids);
  assert.equal(start.status, 200);
  const initial = await status();
  assert.equal(initial.workflow.status, 'running');
  const initialRevision = initial.workflow.revision;

  run('begin', target);
  const afterBeginDetail = await detail();
  assert.equal(afterBeginDetail.workflow.status, 'running');
  assert.equal(afterBeginDetail.workflow.message, '等待初扫和分析报告');
  assert.ok(afterBeginDetail.workflow.revision > initialRevision);
  const afterBegin = await status();
  assert.equal(afterBegin.workflow.message, '等待初扫和分析报告');
  assert.equal(afterBegin.workflow.revision, afterBeginDetail.workflow.revision);

  run('started', '41');
  const scanning = await status();
  assert.equal(scanning.workflow.status, 'running');
  assert.match(scanning.workflow.message, /漏洞扫描中/);
  assert.equal(scanning.summary.pipelineStage, 'vuln_scan');

  const pause = await post('workflow/pause', ids);
  assert.equal(pause.status, 200);
  writeResult('41', 'high');
  const baselineReport = run('baseline', resultPath).reports.baseline.name;
  const whilePaused = await status();
  assert.equal(whilePaused.workflow.status, 'paused');
  assert.match(whilePaused.workflow.message, /暂停/);

  const resume = await post('workflow/resume', ids);
  assert.equal(resume.status, 200);
  const resumed = await status();
  assert.equal(resumed.workflow.status, 'running');
  assert.match(resumed.workflow.message, /核对漏洞分析报告/);
  assert.equal(resumed.summary.pipelineStage, 'vuln_report');

  run('report');
  const packaging = await status();
  assert.equal(packaging.summary.pipelineStage, 'patch_dev');
  assert.match(packaging.workflow.message, /等待制作离线补丁包/);

  const patchFile = 'fix.tar.gz';
  const patch = join(folder, 'patches', patchFile);
  const patchBytes = standardPatchBytes();
  writeFileSync(patch, patchBytes);
  const hash = createHash('sha256').update(patchBytes).digest('hex');
  const coverageName = '补丁覆盖与阻塞报告-v1.md';
  writeFileSync(join(folder, 'reports', coverageName), standardCoverageReport('- 已覆盖目标漏洞'));
  assert.equal(run('package', patchFile, hash, coverageName).next, 'coverage');
  assert.equal(run('accept').next, 'install');
  run('install', hash);
  run('started', '42');
  writeResult('42', 'low');
  run('first', resultPath);
  run('restore', 'ops-42');
  run('reinstall', hash);
  run('started', '43');
  writeResult('43', 'info');
  const reportFile = run('second', resultPath).reports.second.name;

  const ready = await status();
  assert.equal(ready.workflow.status, 'running');
  assert.match(ready.workflow.message, /可以发布/);
  assert.equal(ready.summary.pipelineStage, 'vuln_verify');

  const release = await post('release', {
    ...ids,
    patchFile,
    reportFile,
    note: `发布 ${baselineReport} / ${reportFile}`,
  });
  assert.equal(release.status, 200);
  const completed = await status();
  assert.equal(completed.workflow.status, 'completed');
  assert.match(completed.workflow.message, /已完成/);
  assert.equal(completed.workflow.error, '');
  assert.ok(completed.workflow.completedAt);
  assert.equal(completed.summary.pipelineStage, 'release');
  const afterReleaseDetail = await detail();
  assert.equal(afterReleaseDetail.workflow.status, 'completed');
  const settled = await status();
  assert.equal(settled.workflow.status, 'completed');
  assert.equal(settled.workflow.revision, completed.workflow.revision);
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
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    const date = new Date(today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - 1);
    const day = date.toISOString().slice(0, 10);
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
  const liveStatus = (await (await fetch(
    base + 'workflow/status?projectId=' + projectId + '&versionId=' + versionId, { headers },
  )).json()) as {
    summary: { pipelineStage: string; workflowMessage?: string; reports: Array<{ scan?: { totalFindings: number } }> };
    scans: unknown[];
  };
  assert.equal(liveStatus.summary.pipelineStage, 'vuln_report');
  assert.match(liveStatus.summary.workflowMessage ?? '', /核对漏洞分析报告/);
  assert.ok(liveStatus.summary.reports.length >= 1);
  assert.ok(liveStatus.summary.reports.some(report => (report.scan?.totalFindings ?? 0) > 0));
  assert.equal(liveStatus.scans.length, 2);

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
    assert.match(started.prompt, /请使用 vuln-patch-mg skill/);
    assert.match(started.prompt, /漏洞扫描/);
    assert.match(started.prompt, /workflow\.mjs/);
    assert.doesNotMatch(started.prompt, /不发起扫描|不执行扫描|仅整理已有报告/);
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

test('workflow start syncs project SSH credentials to Nessus policy 4 and records the verification', async () => {
  const syncCalls: Array<{ projectId: string; username: string; password: string }> = [];
  const harness = await startHarness({
    syncPolicyCredentials: async (project) => {
      syncCalls.push({
        projectId: project.id,
        username: project.ssh_username,
        password: project.ssh_password,
      });
      if (project.ssh_username === 'failuser') {
        throw new Error('Nessus API GET /policies/4 失败（HTTP 500）');
      }
      return {
        status: 'synced',
        policyId: 4,
        username: project.ssh_username,
        verified: true,
        syncedAt: FIXED_NOW.toISOString(),
        message: `已将 SSH 账号 ${project.ssh_username} 及密码同步到 Nessus 策略 4，并完成回读校验`,
      };
    },
  });
  try {
    const token = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const auth = { Authorization: `Bearer ${token}` };
    const post = (path: string, body: unknown) =>
      fetch(`${harness.baseUrl}/api/user/${path}`, authJson(token, body));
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

    const okCreate = await post('projects/create', {
      name: '凭据同步项目',
      product: '产品甲',
      version: 'v1.0',
      sshUsername: ' deploy-user ',
      sshPassword: 'OkPass!23',
    });
    assert.equal(okCreate.status, 201);
    const okProjectId = ((await okCreate.json()) as { project: { id: string } }).project.id;
    const okDetail = (await (await fetch(
      `${harness.baseUrl}/api/user/projects/detail?id=${okProjectId}`,
      { headers: auth },
    )).json()) as { selectedVersionId: string };
    const okVersionId = okDetail.selectedVersionId;

    const okStart = await post('projects/workflow/start', {
      projectId: okProjectId,
      versionId: okVersionId,
    });
    assert.equal(okStart.status, 200);
    const okBody = (await okStart.json()) as {
      workflow: {
        status: string;
        message: string;
        policySync?: { status: string; policyId: number; username?: string; verified: boolean };
      };
      prompt: string;
    };
    assert.equal(okBody.workflow.status, 'running');
    assert.equal(okBody.workflow.policySync?.status, 'synced');
    assert.equal(okBody.workflow.policySync?.policyId, 4);
    assert.equal(okBody.workflow.policySync?.username, 'deploy-user');
    assert.equal(okBody.workflow.policySync?.verified, true);
    assert.match(okBody.workflow.message, /Nessus 策略 4/);
    assert.equal(syncCalls.length, 1);
    assert.deepEqual(
      { projectId: syncCalls[0]!.projectId, username: syncCalls[0]!.username, password: syncCalls[0]!.password },
      { projectId: okProjectId, username: 'deploy-user', password: 'OkPass!23' },
    );
    assert.equal(okBody.prompt.includes('OkPass!23'), false);
    assert.equal(okBody.prompt.includes('sshPassword'), false);
    assert.equal(okBody.prompt.includes('sshUsername'), false);

    const okAudit = JSON.parse(
      readFileSync(
        join(versionDir(harness.ctx.workspaceRoot, okProjectId, okVersionId), '.vuln-patch-mg-policy-sync.json'),
        'utf8',
      ),
    ) as { status: string; policyId: number; username: string; verified: boolean };
    assert.equal(okAudit.status, 'synced');
    assert.equal(okAudit.policyId, 4);
    assert.equal(okAudit.username, 'deploy-user');
    assert.equal(okAudit.verified, true);
    assert.equal(JSON.stringify(okAudit).includes('OkPass!23'), false);

    const okStatus = (await (await fetch(
      `${harness.baseUrl}/api/user/projects/workflow/status?projectId=${okProjectId}&versionId=${okVersionId}`,
      { headers: auth },
    )).json()) as { workflow: { policySync?: { status: string; verified: boolean } } };
    assert.equal(okStatus.workflow.policySync?.status, 'synced');
    assert.equal(okStatus.workflow.policySync?.verified, true);

    const failCreate = await post('projects/create', {
      name: '凭据同步失败项目',
      product: '产品乙',
      version: 'v1.0',
      sshUsername: 'failuser',
      sshPassword: 'FailPass!45',
    });
    assert.equal(failCreate.status, 201);
    const failProjectId = ((await failCreate.json()) as { project: { id: string } }).project.id;
    const failDetail = (await (await fetch(
      `${harness.baseUrl}/api/user/projects/detail?id=${failProjectId}`,
      { headers: auth },
    )).json()) as { selectedVersionId: string };
    const failVersionId = failDetail.selectedVersionId;

    const failStart = await post('projects/workflow/start', {
      projectId: failProjectId,
      versionId: failVersionId,
    });
    assert.equal(failStart.status, 502);
    const failBody = (await failStart.json()) as {
      error: string;
      policySync: { status: string; policyId: number; verified: boolean };
    };
    assert.match(failBody.error, /同步测试环境 SSH 凭据到 Nessus 策略 4 失败/);
    assert.equal(failBody.policySync.status, 'failed');
    assert.equal(failBody.policySync.verified, false);
    assert.equal(JSON.stringify(failBody).includes('FailPass!45'), false);

    const failStatus = (await (await fetch(
      `${harness.baseUrl}/api/user/projects/workflow/status?projectId=${failProjectId}&versionId=${failVersionId}`,
      { headers: auth },
    )).json()) as { workflow: { status: string } };
    assert.equal(failStatus.workflow.status, 'idle');

    const failAudit = JSON.parse(
      readFileSync(
        join(versionDir(harness.ctx.workspaceRoot, failProjectId, failVersionId), '.vuln-patch-mg-policy-sync.json'),
        'utf8',
      ),
    ) as { status: string; verified: boolean; message: string };
    assert.equal(failAudit.status, 'failed');
    assert.equal(failAudit.verified, false);
    assert.match(failAudit.message, /HTTP 500/);
    assert.equal(JSON.stringify(failAudit).includes('FailPass!45'), false);
  } finally {
    await harness.close();
  }
});

test('remediation dashboard snapshot is built from full raw scans and isolated per version', async t => {
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const harness = await startHarness();
  t.after(harness.close);
  const token = await register(harness.baseUrl, 'remediation', 'test-remediation-12345');
  const base = harness.baseUrl + '/api/user/projects/';
  const post = (path: string, body: object) => fetch(base + path, authJson(token, body));
  const headers = { Authorization: 'Bearer ' + token };
  const target = '192.0.2.20';
  const projectId = (await (await post('create', { name: '修复看板验证', envUrl: target })).json()).project.id;
  const versionA = (await (await post('versions/create', { projectId, number: 'v1' })).json()).version.id;
  const versionB = (await (await post('versions/create', { projectId, number: 'v2' })).json()).version.id;
  const versionC = (await (await post('versions/create', { projectId, number: 'v3' })).json()).version.id;
  const script = join(import.meta.dirname, '../../skills/vuln-patch-mg/scripts/workflow.mjs');
  const folderOf = (versionId: string) => join(harness.ctx.workspaceRoot, projectId, 'versions', versionId);
  const runnerFor = (folder: string) => (...args: string[]) =>
    JSON.parse(execFileSync(process.execPath, [script, folder, ...args], { encoding: 'utf8', stdio: 'pipe' }));
  const findings = (
    pluginId: number,
    name: string,
    severity: string,
    count: number,
    extra: Record<string, unknown> = {},
  ) => ({
    plugin_id: pluginId,
    name,
    count,
    severity,
    plugin_family: 'Web Servers',
    plugin_output: `Path : /opt/plugin-${pluginId}.jar`,
    description: `${name} 漏洞描述`,
    solution: `修复 ${name}`,
    references: [`https://example.test/${pluginId}`],
    ...extra,
  });
  const scan = (
    run: (...args: string[]) => unknown,
    folder: string,
    phase: string,
    scanId: string,
    vulnerabilities: Array<Record<string, unknown>>,
  ) => {
    run('started', scanId);
    const now = new Date();
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    const date = new Date(today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - 1);
    const day = date.toISOString().slice(0, 10);
    const path = join(folder, 'result.json');
    writeFileSync(path, JSON.stringify({
      policy: { verified: true, policy_id: 4, published_through: day, modified_through: day },
      result: {
        target,
        scan_id: scanId,
        simulated: false,
        complete: true,
        status: 'completed',
        start_time: now,
        end_time: now,
        hosts: [{ host: target, credentialed: true }],
        summary: { total_hosts: 1, total_vulnerabilities: vulnerabilities.length },
        vulnerabilities,
      },
    }));
    return run(phase, path) as { next: string };
  };
  const detailOf = async (versionId: string) => (await (
    await fetch(base + 'detail?id=' + projectId + '&versionId=' + versionId, { headers })
  ).json()) as { selectedVersionId: string; remediation: RemediationSnapshotDto };

  // Version A: baseline -> patch -> first rescan -> restore/reinstall -> second rescan.
  const folderA = folderOf(versionA);
  const runA = runnerFor(folderA);
  runA('begin', target);
  const baselineFindings = [
    findings(10, 'Apache Log4j2 RCE', 'critical', 2, {
      cvss_score: 9.8,
      affected_systems: ['prod-web-01', 'prod-web-02'],
      plugin_family: 'Web Servers',
      plugin_output: 'Path : /opt/app/log4j-core.jar\n更多输出细节',
      description: '日志组件存在远程代码执行漏洞',
      solution: '升级到 2.17.1',
      references: ['https://example.test/log4j'],
    }),
    findings(11, 'OpenSSL 心脏出血', 'high', 3, {
      plugin_family: 'SSL',
      affected_systems: [],
      plugin_output: 'Path : /usr/lib/libssl.so',
    }),
    findings(12, 'SSH 弱加密算法', 'medium', 4, { cvss_score: 5.3, plugin_family: 'SSH' }),
    findings(13, 'TLS 弱协议', 'low', 4, { cvss_score: 3.1, plugin_family: 'TLS' }),
  ];
  assert.equal(scan(runA, folderA, 'baseline', '31', baselineFindings).next, 'report');
  runA('report');
  const patchFile = 'fix-demo.tar.gz';
  const patchBytes = standardPatchBytes();
  writeFileSync(join(folderA, 'patches', patchFile), patchBytes);
  const hash = createHash('sha256').update(patchBytes).digest('hex');
  const coverageName = '补丁覆盖与阻塞报告-v1.md';
  writeFileSync(join(folderA, 'reports', coverageName), standardCoverageReport('- 已覆盖目标漏洞'));
  assert.equal((runA('package', patchFile, hash, coverageName) as { next: string }).next, 'coverage');
  assert.equal((runA('accept') as { next: string }).next, 'install');
  runA('install', hash);
  assert.equal(scan(runA, folderA, 'first', '32', [
    findings(13, 'TLS 弱协议', 'low', 2, { cvss_score: 3.1, plugin_family: 'TLS' }),
    findings(14, '版本信息泄露', 'info', 1, { cvss_score: 0 }),
  ]).next, 'restore');
  runA('restore', 'ops-7');
  runA('reinstall', hash);
  assert.equal(scan(runA, folderA, 'second', '33', [
    findings(13, 'TLS 弱协议', 'low', 1, { cvss_score: 3.1, plugin_family: 'TLS' }),
    findings(14, '版本信息泄露', 'info', 2, { cvss_score: 0 }),
  ]).next, 'ready');

  // Version B: baseline only, with different data to verify version isolation.
  const folderB = folderOf(versionB);
  const runB = runnerFor(folderB);
  runB('begin', target);
  assert.equal(scan(runB, folderB, 'baseline', '41', [
    findings(20, '弱口令', 'low', 1, { cvss_score: 2.1 }),
  ]).next, 'report');

  const detailA = await detailOf(versionA);
  assert.equal(detailA.selectedVersionId, versionA);
  const remediationA = detailA.remediation;
  assert.equal(remediationA.versionId, versionA);
  assert.equal(remediationA.available, true);
  assert.equal(remediationA.baseline?.phase, 'baseline');
  assert.equal(remediationA.baseline?.phaseLabel, '初次扫描');
  assert.equal(remediationA.baseline?.scanId, '31');
  assert.match(remediationA.baseline?.fileName ?? '', /^Nessus-初扫-/);
  assert.equal(remediationA.baseline?.target, target);
  assert.equal(remediationA.baseline?.total, 13);
  assert.deepEqual(remediationA.baseline?.severity, { critical: 2, high: 3, medium: 4, low: 4, info: 0 });
  assert.equal(remediationA.baseline?.vulnerabilities.length, 4);
  const log4j = remediationA.baseline!.vulnerabilities.find(item => item.pluginId === '10')!;
  assert.equal(log4j.id, 'plugin-10');
  assert.equal(log4j.name, 'Apache Log4j2 RCE');
  assert.equal(log4j.severity, 'critical');
  assert.equal(log4j.cvssScore, 9.8);
  assert.equal(log4j.count, 2);
  assert.equal(log4j.pluginFamily, 'Web Servers');
  assert.deepEqual(log4j.affectedSystems, ['prod-web-01', 'prod-web-02']);
  assert.equal(log4j.affectedAsset, 'prod-web-01, prod-web-02');
  assert.deepEqual(log4j.paths, ['/opt/app/log4j-core.jar']);
  assert.match(log4j.pluginOutput, /更多输出细节/);
  assert.equal(log4j.description, '日志组件存在远程代码执行漏洞');
  assert.equal(log4j.remediation, '升级到 2.17.1');
  assert.deepEqual(log4j.references, ['https://example.test/log4j']);
  const openssl = remediationA.baseline!.vulnerabilities.find(item => item.pluginId === '11')!;
  assert.equal(openssl.cvssScore, null);
  assert.deepEqual(openssl.affectedSystems, []);
  assert.equal(openssl.affectedAsset, target);
  assert.deepEqual(openssl.paths, ['/usr/lib/libssl.so']);

  assert.deepEqual(remediationA.rescans.map(item => item.phase), ['first', 'second']);
  assert.equal(remediationA.rescans[0]!.phaseLabel, '首次复扫');
  assert.equal(remediationA.rescans[0]!.total, 3);
  assert.equal(remediationA.latestRescan?.phase, 'second');
  assert.equal(remediationA.latestRescan?.phaseLabel, '恢复重装后复扫');
  assert.equal(remediationA.latestRescan?.total, 3);
  assert.deepEqual(remediationA.chart, [
    { key: 'critical', label: '严重', initial: 2, rescan: 0 },
    { key: 'high', label: '高危', initial: 3, rescan: 0 },
    { key: 'medium', label: '中危', initial: 4, rescan: 0 },
    { key: 'low', label: '低危', initial: 4, rescan: 1 },
    { key: 'info', label: '信息泄露', initial: 0, rescan: 2 },
  ]);
  assert.equal(remediationA.coverage.fixed, 12);
  assert.equal(remediationA.coverage.unfixed, 3);
  assert.equal(remediationA.coverage.total, 15);
  assert.equal(remediationA.coverage.ratio, 0.8);
  assert.equal(remediationA.coverage.patchName, patchFile);
  assert.equal(remediationA.unfixed.length, 2);
  const partial = remediationA.unfixed.find(item => item.pluginId === '13')!;
  assert.equal(partial.severity, 'low');
  assert.equal(partial.count, 1);
  assert.equal(partial.baselineCount, 4);
  assert.equal(partial.reason, '补丁仅部分修复：初次扫描 4 个实例，恢复重装后复扫仍有 1 个实例未修复');
  const fresh = remediationA.unfixed.find(item => item.pluginId === '14')!;
  assert.equal(fresh.severity, 'info');
  assert.equal(fresh.count, 2);
  assert.equal(fresh.baselineCount, 0);
  assert.equal(fresh.reason, '恢复重装后复扫新发现漏洞，当前补丁未覆盖（2 个实例）');
  assert.equal(remediationA.unfixed.reduce((sum, item) => sum + item.count, 0), remediationA.coverage.unfixed);
  assert.equal(remediationA.chart.reduce((sum, item) => sum + item.initial, 0), remediationA.baseline!.total);
  assert.equal(remediationA.chart.reduce((sum, item) => sum + item.rescan, 0), remediationA.latestRescan!.total);

  const detailB = await detailOf(versionB);
  assert.equal(detailB.remediation.versionId, versionB);
  assert.equal(detailB.remediation.baseline?.vulnerabilities[0]?.name, '弱口令');
  assert.equal(detailB.remediation.baseline?.vulnerabilities.some(item => item.pluginId === '10'), false);
  assert.deepEqual(detailB.remediation.rescans, []);
  assert.equal(detailB.remediation.latestRescan, null);
  assert.deepEqual(detailB.remediation.chart, [
    { key: 'critical', label: '严重', initial: 0, rescan: 0 },
    { key: 'high', label: '高危', initial: 0, rescan: 0 },
    { key: 'medium', label: '中危', initial: 0, rescan: 0 },
    { key: 'low', label: '低危', initial: 1, rescan: 0 },
    { key: 'info', label: '信息泄露', initial: 0, rescan: 0 },
  ]);
  assert.deepEqual(detailB.remediation.coverage, { fixed: 0, unfixed: 1, total: 1, ratio: 0 });
  assert.equal(detailB.remediation.unfixed.length, 1);
  assert.equal(detailB.remediation.unfixed[0]!.reason, '尚未完成补丁复扫验证，初次扫描检出 1 个实例待修复');

  const detailC = await detailOf(versionC);
  assert.equal(detailC.remediation.versionId, versionC);
  assert.equal(detailC.remediation.available, false);
  assert.equal(detailC.remediation.baseline, null);
  assert.deepEqual(detailC.remediation.rescans, []);
  assert.equal(detailC.remediation.latestRescan, null);
  assert.equal(detailC.remediation.unfixed.length, 0);
  assert.equal(detailC.remediation.coverage.total, 0);
  assert.equal(detailC.remediation.coverage.ratio, 0);
  assert.match(detailC.remediation.message ?? '', /暂无原始扫描数据/);
  assert.ok(detailC.remediation.chart.every(item => item.initial === 0 && item.rescan === 0));

  const statusResponse = await fetch(
    base + 'workflow/status?projectId=' + projectId + '&versionId=' + versionA, { headers });
  assert.equal(statusResponse.status, 200);
  const status = (await statusResponse.json()) as { remediation?: RemediationSnapshotDto };
  assert.ok(status.remediation);
  assert.equal(status.remediation.versionId, versionA);
  assert.equal(status.remediation.coverage.total, 15);
  assert.deepEqual(status.remediation.chart, remediationA.chart);
  assert.equal(status.remediation.unfixed.length, 2);
});

test('normal user AI sessions follow the selected version and are visible to all users', async t => {
  const harness = await startHarness();
  t.after(harness.close);
  const normalToken = await register(harness.baseUrl, 'member-ai-scope', 'test-ai-scope-12345');
  const adminToken = await login(harness.baseUrl, 'admin', 'Admin@12345');
  const base = harness.baseUrl + '/api/user/';
  const post = (path: string, body: object, token = normalToken) =>
    fetch(base + path, authJson(token, body));
  const projectId = (await (await post('projects/create', { name: 'AI 版本会话隔离' })).json()).project.id as string;
  const make = async (number: string) =>
    (await (await post('projects/versions/create', { projectId, number })).json()).version.id as string;
  const first = await make('v1');
  const second = await make('v2');
  const currentStatus = harness.ctx.ai.status();
  harness.ctx.ai.status = () => ({ ...currentStatus, configured: true, missing: [] });
  harness.ctx.ai.chat = async input => ({
    sessionId: input.sessionId ?? 'unused',
    reply: '已收到',
    finishReason: 'stop',
  });
  assert.equal((await post('ai/chat', { projectId, versionId: first, message: '第一版问题' })).status, 200);
  assert.equal((await post('ai/chat', { projectId, versionId: second, message: '第二版问题' })).status, 200);

  const normalHeaders = { Authorization: 'Bearer ' + normalToken };
  const detail = (await (await fetch(
    `${base}projects/detail?id=${projectId}&versionId=${second}`, { headers: normalHeaders },
  )).json()) as { sessions: Array<{ versionId?: string }> };
  assert.deepEqual(detail.sessions.map(session => session.versionId), [second]);
  const firstSessions = (await (await fetch(
    `${base}projects/sessions?id=${projectId}&versionId=${first}`, { headers: normalHeaders },
  )).json()) as { sessions: Array<{ versionId?: string }> };
  assert.deepEqual(firstSessions.sessions.map(session => session.versionId), [first]);
  const allSessions = (await (await fetch(
    `${base}projects/sessions?id=${projectId}`, { headers: normalHeaders },
  )).json()) as { sessions: Array<{ versionId?: string }> };
  assert.deepEqual(allSessions.sessions.map(session => session.versionId).sort(), [first, second].sort());

  const adminSessions = await fetch(
    `${base}projects/sessions?id=${projectId}&versionId=${first}`,
    { headers: { Authorization: 'Bearer ' + adminToken } },
  );
  assert.equal(adminSessions.status, 200);
  const adminSessionsBody = (await adminSessions.json()) as { sessions: Array<{ versionId?: string }> };
  assert.deepEqual(adminSessionsBody.sessions.map(session => session.versionId), [first]);
});
