import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import { ProjectDetailPage, WORKFLOW_STATUS_POLL_INTERVAL_MS } from './pages/project-detail-page';
import { DeliveryList } from './components/projects/delivery-list';
import { ProjectOverview } from './components/projects/project-overview';
import { VersionManagementList } from './components/projects/version-management-list';
import type {
  DashboardSnapshot,
  OwnerProjectDto,
  PipelineStage,
  ProjectDetailDto,
  ProjectDto,
  RemediationScanDto,
  RemediationSeverityKey,
  RemediationVulnerabilityDto,
  SeverityCounts,
  VersionSummaryDto,
  VersionWorkflowRunDto,
} from './lib/types';

const ADMIN = { id: 1, username: 'admin', isAdmin: true };
const NORMAL = { id: 2, username: 'analyst', isAdmin: false };

const DELAYED_PROJECT: ProjectDto = {
  id: 'p2',
  name: '延期项目',
  product: 'VulnSight 扫描引擎',
  version: 'v2.1',
  baselineVersion: 'Ubuntu 24.04 LTS 基线',
  hardwareModel: '华为 TaiShan 2280',
  status: 'in_progress',
  team: '安全研发组',
  owner: '李静',
  planDueAt: '2026-12-10',
  delayDays: 5,
  blockerReason: '等待测试环境就绪',
  lifecycleStatus: 'delayed',
  lastRemindedAt: '',
  pendingTasks: 5,
  createdAt: '2026-12-01T02:00:00.000Z',
  updatedAt: '2026-12-01T02:00:00.000Z',
};

const PROJECTS: ProjectDto[] = [
  {
    ...DELAYED_PROJECT,
    id: 'p1',
    name: '进行中项目',
    owner: '张明',
    planDueAt: '2026-12-15',
    delayDays: 0,
    blockerReason: '',
    lifecycleStatus: 'in_progress',
    lastRemindedAt: '',
    pendingTasks: 3,
  },
  DELAYED_PROJECT,
  {
    ...DELAYED_PROJECT,
    id: 'p3',
    name: '已完成项目',
    team: '平台工程组',
    owner: '王浩',
    planDueAt: '2026-12-18',
    delayDays: 0,
    blockerReason: '',
    lifecycleStatus: 'completed',
    pendingTasks: 0,
  },
];

function toOwner(project: ProjectDto): OwnerProjectDto {
  return {
    ...project,
    description: `${project.name} 的项目说明，覆盖漏洞扫描、补丁制作与验证发布。`,
    pipelineStage: project.id === 'p2' ? 'vuln_verify' : 'vuln_scan',
    stageUpdatedAt: '2026-12-14T08:00:00.000Z',
    testEnv: {
      name: '预发测试环境',
      url: 'https://env-demo.internal',
      sshUsername: 'vulnops',
      sshPassword: 'Demo@12345',
      remark: '仅内网访问',
    },
  };
}

function makeOwnerProjects(): OwnerProjectDto[] {
  return PROJECTS.map(toOwner);
}

const REMEDIATION_KEYS: RemediationSeverityKey[] = ['critical', 'high', 'medium', 'low', 'info'];
const REMEDIATION_LABELS: Record<RemediationSeverityKey, string> = {
  critical: '严重',
  high: '高危',
  medium: '中危',
  low: '低危',
  info: '信息泄露',
};

function remediationVulnerability(
  input: Pick<RemediationVulnerabilityDto, 'id' | 'pluginId' | 'name' | 'severity' | 'count'>
    & Partial<RemediationVulnerabilityDto>,
): RemediationVulnerabilityDto {
  return {
    cvssScore: null,
    pluginFamily: 'General',
    affectedSystems: [],
    affectedAsset: 'https://demo.internal',
    paths: [],
    pluginOutput: '',
    description: '',
    remediation: '',
    references: [],
    ...input,
  };
}

function remediationScan(
  phase: RemediationScanDto['phase'],
  phaseLabel: string,
  scanId: string,
  vulnerabilities: RemediationVulnerabilityDto[],
): RemediationScanDto {
  const severity: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  let total = 0;
  for (const vulnerability of vulnerabilities) {
    severity[vulnerability.severity] += vulnerability.count;
    total += vulnerability.count;
  }
  return {
    phase,
    phaseLabel,
    scanId,
    fileName: `Nessus-${phase}-2026-12-20-${scanId}.html`,
    target: 'https://demo.internal',
    startedAt: '2026-12-20T01:00:00Z',
    finishedAt: '2026-12-20T01:30:00Z',
    valid: true,
    total,
    severity,
    vulnerabilities,
  };
}

function makeRemediation(versionId: string): NonNullable<ProjectDetailDto['remediation']> {
  if (versionId === 'ver2') {
    const medium = remediationVulnerability({
      id: 'plugin-2001', pluginId: '2001', name: 'Nginx 配置缺陷', severity: 'medium', cvssScore: 6.1, count: 1,
    });
    const low = remediationVulnerability({
      id: 'plugin-2002', pluginId: '2002', name: 'TLS 弱协议', severity: 'low', cvssScore: 3.7, count: 3,
    });
    const baseline = remediationScan('baseline', '初次扫描', '20', [medium, low]);
    const rescan = remediationScan('second', '恢复重装后复扫', '21', [{ ...low, count: 1 }]);
    const unfixed = rescan.vulnerabilities.map(vulnerability => ({
      ...vulnerability,
      reason: '补丁仅部分修复：初次扫描 3 个实例，恢复重装后复扫仍有 1 个实例未修复',
      phase: 'second' as const,
      baselineCount: 3,
    }));
    return {
      versionId,
      available: true,
      baseline,
      rescans: [rescan],
      latestRescan: rescan,
      chart: REMEDIATION_KEYS.map(key => ({
        key,
        label: REMEDIATION_LABELS[key],
        initial: baseline.severity[key],
        rescan: rescan.severity[key],
      })),
      coverage: { fixed: 3, unfixed: 1, total: 4, ratio: 0.75, patchName: 'fix-ver2.tar.gz' },
      unfixed,
    };
  }
  const critical = remediationVulnerability({
    id: 'plugin-1001',
    pluginId: '1001',
    name: 'Apache Log4j2 RCE',
    severity: 'critical',
    cvssScore: 9.8,
    count: 2,
    pluginFamily: 'Web Servers',
    affectedSystems: ['web-01'],
    affectedAsset: 'web-01',
    paths: ['/opt/app/log4j.jar'],
    pluginOutput: 'Path : /opt/app/log4j.jar',
    description: '日志组件远程代码执行漏洞',
    remediation: '升级 Log4j2 至 2.17.1',
    references: ['https://example.test/log4j'],
  });
  const high = remediationVulnerability({
    id: 'plugin-1002',
    pluginId: '1002',
    name: 'OpenSSL 心脏出血',
    severity: 'high',
    count: 1,
    paths: ['/usr/lib/libssl.so'],
    pluginOutput: 'Path : /usr/lib/libssl.so',
    remediation: '升级 OpenSSL',
  });
  const info = remediationVulnerability({
    id: 'plugin-1003',
    pluginId: '1003',
    name: 'SSH 弱算法',
    severity: 'info',
    cvssScore: 0,
    count: 2,
    pluginOutput: 'Algorithm: 3des',
  });
  const baseline = remediationScan('baseline', '初次扫描', '10', [critical, high, info]);
  const first = remediationScan('first', '首次复扫', '11', [high, info]);
  const second = remediationScan('second', '恢复重装后复扫', '12', [high, info]);
  const unfixed = [high, info].map(vulnerability => ({
    ...vulnerability,
    reason: `恢复重装后复扫仍检出该漏洞，当前补丁未完全修复（${vulnerability.count} 个实例）`,
    phase: 'second' as const,
    baselineCount: vulnerability.count,
  }));
  return {
    versionId,
    available: true,
    baseline,
    rescans: [first, second],
    latestRescan: second,
    chart: REMEDIATION_KEYS.map(key => ({
      key,
      label: REMEDIATION_LABELS[key],
      initial: baseline.severity[key],
      rescan: second.severity[key],
    })),
    coverage: { fixed: 2, unfixed: 3, total: 5, ratio: 0.4, patchName: 'fix-demo.patch' },
    unfixed,
  };
}

function makeDetail(project: OwnerProjectDto): ProjectDetailDto {
  return {
    project,
    selectedVersionId: 'ver1',
    productVersions: [{ id: 'ver1', projectId: project.id, number: 'v2.1', description: '',
      createdAt: project.createdAt, updatedAt: project.updatedAt,
      pipelineStage: 'vuln_scan', stageUpdatedAt: project.createdAt }],
    scans: [
      {
        id: 'scan-1',
        versionId: 'ver1',
        projectId: project.id,
        fileName: 'scan-report.html',
        format: 'html',
        fileSize: 2048,
        severity: { critical: 2, high: 3, medium: 1, low: 4, info: 2 },
        totalFindings: 12,
        taskName: '全量扫描任务',
        target: 'https://demo.internal',
        scanPolicy: '深度扫描',
        startedAt: '2026-12-15T01:00:00Z',
        finishedAt: '2026-12-15T01:30:00Z',
        duration: '30 分钟',
        hostCount: 2,
        parsedAt: '2026-12-15T02:00:00Z',
        createdAt: '2026-12-15T01:30:00Z',
      },
    ],
    artifacts: {
      reports: [
        {
          name: 'scan-report.html',
          versionId: 'ver1',
          kind: 'report',
          size: 2048,
          updatedAt: '2026-12-15T01:30:00.000Z',
        },
      ],
      patches: [
        {
          name: 'fix-demo.patch',
          versionId: 'ver1',
          kind: 'patch',
          size: 512,
          updatedAt: '2026-12-15T02:00:00.000Z',
          sha256: 'a'.repeat(64),
        },
      ],
    },
    patchLinks: [
      {
        id: 1,
        projectId: project.id,
        patchFile: 'fix-demo.patch',
        versionId: 'ver1',
        reportFile: 'scan-report.html',
        createdAt: '2026-12-15T02:05:00.000Z',
      },
    ],
    versionSummaries: [
      {
        versionId: 'ver1',
        pipelineStage: 'vuln_scan',
        reports: [
          {
            file: {
              name: 'scan-report.html',
              versionId: 'ver1',
              kind: 'report',
              size: 2048,
              updatedAt: '2026-12-15T01:30:00.000Z',
            },
            phase: 'other',
            scan: {
              id: 'scan-1',
              versionId: 'ver1',
              projectId: project.id,
              fileName: 'scan-report.html',
              format: 'html',
              fileSize: 2048,
              severity: { critical: 2, high: 3, medium: 1, low: 4, info: 2 },
              totalFindings: 12,
              taskName: '全量扫描任务',
              target: 'https://demo.internal',
              scanPolicy: '深度扫描',
              startedAt: '2026-12-15T01:00:00Z',
              finishedAt: '2026-12-15T01:30:00Z',
              duration: '30 分钟',
              hostCount: 2,
              parsedAt: '2026-12-15T02:00:00Z',
              createdAt: '2026-12-15T01:30:00Z',
            },
          },
        ],
        patches: [
          {
            name: 'fix-demo.patch',
            versionId: 'ver1',
            kind: 'patch',
            size: 512,
            updatedAt: '2026-12-15T02:00:00.000Z',
            sha256: 'a'.repeat(64),
          },
        ],
        coverageReport: {
          name: '补丁覆盖与阻塞报告-v2.1.md',
          versionId: 'ver1',
          kind: 'report',
          size: 1024,
          updatedAt: '2026-12-15T02:10:00.000Z',
        },
      },
    ],
    versions: [
      {
        id: 2,
        projectId: project.id,
        seq: 2,
        flowVersion: 'v2',
        action: 'stage',
        stage: 'vuln_verify',
        status: 'in_progress',
        note: '流程阶段更新为「漏洞验证」',
        createdAt: '2026-12-14T08:00:00.000Z',
      },
      {
        id: 1,
        projectId: project.id,
        seq: 1,
        flowVersion: 'v1',
        action: 'create',
        stage: 'vuln_scan',
        status: 'in_progress',
        note: '创建项目',
        createdAt: '2026-12-01T02:00:00.000Z',
      },
    ],
    sessions: [
      {
        id: 'sess-1',
        projectId: project.id,
        title: '分析扫描报告',
        createdAt: '2026-12-15T02:10:00.000Z',
        updatedAt: '2026-12-15T02:12:00.000Z',
        messageCount: 2,
      },
    ],
    connectorJobs: [],
    remediation: makeRemediation('ver1'),
  };
}

function makeSnapshot(): DashboardSnapshot {
  const trend = Array.from({ length: 30 }, (_, index) => {
    const day = 14 - index;
    const date = day >= 0 ? `2026-12-${String(day + 1).padStart(2, '0')}` : '2026-11-30';
    return {
      date,
      newProjects: index % 5 === 0 ? 2 : 0,
      completed: index % 7 === 0 ? 1 : 0,
      delayed: 1 + (index % 3),
      completionRate: 30 + index,
    };
  });
  return {
    generatedAt: '2026-12-15T08:00:00.000Z',
    rangeDays: 30,
    overview: { total: 3, inProgress: 2, todayPending: 2, dueSoon: 0 },
    statusDistribution: [
      { status: 'not_started', label: '待启动', count: 0, ratio: 0 },
      { status: 'in_progress', label: '进行中', count: 1, ratio: 0.3333 },
      { status: 'delayed', label: '已延期', count: 1, ratio: 0.3333 },
      { status: 'completed', label: '已完成', count: 1, ratio: 0.3333 },
      { status: 'terminated', label: '已终止', count: 0, ratio: 0 },
    ],
    trend,
    teamLoad: [
      { team: '安全研发组', total: 2, inProgress: 2, pendingTasks: 8 },
      { team: '平台工程组', total: 1, inProgress: 0, pendingTasks: 0 },
    ],
    delayedProjects: [DELAYED_PROJECT],
    delayedTotal: 1,
    projects: PROJECTS,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const UNCONFIGURED_AI = {
  configured: false,
  missing: ['DSH_HOME'],
  profile: 'sdk',
  provider: 'deepseek-official',
  model: 'deepseek-v4-flash',
  dshHomeConfigured: false,
  dshBinConfigured: false,
  apiKeyProvided: false,
  hint: '请在后端 .env 中配置 DSH_HOME，然后重启服务。',
};

function installFetch(options: {
  me?: typeof ADMIN | typeof NORMAL;
  workflowFailures?: Array<{ action: 'start' | 'pause' | 'resume'; message: string }>;
  workflowCompleteOnPoll?: number;
  workflowProgressOnPoll?: Array<{
    poll: number;
    stage: PipelineStage;
    workflowMessage?: string;
    reports?: VersionSummaryDto['reports'];
    patches?: VersionSummaryDto['patches'];
  }>;
  configuredAi?: boolean;
  pendingPatchReview?: boolean;
  detailDelayMs?: number;
} = {}) {
  const me = options.me ?? ADMIN;
  const dedupProjects = makeOwnerProjects();
  const versions: ProjectDetailDto['productVersions'] = [];
  const workflowFailures = [...(options.workflowFailures ?? [])];
  const workflows = new Map<string, VersionWorkflowRunDto>();
  const startPrompts: string[] = [];
  let workflowPollCount = 0;
  const versionNumber = (projectId: string, versionId: string) =>
    versions.find(item => item.projectId === projectId && item.id === versionId)?.number
      ?? (versionId === 'ver2' ? '2.2.0' : 'v2.1');
  const workflowPromptFor = (number: string) => {
    const longContext = `上下文明细：${'漏洞条目与补丁处理记录；'.repeat(700)}`;
    return [
      `/goal 请使用 vuln-patch-mg skill 执行版本「${number}」漏洞处理流程`,
      '',
      '【项目资料】',
      '- 项目名称：进行中项目',
      `- 当前版本：${number}`,
      '- 扫描报告：scan-report.html',
      '- 补丁产物：fix-demo.patch',
      '- 历史操作记录：创建项目、上传报告、阶段更新',
      '- 处理进度：尚未启动',
      longContext,
      '',
      '【漏洞处理流程任务】',
      '请使用 vuln-patch-mg skill 完成扫描、分析、补丁制作、补丁安装、复扫与交付。',
    ].join('\n');
  };
  const delayedAfterRemind: ProjectDto = {
    ...DELAYED_PROJECT,
    lastRemindedAt: '2026-12-15T08:00:00.000Z',
  };
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    let body: Record<string, unknown> = {};
    if (bodyText) {
      try {
        body = JSON.parse(bodyText) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    if (url === '/api/auth/login' && method === 'POST') {
      return json({ token: 'tok', user: ADMIN });
    }
    if (url === '/api/auth/logout') return json({ ok: true });
    if (url === '/api/user/me') return json({ user: me });
    if (url.startsWith('/api/admin/projects/dashboard')) return json(makeSnapshot());
    if (url.startsWith('/api/admin/projects/remind')) {
      return json({ project: delayedAfterRemind });
    }
    if (url === '/api/admin/harness') return json({
      profile: 'sdk', provider: 'deepseek-official', model: 'demo', revision: '1',
      changes: method === 'POST' ? [{ id: 1, actor: 'admin', action: '添加', name: 'docs', recordedAt: new Date().toISOString() }] : [],
      mcp: method === 'POST' ? [body] : [], skills: [], plugins: [{ name: 'skill-office', enabled: true }],
    });
    if (url === '/api/ai/status' || url === '/api/user/ai/status') {
      if (!options.configuredAi) return json(UNCONFIGURED_AI);
      return json({
        ...UNCONFIGURED_AI,
        configured: true,
        missing: [],
        dshHomeConfigured: true,
        dshBinConfigured: true,
        apiKeyProvided: true,
        hint: '',
      });
    }
    if (url === '/api/user/ai/chat' && method === 'POST') {
      const reply = '已收到漏洞处理流程上下文并开始执行';
      const sessionId = String(body.sessionId ?? 'sess-1');
      const payload = [
        'event: delta',
        `data: ${JSON.stringify({ text: reply })}`,
        '',
        'event: done',
        `data: ${JSON.stringify({ sessionId, reply, finishReason: 'stop' })}`,
        '',
        '',
      ].join('\n');
      return new Response(payload, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    }
    if (url === '/api/user/projects' && method === 'GET') {
      return json({ projects: dedupProjects });
    }
    if (url === '/api/user/projects/create' && method === 'POST') {
      const created: OwnerProjectDto = {
        ...dedupProjects[0]!,
        id: 'p-new',
        name: String(body.name ?? '新项目'),
        product: String(body.product ?? ''),
        version: String(body.version ?? ''),
        team: String(body.team ?? ''),
        owner: String(body.owner ?? me.username),
        lifecycleStatus: 'in_progress',
        status: String(body.status ?? 'in_progress'),
        pipelineStage: String(body.pipelineStage ?? 'vuln_scan') as OwnerProjectDto['pipelineStage'],
        description: String(body.description ?? ''),
        planDueAt: String(body.planDueAt ?? ''),
        testEnv: {
          name: String(body.envName ?? ''),
          url: String(body.envUrl ?? ''),
          sshUsername: String(body.sshUsername ?? ''),
          sshPassword: String(body.sshPassword ?? ''),
          remark: String(body.envRemark ?? ''),
        },
      };
      dedupProjects.unshift(created);
      return json({ project: created }, 201);
    }
    if (url === '/api/user/projects/update' && method === 'POST') {
      const id = String(body.id ?? '');
      const existing = dedupProjects.find((item) => item.id === id) ?? dedupProjects[0]!;
      const updated: OwnerProjectDto = {
        ...existing,
        ...(typeof body.pipelineStage === 'string'
          ? { pipelineStage: body.pipelineStage as OwnerProjectDto['pipelineStage'] }
          : {}),
        ...(typeof body.name === 'string' ? { name: body.name } : {}),
      };
      return json({ project: updated });
    }
    if (url === '/api/user/projects/versions/create' && method === 'POST') {
      const version = {
        id: 'ver2', projectId: String(body.projectId), number: String(body.number),
        description: String(body.description), createdAt: '2026-12-13', updatedAt: '2026-12-13',
        pipelineStage: 'vuln_scan' as const, stageUpdatedAt: '2026-12-13',
      };
      versions.push(version);
      return json({ version }, 201);
    }
    if (url === '/api/user/projects/versions/stage' && method === 'POST') return json({ ok: true });
    if (url === '/api/user/projects/version-sessions' && method === 'POST') {
      return json({ ids: body.sessionId ? [body.sessionId] : [] });
    }
    if (url === '/api/user/projects/ai-version' && method === 'POST') return json({ ok: true });
    if (url.startsWith('/api/user/projects/artifacts/download?')) {
      if (decodeURIComponent(url).includes('补丁覆盖与阻塞报告')) {
        return new Response(
          '# 补丁覆盖与阻塞报告\n\n## 补丁覆盖范围\n\n- 已覆盖全部高危漏洞\n\n' +
          '| 检查项 | 结果 |\n| --- | --- |\n| 覆盖率 | 100% |\n\n' +
          '## 阻塞点说明\n\n- 无阻塞项\n\n## 风险评估\n\n- **低风险**，可进入安装验证\n',
          { headers: { 'Content-Type': 'text/markdown' } },
        );
      }
      return new Response('<h1>报告内容</h1>', { headers: { 'Content-Type': 'text/html' } });
    }
    if (url.startsWith('/api/user/projects/detail')) {
      if (options.detailDelayMs) {
        await new Promise(resolve => setTimeout(resolve, options.detailDelayMs));
      }
      const query = new URL(`http://localhost${url}`).searchParams;
      const id = query.get('id') ?? '';
      const found = dedupProjects.find((item) => item.id === id) ?? dedupProjects[0]!;
      const detail = makeDetail(found);
      detail.productVersions.unshift(...versions.filter(v => v.projectId === found.id));
      detail.versionSummaries = [
        ...(detail.versionSummaries ?? []),
        ...versions.filter(v => v.projectId === found.id).map(v => ({
          versionId: v.id,
          pipelineStage: v.pipelineStage,
          reports: [],
          patches: [],
        })),
      ];
      if (query.get('versionId') === 'ver2') {
        detail.selectedVersionId = 'ver2';
        detail.artifacts = { reports: [], patches: [] };
        detail.scans = [];
        detail.patchLinks = [];
        detail.remediation = makeRemediation('ver2');
      }
      if (options.pendingPatchReview && detail.selectedVersionId === 'ver1') {
        const patchName = 'fix-demo.patch';
        const message = '补丁制作完成，请确认接收当前补丁或指出不足';
        detail.patchWorkflow = {
          ready: false,
          stage: 'patch_review',
          message,
          patch: { name: patchName },
          coverageReport: { name: '补丁覆盖与阻塞报告-v2.1.md', hash: 'a'.repeat(64) },
          review: { status: 'pending', patch: patchName, feedback: '', at: '2026-12-15T03:00:00.000Z' },
        };
        detail.productVersions = detail.productVersions.map(version =>
          version.id === detail.selectedVersionId ? { ...version, pipelineStage: 'patch_review' } : version);
        detail.versionSummaries = detail.versionSummaries?.map(summary =>
          summary.versionId === detail.selectedVersionId
            ? { ...summary, pipelineStage: 'patch_review', workflowMessage: message }
            : summary);
      }
      const workflow = workflows.get(`${found.id}:${detail.selectedVersionId}`);
      if (workflow) detail.workflow = { ...workflow };
      return json(detail);
    }
    if (url.startsWith('/api/user/projects/workflow/')) {
      const [path, queryString = ''] = url.split('?');
      const action = path.split('/').pop() ?? '';
      const query = new URLSearchParams(queryString);
      const projectId = String(body.projectId ?? query.get('projectId') ?? '');
      const versionId = String(body.versionId ?? query.get('versionId') ?? '');
      const key = `${projectId}:${versionId}`;
      if (method === 'POST') {
        const failureIndex = workflowFailures.findIndex(item => item.action === action);
        if (failureIndex >= 0) {
          const [failure] = workflowFailures.splice(failureIndex, 1);
          return json({ error: failure!.message }, 500);
        }
      }
      const nowIso = () => new Date().toISOString();
      if (action === 'patch-review') {
        const choice = body.action === 'rework' ? 'rework' : 'accept';
        const feedback = typeof body.feedback === 'string' ? body.feedback : '';
        const patchName = 'fix-demo.patch';
        const stage = choice === 'accept' ? 'patch_install' : 'patch_dev';
        const message = choice === 'accept'
          ? '等待在测试环境安装补丁'
          : `补丁已退回补丁制作：${feedback}`;
        const current = workflows.get(key);
        if (current) {
          current.status = 'running';
          current.message = message;
          current.revision += 1;
          current.updatedAt = nowIso();
        }
        const workflow: VersionWorkflowRunDto = current ?? {
          projectId,
          versionId,
          status: 'running',
          message,
          error: '',
          revision: 1,
          startedAt: nowIso(),
          updatedAt: nowIso(),
        };
        workflows.set(key, workflow);
        const baseDetail = makeDetail(dedupProjects.find(item => item.id === projectId) ?? dedupProjects[0]!);
        const baseSummary = baseDetail.versionSummaries?.find(item => item.versionId === versionId);
        const summary = baseSummary
          ? { ...baseSummary, pipelineStage: stage as PipelineStage, workflowMessage: message }
          : undefined;
        if (summary && choice === 'rework') delete summary.coverageReport;
        const prompt = choice === 'accept'
          ? `/goal 用户已确认接收当前补丁「${patchName}」及补丁覆盖与阻塞报告，流程已推进至 next=install。`
          : `/goal 用户指出当前补丁存在以下不足并补充了缺失内容：\n${feedback}\n流程已回退至补丁制作阶段（next=package）。`;
        return json({
          workflow,
          patchWorkflow: {
            ready: false,
            stage,
            message,
            patch: choice === 'accept' ? { name: patchName } : undefined,
            ...(choice === 'accept'
              ? { coverageReport: { name: '补丁覆盖与阻塞报告-v2.1.md', hash: 'a'.repeat(64) } }
              : {}),
            review: { status: choice === 'accept' ? 'accepted' : 'rework', patch: patchName, feedback, at: nowIso() },
          },
          summary,
          prompt,
          action: choice,
        });
      }
      if (action === 'status') {
        const current = workflows.get(key);
        if (current?.status === 'running') {
          workflowPollCount += 1;
          if (options.workflowCompleteOnPoll && workflowPollCount >= options.workflowCompleteOnPoll) {
            current.status = 'completed';
            current.message = '流程执行完成';
            current.revision += 1;
            current.completedAt = nowIso();
            current.updatedAt = nowIso();
          }
        }
        const baseDetail = makeDetail(dedupProjects.find(item => item.id === projectId) ?? dedupProjects[0]!);
        const baseSummary = baseDetail.versionSummaries?.find(item => item.versionId === versionId);
        const advance = options.workflowProgressOnPoll?.find(item => item.poll === workflowPollCount);
        if (advance && current?.status === 'running' && advance.workflowMessage &&
            current.message !== advance.workflowMessage) {
          current.message = advance.workflowMessage;
          current.revision += 1;
          current.updatedAt = nowIso();
        }
        const stage = advance?.stage ?? baseSummary?.pipelineStage ?? 'vuln_scan';
        const workflow = current ?? {
          projectId, versionId, status: 'idle', message: '尚未启动', error: '', revision: 0, updatedAt: '',
        };
        return json({
          workflow,
          ...(baseSummary ? {
            summary: {
              ...baseSummary,
              pipelineStage: stage,
              workflowMessage: advance?.workflowMessage ?? baseSummary.workflowMessage,
              reports: advance?.reports ?? baseSummary.reports,
              patches: advance?.patches ?? baseSummary.patches,
            },
            patchWorkflow: baseDetail.patchWorkflow
              ? { ...baseDetail.patchWorkflow, stage }
              : { stage, message: advance?.workflowMessage ?? '' },
            scans: baseDetail.scans,
            artifacts: baseDetail.artifacts,
          } : {}),
        });
      }
      if (action === 'start') {
        const existing = workflows.get(key);
        if (existing && (existing.status === 'running' || existing.status === 'paused')) {
          return json({ error: '当前版本已有运行中的漏洞处理流程，请先暂停或等待完成' }, 409);
        }
        const number = versionNumber(projectId, versionId);
        const prompt = workflowPromptFor(number);
        startPrompts.push(prompt);
        const workflow: VersionWorkflowRunDto = {
          projectId,
          versionId,
          status: 'running',
          message: '等待在 AI 协作原生对话框中执行漏洞处理流程…',
          error: '',
          revision: (existing?.revision ?? 0) + 1,
          startedAt: nowIso(),
          updatedAt: nowIso(),
        };
        workflows.set(key, workflow);
        return json({ workflow, prompt });
      }
      if (action === 'pause' || action === 'resume') {
        const current = workflows.get(key);
        if (!current) return json({ error: '流程尚未启动', status: 409 }, 409);
        if (action === 'pause' && current.status === 'running') {
          current.status = 'paused';
          current.message = '流程已暂停，上下文已保留';
          current.pausedAt = nowIso();
          current.revision += 1;
          current.updatedAt = nowIso();
          return json({ workflow: current });
        }
        if (action === 'resume' && current.status === 'paused') {
          current.status = 'running';
          current.message = '正在恢复漏洞处理流程…';
          current.revision += 1;
          current.updatedAt = nowIso();
          return json({ workflow: current });
        }
        return json({ error: current.status === 'paused' ? '流程已暂停' : '流程正在运行中' }, 409);
      }
    }
    if (url === '/api/user/projects/release' && method === 'POST') {
      const id = String(body.projectId ?? '');
      const existing = dedupProjects.find((item) => item.id === id) ?? dedupProjects[0]!;
      const released: OwnerProjectDto = {
        ...existing,
        status: 'patch_released',
        lifecycleStatus: 'completed',
        pipelineStage: 'release',
      };
      return json({
        project: released,
        version: {
          id: 99,
          projectId: id,
          seq: 3,
          flowVersion: 'v3',
          action: 'release',
          stage: 'release',
          status: 'patch_released',
          note: '发布项目',
          createdAt: '2026-12-15T08:30:00.000Z',
        },
      });
    }
    if (url.startsWith('/api/user/projects/sessions')) {
      const id = new URL(`http://localhost${url}`).searchParams.get('id') ?? '';
      const project = dedupProjects.find((item) => item.id === id) ?? dedupProjects[0]!;
      return json({ sessions: makeDetail(project).sessions });
    }
    if (url.startsWith('/api/user/sessions/messages')) {
      return json({
        session: {
          id: 'sess-1',
          projectId: 'p1',
          title: '分析扫描报告',
          createdAt: '2026-12-15T02:10:00.000Z',
          updatedAt: '2026-12-15T02:12:00.000Z',
          messageCount: 2,
        },
        messages: [
          {
            id: 1,
            sessionId: 'sess-1',
            role: 'user',
            content: '帮我分析当前扫描报告',
            createdAt: '2026-12-15T02:10:00.000Z',
          },
          {
            id: 2,
            sessionId: 'sess-1',
            role: 'assistant',
            content: '已读取报告，建议优先修复严重漏洞。',
            createdAt: '2026-12-15T02:10:05.000Z',
          },
        ],
      });
    }
    return json({ error: `unmocked ${method} ${url}` }, 404);
  });
  vi.stubGlobal('fetch', mock);
  (mock as unknown as { startPrompts: string[] }).startPrompts = startPrompts;
  return mock;
}

describe('VulnSight app', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    window.location.hash = '';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('logs in from the login page and lands on the monitoring dashboard', async () => {
    installFetch();
    render(<App />);

    expect(await screen.findByText('Dashboard · 统一掌握项目状态与延期风险')).toBeTruthy();
    expect(screen.queryByText('一键填入')).toBeNull();
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'test-only' } });
    expect((screen.getByLabelText('用户名') as HTMLInputElement).value).toBe('admin');

    const loginButtons = screen.getAllByRole('button', { name: '登录' });
    fireEvent.click(loginButtons[loginButtons.length - 1]!);

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.queryByText('产品负责人负载分布')).toBeNull();
    expect(screen.queryByText('延期项目明细')).toBeNull();
  });

  it('manages Harness settings from the admin navigation', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/harness';
    installFetch();
    render(<App />);
    expect(await screen.findByRole('link', { name: 'Harness 配置' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '添加 MCP 服务器' }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'docs' } });
    expect(screen.getByRole('dialog').textContent).toContain('连接方式');
    expect(screen.getByRole('radio', { name: 'URL', checked: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(screen.getByRole('alert').textContent).toContain('HTTPS');
    fireEvent.change(screen.getByLabelText('URL', { selector: 'input[type=url]' }), { target: { value: 'https://example.com/mcp' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('https://example.com')).toBeTruthy();
    expect(screen.queryByText('https://example.com/mcp')).toBeNull();
    fireEvent.click(screen.getByText(/MCP 变更记录/));
    expect(screen.getByText('操作人 admin')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^插件/ }));
    expect(screen.getByText('办公文档技能')).toBeTruthy();
  });

  it('removes owner workload and delayed detail sections while keeping status drilldown', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    installFetch();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.queryByText('产品负责人负载分布')).toBeNull();
    expect(screen.queryByText('延期项目明细')).toBeNull();
    expect(screen.queryByLabelText('按产品负责人筛选')).toBeNull();
    expect(screen.queryByText('延期 5 天')).toBeNull();

    const legend = await screen.findByLabelText('状态图例');
    expect(screen.getByText('今日到期 1 个')).toBeTruthy();
    expect(screen.getByText('延期峰值 3')).toBeTruthy();
    fireEvent.click(within(legend).getByRole('button', { name: /已完成/ }));
    expect((await screen.findByRole('dialog')).textContent).toContain('已完成项目');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('supports KPI drilldown without global AI controls', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    installFetch();
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeTruthy();

    const totalCard = screen
      .getAllByRole('button')
      .find((button) => button.textContent?.includes('总项目数'));
    expect(totalCard).toBeTruthy();
    expect(totalCard!.textContent).toContain('3');
    fireEvent.click(totalCard!);

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('全部项目');
    expect(dialog.textContent).toContain('进行中项目');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(screen.queryByTitle('AI 助手')).toBeNull();
    expect(screen.queryByRole('button', { name: /AI 助手/ })).toBeNull();
  });

  it('lets non-admin users access the dashboard and manage all projects without the harness entry', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    const mock = installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByRole('heading', { name: '项目管理' })).toBeTruthy();
    expect(await screen.findByText('进行中项目')).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map(column => column.textContent?.trim())).toEqual([
      '项目', '产品负责人 / 运维负责人', '计划完成', '操作',
    ]);
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeTruthy();

    expect(screen.queryByTitle('Harness 配置')).toBeNull();
    const search = screen.getByLabelText('搜索项目');
    fireEvent.change(search, { target: { value: '已完成' } });
    expect(screen.queryByText('进行中项目')).toBeNull();
    expect(screen.getByText('已完成项目')).toBeTruthy();

    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '新建项目' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('待处理任务量')).toBeNull();
    expect(within(dialog).getByText('产品负责人')).toBeTruthy();
    expect(within(dialog).getByText('运维负责人')).toBeTruthy();
    expect(within(dialog).queryByText('阻塞/延期原因')).toBeNull();
    expect(within(dialog).queryByText('产品')).toBeNull();
    expect(within(dialog).queryByLabelText('产品版本号')).toBeNull();
    fireEvent.change(
      dialog.querySelector('input[placeholder="例如：支付网关安全加固"]')!,
      { target: { value: '新项目A' } },
    );
    fireEvent.change(within(dialog).getByLabelText('系统基线'), { target: { value: 'Ubuntu 24.04 LTS 系统基线' } });
    fireEvent.change(within(dialog).getByLabelText('基线版本号'), { target: { value: 'v3.0.0' } });
    fireEvent.change(within(dialog).getByLabelText('硬件型号'), { target: { value: '华为 TaiShan 2280' } });
    fireEvent.click(screen.getByRole('button', { name: '创建项目' }));
    expect(await screen.findByText('新项目A')).toBeTruthy();
    const createCall = mock.mock.calls.find(([input]) => String(input) === '/api/user/projects/create');
    const createBody = JSON.parse(String(createCall![1]!.body));
    expect(createBody.product).toBe('Ubuntu 24.04 LTS 系统基线');
    expect(createBody.baselineVersion).toBe('v3.0.0');
    expect(createBody.hardwareModel).toBe('华为 TaiShan 2280');
    expect(createBody.version).toBeUndefined();

    fireEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.queryByText('延期项目明细')).toBeNull();
  });

  it('lets a non-admin open the dashboard route directly', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/admin';
    installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeTruthy();
  });

  it('shows a no-access screen when a non-admin opens the harness route directly', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/harness';
    installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByText('当前账号没有管理员权限')).toBeTruthy();
    expect(screen.getByRole('button', { name: '切换账号' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回项目管理' }));
    expect(await screen.findByRole('heading', { name: '项目管理' })).toBeTruthy();
  });

  it('sends the full workflow prompt into the native dialog and starts automatically', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const mock = installFetch({
      configuredAi: true,
      workflowFailures: [{ action: 'start', message: 'DSH 运行时连接失败' }],
    });
    const chatRequests = () =>
      mock.mock.calls
        .filter(([input, init]) =>
          String(input) === '/api/user/ai/chat' && (init?.method ?? 'GET').toUpperCase() === 'POST')
        .map(([, init]) =>
          JSON.parse(String(init?.body)) as { projectId: string; versionId?: string; message: string });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '版本列表' }));
    expect(screen.queryByRole('button', { name: '启动' })).toBeNull();
    const versionButton = within(screen.getByRole('table', { name: '版本管理列表' })).getByRole('button', { name: 'v2.1' });
    await waitFor(() => expect(versionButton.hasAttribute('disabled')).toBe(false));
    fireEvent.click(versionButton);
    expect(screen.getByRole('button', { name: '版本详情' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '启动' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '暂停' })).toBeNull();
    expect(screen.queryByRole('button', { name: '继续' })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '启动' }).hasAttribute('disabled')).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: '启动' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('DSH 运行时连接失败');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '启动' }).hasAttribute('disabled')).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: '启动' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'AI 协作' }).getAttribute('aria-pressed')).toBe('true'));
    expect(await screen.findByText('已收到漏洞处理流程上下文并开始执行')).toBeTruthy();

    const startCalls = mock.mock.calls.filter(([input, init]) =>
      String(input).includes('/api/user/projects/workflow/start') && init?.method === 'POST');
    expect(startCalls).toHaveLength(2);
    expect(JSON.parse(String(startCalls[1]![1]!.body))).toEqual({ projectId: 'p1', versionId: 'ver1' });
    const startPrompts = (mock as unknown as { startPrompts: string[] }).startPrompts;
    expect(startPrompts).toHaveLength(1);
    const fullPrompt = startPrompts[0]!;
    expect(fullPrompt.startsWith('/goal ')).toBe(true);
    expect(fullPrompt).toContain('vuln-patch-mg');
    expect(fullPrompt).toContain('漏洞处理流程任务');
    expect(fullPrompt.length).toBeGreaterThan(8000);
    const firstChat = chatRequests();
    expect(firstChat).toHaveLength(1);
    expect(firstChat[0]!.projectId).toBe('p1');
    expect(firstChat[0]!.versionId).toBe('ver1');
    expect(firstChat[0]!.message).toBe(fullPrompt);

    // 原生对话框保持原有结构与行为，没有额外的流程专属会话
    expect(screen.getByRole('heading', { name: '项目会话' })).toBeTruthy();
    expect(screen.queryByText(/版本 v2\.1 · 漏洞处理流程/)).toBeNull();
    const textarea = screen.getByPlaceholderText(
      '描述你的目标，例如：分析最新扫描报告并给出修复建议…',
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe('');

    fireEvent.change(textarea, { target: { value: '请继续分析剩余高危漏洞' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(chatRequests()).toHaveLength(2));
    expect(chatRequests()[1]!.message).toBe('请继续分析剩余高危漏洞');
    expect(await screen.findByText('请继续分析剩余高危漏洞')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '版本详情' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '暂停' }).hasAttribute('disabled')).toBe(false));
    expect(screen.getByRole('button', { name: '继续' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: '启动' })).toBeNull();
    expect(screen.getByText('运行中')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '继续' }).hasAttribute('disabled')).toBe(false));
    expect(screen.queryByRole('button', { name: '暂停' })).toBeNull();
    expect(screen.getByText('已暂停')).toBeTruthy();
    expect(mock.mock.calls.some(([input, init]) =>
      String(input).includes('/api/user/projects/workflow/pause') && init?.method === 'POST')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '暂停' })).toBeTruthy());
    expect(mock.mock.calls.some(([input, init]) =>
      String(input).includes('/api/user/projects/workflow/resume') && init?.method === 'POST')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'AI 协作' }));
    expect(screen.getByRole('heading', { name: '项目会话' })).toBeTruthy();
    expect(await screen.findByText('帮我分析当前扫描报告')).toBeTruthy();
    expect(screen.queryByText(/版本 v2\.1 · 漏洞处理流程/)).toBeNull();
    const dialogInput = screen.getByPlaceholderText(
      '描述你的目标，例如：分析最新扫描报告并给出修复建议…',
    ) as HTMLTextAreaElement;
    expect(dialogInput.disabled).toBe(false);
    expect(screen.getByRole('button', { name: '发送' })).toBeTruthy();
  });

  it('pops up patch confirmation after patch build and rolls back to patching with feedback', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const mock = installFetch({ configuredAi: true, pendingPatchReview: true });
    render(<App />);

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('补丁制作完成确认');
    expect(dialog.textContent).toContain('fix-demo.patch');
    const acceptOption = within(dialog).getByRole('radio', {
      name: /确认接收当前补丁并继续推进后续流程/,
    });
    expect((acceptOption as HTMLInputElement).checked).toBe(true);
    const reworkOption = within(dialog).getByRole('radio', {
      name: /指出当前补丁存在的不足并补充缺失内容/,
    });
    fireEvent.click(reworkOption);
    expect((acceptOption as HTMLInputElement).checked).toBe(false);
    expect((reworkOption as HTMLInputElement).checked).toBe(true);
    const feedback = within(dialog).getByLabelText('补丁不足与需补充内容') as HTMLTextAreaElement;
    fireEvent.click(within(dialog).getByRole('button', { name: '提交不足并退回补丁制作' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('请填写当前补丁存在的不足与缺失内容');
    fireEvent.change(feedback, { target: { value: '缺少 libssl3 依赖补丁，请补充对应 deb 包' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '提交不足并退回补丁制作' }));

    await waitFor(() => {
      const call = mock.mock.calls.find(([input, init]) => {
        if (String(input) !== '/api/user/projects/workflow/patch-review' || init?.method !== 'POST') return false;
        const body = JSON.parse(String(init?.body)) as { action?: string; feedback?: string };
        return body.action === 'rework' && body.feedback === '缺少 libssl3 依赖补丁，请补充对应 deb 包';
      });
      expect(call).toBeTruthy();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'AI 协作' }).getAttribute('aria-pressed')).toBe('true');
    const chatCalls = () => mock.mock.calls.filter(([input, init]) =>
      String(input) === '/api/user/ai/chat' && (init?.method ?? 'GET').toUpperCase() === 'POST');
    await waitFor(() => expect(chatCalls().length).toBeGreaterThan(0));
    const prompt = JSON.parse(String(chatCalls()[chatCalls().length - 1]![1]!.body)) as { message: string };
    expect(prompt.message).toContain('缺少 libssl3 依赖补丁');
    expect(prompt.message).toContain('next=package');
    expect(await screen.findByText('已收到漏洞处理流程上下文并开始执行')).toBeTruthy();
    expect(await screen.findByText(/已将版本「v2\.1」的补丁退回补丁制作/)).toBeTruthy();
  });

  it('keeps the version list focused on management and opens the selected version details', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const mock = installFetch({ me: NORMAL });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '版本列表' }));
    const table = () => within(screen.getByRole('table', { name: '版本管理列表' }));
    const waitIdle = () => waitFor(() =>
      expect(screen.getByRole('button', { name: '新建版本' }).hasAttribute('disabled')).toBe(false));
    const detailCallCount = (versionId: string) => mock.mock.calls.filter(([input]) =>
      String(input).startsWith('/api/user/projects/detail') && String(input).includes(`versionId=${versionId}`)).length;

    expect(table().getByText('scan-report.html')).toBeTruthy();
    expect(screen.queryByLabelText('当前版本')).toBeNull();
    expect(screen.queryByRole('heading', { name: /漏洞处理流程/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: '漏洞修复看板' })).toBeNull();
    expect(screen.queryByRole('button', { name: '启动' })).toBeNull();
    const versionButton = table().getByRole('button', { name: 'v2.1' });
    expect(versionButton.className).toContain('cursor-pointer');
    expect(versionButton.className).toContain('enabled:hover:text-primary');
    expect(versionButton.getAttribute('title')).toBe('查看版本 v2.1 的漏洞处理流程与修复看板');
    await waitIdle();

    fireEvent.click(table().getByRole('button', { name: 'v2.1' }));
    expect(screen.getByRole('button', { name: '版本详情' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '漏洞修复看板' })).toBeTruthy();
    await waitIdle();

    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    await waitIdle();
    fireEvent.click(screen.getByRole('button', { name: '新建版本' }));
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: '2.2.0' } });
    fireEvent.click(screen.getByRole('button', { name: '创建版本' }));
    await waitFor(() => expect(table().getByText('2.2.0')).toBeTruthy());
    await waitIdle();
    expect(table().getAllByRole('row')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '版本列表' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('heading', { name: /漏洞处理流程/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: '漏洞修复看板' })).toBeNull();

    const beforeV21 = detailCallCount('ver1');
    fireEvent.click(table().getByRole('button', { name: 'v2.1' }));
    expect(screen.getByRole('button', { name: '版本详情' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' })).toBeTruthy());
    expect(detailCallCount('ver1')).toBe(beforeV21 + 1);
    const coverageStats = () => within(screen.getByLabelText('补丁覆盖统计'));
    const statValue = (label: string) => coverageStats().getByText(label).nextElementSibling?.textContent;
    await waitFor(() => expect(statValue('总漏洞数')).toBe('5'));
    expect(screen.getByText('版本 v2.1 · 初次扫描与漏洞复扫统计对比')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '原始扫描数据' })).toBeNull();
    expect(screen.queryByRole('table', { name: /原始数据/ })).toBeNull();
    expect(statValue('已修复漏洞数量')).toBe('2');
    expect(statValue('未修复漏洞数量')).toBe('3');
    expect(screen.queryByRole('table', { name: '未修复漏洞明细' })).toBeNull();
    expect(screen.queryByRole('heading', { name: '未修复漏洞明细' })).toBeNull();
    await waitIdle();

    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    await waitIdle();
    const beforeV22 = detailCallCount('ver2');
    fireEvent.click(table().getByRole('button', { name: '2.2.0' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '漏洞处理流程 · 2.2.0' })).toBeTruthy());
    expect(detailCallCount('ver2')).toBe(beforeV22 + 1);
    await waitFor(() => expect(statValue('总漏洞数')).toBe('4'));
    expect(screen.getByRole('heading', { name: '漏洞修复看板' })).toBeTruthy();
    expect(screen.getByText('版本 2.2.0 · 初次扫描与漏洞复扫统计对比')).toBeTruthy();
    expect(statValue('已修复漏洞数量')).toBe('3');
    expect(statValue('未修复漏洞数量')).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: '项目概览' }));
    expect(screen.queryByLabelText('漏洞修复看板')).toBeNull();
    expect(screen.queryByRole('heading', { name: '漏洞修复看板' })).toBeNull();
    expect(screen.getByRole('heading', { name: '项目信息' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '版本管理' })).toBeNull();
    expect(screen.queryByRole('list', { name: '项目版本' })).toBeNull();
  });

  it('shows a loading state and prevents duplicate navigation while opening version details', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const mock = installFetch({ me: NORMAL, detailDelayMs: 120 });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '版本列表' }));
    const table = () => within(screen.getByRole('table', { name: '版本管理列表' }));
    const waitIdle = () => waitFor(() =>
      expect(screen.getByRole('button', { name: '新建版本' }).hasAttribute('disabled')).toBe(false));
    await waitIdle();
    fireEvent.click(screen.getByRole('button', { name: '新建版本' }));
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: '2.2.0' } });
    fireEvent.click(screen.getByRole('button', { name: '创建版本' }));
    await waitFor(() => expect(table().getByText('2.2.0')).toBeTruthy());
    await waitIdle();

    const detailCalls = (versionId: string) => mock.mock.calls.filter(([input]) =>
      String(input).startsWith('/api/user/projects/detail') && String(input).includes(`versionId=${versionId}`)).length;
    const before = detailCalls('ver1');
    fireEvent.click(table().getByRole('button', { name: 'v2.1' }));
    expect(screen.getByRole('button', { name: '版本详情' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').textContent).toContain('正在加载版本「v2.1」的漏洞处理流程与修复看板');
    expect(screen.getByRole('button', { name: '刷新详情' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '新建版本' }).hasAttribute('disabled')).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(detailCalls('ver1')).toBe(before + 1);
    expect(screen.getByRole('status').textContent).toContain('正在加载版本「v2.1」');
    await waitFor(() => expect(screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' })).toBeTruthy());
    expect(screen.queryByText(/正在加载版本「v2\.1」/)).toBeNull();
    await waitIdle();
  });

  it('removes version management and the remediation dashboard out of project overview', () => {
    const detail = makeDetail(toOwner(DELAYED_PROJECT));
    render(<ProjectOverview detail={detail} onEditEnvironment={vi.fn()} />);
    expect(screen.getByRole('heading', { name: '项目信息' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '版本管理' })).toBeNull();
    expect(screen.queryByRole('heading', { name: '漏洞修复看板' })).toBeNull();
    expect(screen.queryByText('风险等级分布')).toBeNull();
    expect(screen.queryByText('历次扫描漏洞数量')).toBeNull();
  });

  it('renders project environment and owner fields for an empty project without version management', () => {
    const project = toOwner(DELAYED_PROJECT);
    project.testEnv = { name: '', url: '', sshUsername: '', sshPassword: '', remark: '' };
    const edit = vi.fn();
    render(<ProjectOverview detail={{ ...makeDetail(project), selectedVersionId: null, productVersions: [], scans: [] }}
      onEditEnvironment={edit} />);

    expect(screen.getByRole('heading', { name: '项目信息' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '版本管理' })).toBeNull();
    expect(screen.queryByText('暂无产品版本')).toBeNull();
    expect(screen.getByText('产品负责人')).toBeTruthy();
    expect(screen.getByText('运维负责人')).toBeTruthy();
    expect(screen.getByText('系统基线')).toBeTruthy();
    expect(screen.getByText('VulnSight 扫描引擎')).toBeTruthy();
    expect(screen.queryByText('产品版本号')).toBeNull();
    expect(screen.getByText('基线版本号')).toBeTruthy();
    expect(screen.getByText('Ubuntu 24.04 LTS 基线')).toBeTruthy();
    expect(screen.getByText('硬件型号')).toBeTruthy();
    expect(screen.getByText('华为 TaiShan 2280')).toBeTruthy();
    for (const label of ['计划完成', '产品版本', '待处理任务', '负责团队', '负责人']) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.queryByRole('heading', { name: '测试环境' })).toBeNull();
    expect(screen.queryByText('SSH 用户名')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '配置测试环境' }));
    expect(edit).toHaveBeenCalledOnce();
  });

  it('polls running workflow status every 5 seconds and stops once terminal', async () => {
    expect(WORKFLOW_STATUS_POLL_INTERVAL_MS).toBe(5000);
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const intervalSpy = vi.spyOn(window, 'setInterval');
    const clearSpy = vi.spyOn(window, 'clearInterval');
    const mock = installFetch({ workflowCompleteOnPoll: 2 });
    try {
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: '版本详情' }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '启动' }).hasAttribute('disabled')).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: '启动' }));
      const statusCalls = () => mock.mock.calls.filter(([input, init]) =>
        String(input).includes('/api/user/projects/workflow/status') &&
        (init?.method ?? 'GET').toUpperCase() === 'GET');
      await waitFor(() => expect(statusCalls()).toHaveLength(1));
      const pollCalls = intervalSpy.mock.calls.filter(([, ms]) => ms === WORKFLOW_STATUS_POLL_INTERVAL_MS);
      expect(pollCalls).toHaveLength(1);
      await new Promise(resolve => setTimeout(resolve, 60));
      expect(statusCalls()).toHaveLength(1);
      const poll = pollCalls[0]![0] as () => void;
      poll();
      await waitFor(() => expect(statusCalls()).toHaveLength(2));
      fireEvent.click(screen.getByRole('button', { name: '版本详情' }));
      await waitFor(() => expect(screen.getByText('已完成')).toBeTruthy());
      expect(within(screen.getByLabelText('漏洞处理流程操作区')).getByRole('status').textContent)
        .toBe('流程执行完成');
      expect(clearSpy).toHaveBeenCalled();
      poll();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(statusCalls()).toHaveLength(2);
    } finally {
      intervalSpy.mockRestore();
      clearSpy.mockRestore();
    }
  });

  it('keeps polling until workflow status leaves running even when release stage is reached', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const intervalSpy = vi.spyOn(window, 'setInterval');
    const clearSpy = vi.spyOn(window, 'clearInterval');
    const mock = installFetch({
      workflowProgressOnPoll: [{
        poll: 2,
        stage: 'release',
        workflowMessage: '发布校验通过',
      }],
      workflowCompleteOnPoll: 3,
    });
    try {
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: '版本详情' }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '启动' }).hasAttribute('disabled')).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: '启动' }));
      const statusCalls = () => mock.mock.calls.filter(([input, init]) =>
        String(input).includes('/api/user/projects/workflow/status') &&
        (init?.method ?? 'GET').toUpperCase() === 'GET');
      await waitFor(() => expect(statusCalls()).toHaveLength(1));
      const pollIndex = intervalSpy.mock.calls.findIndex(([, ms]) => ms === WORKFLOW_STATUS_POLL_INTERVAL_MS);
      const poll = intervalSpy.mock.calls[pollIndex]![0] as () => void;
      const pollTimer = intervalSpy.mock.results[pollIndex]!.value;
      const cleared = () => clearSpy.mock.calls.some(([id]) => id === pollTimer);
      poll();
      await waitFor(() => expect(statusCalls()).toHaveLength(2));
      fireEvent.click(screen.getByRole('button', { name: '版本详情' }));
      await waitFor(() =>
        expect(within(screen.getByLabelText('漏洞处理流程操作区')).getByRole('status').textContent)
          .toBe('发布校验通过'));
      expect(screen.getByText('运行中')).toBeTruthy();
      expect(cleared()).toBe(false);
      poll();
      await waitFor(() => expect(statusCalls()).toHaveLength(3));
      await waitFor(() => expect(screen.getByText('已完成')).toBeTruthy());
      await waitFor(() => expect(cleared()).toBe(true));
    } finally {
      intervalSpy.mockRestore();
      clearSpy.mockRestore();
    }
  });

  it('updates version workflow stage and scan summary fields live from status polling', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const intervalSpy = vi.spyOn(window, 'setInterval');
    const baseDetail = makeDetail(toOwner(PROJECTS[0]!));
    const baseReport = baseDetail.versionSummaries![0]!.reports[0]!;
    const makeReport = (
      name: string,
      phase: VersionSummaryDto['reports'][number]['phase'],
      date: string,
      id: string,
      total: number,
    ): VersionSummaryDto['reports'][number] => ({
      file: { ...baseReport.file, name, updatedAt: `${date}T03:30:00.000Z`, size: 3000 },
      phase,
      scan: {
        ...baseReport.scan!,
        id,
        fileName: name,
        scanDate: date,
        startedAt: `${date}T01:00:00Z`,
        finishedAt: `${date}T01:30:00Z`,
        totalFindings: total,
        severity: { critical: 0, high: 1, medium: 1, low: total - 2, info: 0 },
      },
    });
    const reports = [
      makeReport('Nessus-初扫-2026-12-21-236.html', 'baseline', '2026-12-21', 'scan-baseline', 5),
      makeReport('Nessus-首次复扫-2026-12-22-301.html', 'first', '2026-12-22', 'scan-first', 3),
      makeReport('Nessus-恢复重装后复扫-2026-12-23-355.html', 'second', '2026-12-23', 'scan-second', 1),
    ];
    installFetch({
      workflowProgressOnPoll: [{
        poll: 2,
        stage: 'vuln_report',
        workflowMessage: '扫描完成，正在分析漏洞',
        reports,
      }],
    });
    try {
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: '版本详情' }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '启动' }).hasAttribute('disabled')).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: '启动' }));
      await waitFor(() =>
        expect(intervalSpy.mock.calls.some(([, ms]) => ms === WORKFLOW_STATUS_POLL_INTERVAL_MS)).toBe(true));
      await new Promise(resolve => setTimeout(resolve, 20));
      fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
      const table = within(await screen.findByRole('table', { name: '版本管理列表' }));
      expect(table.getByText('漏洞扫描')).toBeTruthy();
      const pollCalls = intervalSpy.mock.calls.filter(([, ms]) => ms === WORKFLOW_STATUS_POLL_INTERVAL_MS);
      const poll = pollCalls[pollCalls.length - 1]![0] as () => void;
      poll();
      await waitFor(() => expect(table.getByText('漏洞分析报告')).toBeTruthy());
      expect(table.getByText('扫描完成，正在分析漏洞')).toBeTruthy();
      expect(table.getByText('2026-12-21')).toBeTruthy();
      expect(table.getByText('2026-12-22')).toBeTruthy();
      expect(table.getByText('2026-12-23')).toBeTruthy();
      expect(table.getByText('共 5 项')).toBeTruthy();
      expect(table.getByText('共 3 项')).toBeTruthy();
      expect(table.getByText('共 1 项')).toBeTruthy();
      for (const name of [
        'Nessus-初扫-2026-12-21-236.html',
        'Nessus-首次复扫-2026-12-22-301.html',
        'Nessus-恢复重装后复扫-2026-12-23-355.html',
      ]) {
        const link = table.getByRole('link', { name });
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toBe('noopener noreferrer');
        expect(link.getAttribute('href')).toContain('versionId=ver1');
        expect(link.getAttribute('href')).toContain('inline=1');
      }
      fireEvent.click(screen.getByRole('button', { name: '版本详情' }));
      expect(within(screen.getByLabelText('漏洞处理流程操作区')).getByRole('status').textContent)
        .toBe('扫描完成，正在分析漏洞');
    } finally {
      intervalSpy.mockRestore();
    }
  });

  it('truncates long patch download names and keeps the full file downloadable', () => {
    const detail = makeDetail(toOwner(PROJECTS[0]!));
    const longName = 'ubuntu-24.04-security-comprehensive-kernel-and-userspace-remediation-package-2026-12-21.tar.gz';
    const patch = { ...detail.versionSummaries![0]!.patches[0]!, name: longName };
    detail.versionSummaries![0]!.patches = [patch];
    detail.artifacts.patches = [{ ...detail.artifacts.patches[0]!, name: longName }];
    const onDownload = vi.fn();
    render(<VersionManagementList
      detail={detail}
      busy={false}
      onSelect={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onDownload={onDownload}
    />);
    const link = screen.getByRole('button', { name: `下载 ${longName}` });
    expect(link.getAttribute('title')).toBe(`下载 ${longName}`);
    expect(link.className).toContain('min-w-0');
    const label = within(link).getByText(longName);
    expect(label.className).toContain('truncate');
    expect(label.className).toContain('min-w-0');
    fireEvent.click(link);
    expect(onDownload).toHaveBeenCalledWith('ver1', detail.artifacts.patches[0]);
  });

  it('keeps project navigation mounted while DSH displays a conversation below it', async () => {
    installFetch({ me: ADMIN });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    render(<ProjectDetailPage projectId="p1" nativeChat />);
    const chat = await screen.findByRole('button', { name: 'AI 协作' });
    const newVersion = screen.getByRole('button', { name: '新建版本' });
    fireEvent.click(chat);
    const host = new URL(window.location.origin);
    host.port = '3080';
    await waitFor(() => expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'vulninsight:open-chat', projectId: 'p1' }), host.origin,
    ));
    const request = post.mock.calls.find(([data]) => data.type === 'vulninsight:open-chat')![0];
    expect(request).toMatchObject({ versionId: 'ver1', versionNumber: 'v2.1' });
    expect((screen.getByLabelText('AI 协作版本') as HTMLSelectElement).value).toBe('ver1');
    const port = { postMessage: vi.fn(), close: vi.fn() };
    const bind = (versionId: string) => fireEvent(window, new MessageEvent('message', {
      source: window.parent, origin: host.origin, ports: [port as unknown as MessagePort],
      data: { ...request, versionId, type: 'vulninsight:version-sessions', sessionId: 'native-id' },
    }));
    bind('wrong-version');
    bind('ver1');
    await waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ ids: ['native-id'] }));
    expect(port.postMessage).toHaveBeenCalledTimes(1);
    const ready = (requestId: string) => fireEvent(window, new MessageEvent('message', {
      source: window.parent, origin: host.origin, data: { ...request, requestId, type: 'vulninsight:chat-ready' },
    }));
    ready('stale');
    expect(screen.getByText('正在打开项目对话…')).toBeTruthy();
    ready(request.requestId);
    expect(post).toHaveBeenCalledWith({ projectId: 'p1', requestId: request.requestId, type: 'vulninsight:chat-layout', height: expect.any(Number) }, host.origin);
    expect(screen.queryByText('正在打开项目对话…')).toBeNull();
    expect(document.querySelector('[data-chat-ready]')).not.toBeNull();
    expect(chat.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '新建版本' })).toBe(newVersion);
    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    expect(post).toHaveBeenCalledWith({ projectId: 'p1', requestId: request.requestId, type: 'vulninsight:cancel-chat' }, host.origin);
    expect(await screen.findByRole('table', { name: '版本管理列表' })).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-chat-ready]')).toBeNull());
    const scroll = screen.getByTestId('version-list-scroll');
    expect(scroll.className).toContain('overflow-x-auto');
    expect(scroll.className).toContain('overscroll-x-contain');
    fireEvent.click(screen.getByRole('button', { name: '项目概览' }));
    expect(await screen.findByRole('heading', { name: '项目信息' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '版本管理' })).toBeNull();
    expect(document.querySelector('[data-chat-ready]')).toBeNull();
    expect(screen.getByRole('button', { name: 'AI 协作' })).toBe(chat);
  });

  it('renders project detail sections, stage update, release flow and AI session history', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const fetchMock = installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByRole('heading', { name: '进行中项目' })).toBeTruthy();
    expect(screen.getByText('测试环境')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '版本列表' })).toBeNull();
    expect(screen.queryByText('变更记录')).toBeNull();
    expect(screen.queryByText('流程阶段更新为「漏洞验证」')).toBeNull();
    const sections = within(screen.getByRole('group', { name: '项目分区' }));
    expect(sections.getAllByRole('button').map(button => button.textContent)).toEqual([
      '项目概览', '版本列表', '版本详情', 'AI 协作',
    ]);
    expect(screen.queryByRole('heading', { name: '版本管理' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '编辑环境' }));
    expect(document.activeElement).toBe(within(screen.getByRole('dialog')).getByLabelText('环境名称'));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '显示密码' }));
    expect(screen.getByRole('button', { name: '隐藏密码' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    expect(screen.queryByLabelText('当前版本')).toBeNull();
    expect(screen.queryByRole('heading', { name: /漏洞处理流程/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: '漏洞修复看板' })).toBeNull();
    expect(screen.queryByRole('button', { name: '启动' })).toBeNull();
    const table = within(screen.getByRole('table', { name: '版本管理列表' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '新建版本' }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: '编辑版本 v2.1' }));
    expect((screen.getByLabelText('版本号') as HTMLInputElement).value).toBe('v2.1');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '删除版本 v2.1' }));
    expect(screen.getByRole('dialog').textContent).toContain('确认删除版本');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(table.getAllByRole('columnheader').map(h => h.textContent)).toEqual([
      '版本号', '流程状态', '扫描日期', '扫描结果', '漏扫报告', '补丁下载链接',
      '补丁SHA-256', '补丁覆盖与阻塞报告', '复扫时间', '复扫结果', '复扫报告',
    ]);
    expect(table.getByText('a'.repeat(64))).toBeTruthy();
    expect(table.getAllByRole('row')).toHaveLength(2);
    expect(table.getByText('2026-12-15')).toBeTruthy();
    const reportLink = table.getByRole('link', { name: 'scan-report.html' });
    expect(reportLink.getAttribute('target')).toBe('_blank');
    expect(reportLink.getAttribute('rel')).toBe('noopener noreferrer');
    const reportUrl = new URL(reportLink.getAttribute('href')!, window.location.origin);
    expect(reportUrl.pathname).toBe('/api/user/projects/artifacts/download');
    expect(reportUrl.searchParams.get('id')).toBe('p1');
    expect(reportUrl.searchParams.get('versionId')).toBe('ver1');
    expect(reportUrl.searchParams.get('kind')).toBe('report');
    expect(reportUrl.searchParams.get('name')).toBe('scan-report.html');
    expect(reportUrl.searchParams.get('inline')).toBe('1');
    const coverageLink = table.getByRole('link', { name: '补丁覆盖与阻塞报告-v2.1.md' });
    expect(coverageLink.getAttribute('target')).toBe('_blank');
    expect(coverageLink.getAttribute('rel')).toBe('noopener noreferrer');
    const coverageUrl = new URL(coverageLink.getAttribute('href')!, window.location.origin);
    expect(coverageUrl.pathname).toBe('/api/user/projects/artifacts/download');
    expect(coverageUrl.searchParams.get('kind')).toBe('report');
    expect(coverageUrl.searchParams.get('name')).toBe('补丁覆盖与阻塞报告-v2.1.md');
    expect(coverageUrl.searchParams.get('inline')).toBe('1');
    fireEvent.click(coverageLink);
    const coverageDialog = await screen.findByRole('dialog');
    await waitFor(() => expect(coverageDialog.textContent).toContain('100%'));
    expect(coverageDialog.textContent).toContain('补丁覆盖范围');
    expect(coverageDialog.textContent).toContain('阻塞点说明');
    expect(coverageDialog.textContent).toContain('风险评估');
    expect(coverageDialog.textContent).not.toContain('## 补丁覆盖范围');
    expect(within(coverageDialog).getByRole('table')).toBeTruthy();
    expect(within(coverageDialog).getByText('低风险').tagName).toBe('STRONG');
    fireEvent.click(within(coverageDialog).getAllByRole('button', { name: '关闭' }).at(-1)!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(table.getByText('fix-demo.patch')).toBeTruthy();
    expect(screen.queryByText('连接器扫描')).toBeNull();
    expect(screen.queryByRole('button', { name: /上传报告|上传补丁/ })).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(fetchMock.mock.calls.some(([path]) => String(path).startsWith('/api/user/connectors'))).toBe(false);
    expect(screen.queryByRole('heading', { name: '项目会话' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'AI 协作' }));
    expect(screen.getByRole('heading', { name: '项目会话' })).toBeTruthy();
    expect((screen.getByLabelText('AI 协作版本') as HTMLSelectElement).value).toBe('ver1');
    expect(await screen.findByText('帮我分析当前扫描报告')).toBeTruthy();
    expect(await screen.findByText('DSH 运行时尚未配置')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '项目概览' }));
    expect(screen.getByRole('button', { name: '显示密码' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    const listTable = within(await screen.findByRole('table', { name: '版本管理列表' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '新建版本' }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(listTable.getByRole('button', { name: 'v2.1' }));
    expect(screen.getByRole('button', { name: '版本详情' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' })).toBeTruthy();
    const stageFlow = screen.getByLabelText('版本阶段');
    expect(within(stageFlow).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual([
      '漏洞扫描', '漏洞分析报告', '补丁制作', '补丁覆盖与阻塞报告', '修复漏洞', '漏洞复扫',
    ]);
    expect(within(stageFlow).queryByRole('button', { name: '发布' })).toBeNull();
    expect(stageFlow.querySelectorAll('li > span[aria-hidden]')).toHaveLength(5);
    expect(screen.getByRole('button', { name: '漏洞扫描' }).getAttribute('aria-current')).toBe('step');
    const patchStageButton = screen.getByRole<HTMLButtonElement>('button', { name: '补丁制作' });
    await waitFor(() => expect(patchStageButton.disabled).toBe(false));
    fireEvent.click(patchStageButton);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === '/api/user/projects/versions/stage' &&
            String(init?.body ?? '').includes('"pipelineStage":"patch_dev"') &&
            String(init?.body ?? '').includes('"versionId":"ver1"'),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText(/流程阶段已更新为「补丁制作」/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '发布版本' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('关联补丁产物');
    fireEvent.click(screen.getByRole('button', { name: '确认发布' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => String(input) === '/api/user/projects/release'),
      ).toBe(true),
    );
    expect(await screen.findByText(/版本已发布（v2.1）/)).toBeTruthy();
  });

  it('renders DSH project panels without a second login or the portal sidebar', async () => {
    window.history.replaceState(null, '', '/?shell=dsh#/projects');
    try {
      installFetch();
      render(<App />);
      // The host sign-in has already set the project session cookie.
      expect(await screen.findByRole('heading', { name: '项目管理' })).toBeTruthy();
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('routes retired connector links to projects without a connector menu', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/connectors';
    installFetch();
    render(<App />);
    expect(await screen.findByRole('heading', { name: '项目管理' })).toBeTruthy();
    expect(screen.queryByTitle('连接器')).toBeNull();
  });

  it('shows initial scan, patch downloads and every rescan in the merged version list', () => {
    const detail = makeDetail(toOwner(PROJECTS[0]!));
    const summary = detail.versionSummaries![0]!;
    const baseScan = detail.scans[0]!;
    const baseFile = summary.reports[0]!.file;
    const rescan = (name: string, date: string, phase: 'first' | 'second') => {
      const scan = {
        ...baseScan,
        id: name,
        fileName: name,
        scanDate: date,
        startedAt: `${date}T01:00:00Z`,
        finishedAt: `${date}T01:30:00Z`,
        severity: { critical: 0, high: 0, medium: 0, low: 1, info: 2 },
        totalFindings: 3,
      };
      return {
        file: { ...baseFile, name, updatedAt: `${date}T01:30:00Z` },
        phase,
        scan,
      };
    };
    summary.reports.push(
      rescan('Nessus-首次复扫-2026-12-16-228.html', '2026-12-16', 'first'),
      rescan('Nessus-恢复重装后复扫-2026-12-17-229.html', '2026-12-17', 'second'),
    );
    const onDownload = vi.fn();
    const onSelect = vi.fn();
    render(<VersionManagementList detail={detail} busy={false} onSelect={onSelect} onEdit={vi.fn()}
      onDelete={vi.fn()} onDownload={onDownload} />);

    const table = within(screen.getByRole('table', { name: '版本管理列表' }));
    const versionButton = table.getByRole('button', { name: 'v2.1' });
    expect(versionButton.className).toContain('cursor-pointer');
    fireEvent.click(versionButton);
    expect(onSelect).toHaveBeenCalledWith('ver1');
    expect(table.getByText('2026-12-15')).toBeTruthy();
    expect(table.getByText('2026-12-16')).toBeTruthy();
    expect(table.getByText('2026-12-17')).toBeTruthy();
    expect(table.getAllByText('恢复重装后复扫')).toHaveLength(3);
    expect(table.getAllByText('低危 1')).toHaveLength(2);
    fireEvent.click(table.getByText('fix-demo.patch'));
    expect(onDownload).toHaveBeenCalledWith('ver1', expect.objectContaining({ name: 'fix-demo.patch' }));
    for (const name of ['Nessus-首次复扫-2026-12-16-228.html', 'Nessus-恢复重装后复扫-2026-12-17-229.html']) {
      const link = table.getByRole('link', { name });
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      const url = new URL(link.getAttribute('href')!, window.location.origin);
      expect(url.searchParams.get('versionId')).toBe('ver1');
      expect(url.searchParams.get('name')).toBe(name);
      expect(url.searchParams.get('inline')).toBe('1');
    }
  });

  it('groups multiple patches under a report and retains standalone files without mixing versions', () => {
    const detail = makeDetail(toOwner(PROJECTS[0]!));
    const patch = detail.artifacts.patches[0]!;
    detail.artifacts.patches.push({ ...patch, name: 'extra.zip' }, { ...patch, name: 'pending.zip' },
      { ...patch, name: 'other-version.zip', versionId: 'ver2' });
    detail.artifacts.reports.push({ ...detail.artifacts.reports[0]!, name: 'attachment.pdf' });
    detail.patchLinks.push({ ...detail.patchLinks[0]!, id: 2, patchFile: 'extra.zip' });
    detail.scans[0]!.scanTool = '内部审计';
    detail.scans[0]!.scanDate = '2026-12-10';
    const unlink = vi.fn();
    render(<DeliveryList detail={detail} version={detail.productVersions[0]!} busy={false}
      refresh={vi.fn()} onOpen={vi.fn()} onDownload={vi.fn()} onDelete={vi.fn()} onUnlink={unlink} />);

    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(4);
    const report = within(rows[1]!);
    for (const text of ['v2.1', '2026-12-10', '内部审计', 'scan-report.html', 'fix-demo.patch', 'extra.zip']) {
      expect(report.getByText(text)).toBeTruthy();
    }
    expect(within(rows[2]!).getByText('attachment.pdf')).toBeTruthy();
    expect(within(rows[3]!).getByText('pending.zip')).toBeTruthy();
    expect(screen.queryByText('other-version.zip')).toBeNull();
    fireEvent.click(report.getByRole('button', { name: '解除 scan-report.html 与 extra.zip 的关联' }));
    expect(unlink).toHaveBeenCalledWith(detail.patchLinks[1]);
  });
});
