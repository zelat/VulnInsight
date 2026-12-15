import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import type {
  ConnectorDto,
  ConnectorJobDto,
  ConnectorProfileDto,
  DashboardSnapshot,
  OwnerProjectDto,
  ProjectDetailDto,
  ProjectDto,
} from './lib/types';

const ADMIN = { id: 1, username: 'admin', isAdmin: true };
const NORMAL = { id: 2, username: 'analyst', isAdmin: false };

const DELAYED_PROJECT: ProjectDto = {
  id: 'p2',
  name: '延期项目',
  product: 'VulnSight 扫描引擎',
  version: 'v2.1',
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

function makeDetail(project: OwnerProjectDto): ProjectDetailDto {
  return {
    project,
    scans: [
      {
        id: 'scan-1',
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
          kind: 'report',
          size: 2048,
          updatedAt: '2026-12-15T01:30:00.000Z',
        },
      ],
      patches: [
        {
          name: 'fix-demo.patch',
          kind: 'patch',
          size: 512,
          updatedAt: '2026-12-15T02:00:00.000Z',
        },
      ],
    },
    patchLinks: [
      {
        id: 1,
        projectId: project.id,
        patchFile: 'fix-demo.patch',
        reportFile: 'scan-report.html',
        createdAt: '2026-12-15T02:05:00.000Z',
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

const NESSUS_CONNECTOR: ConnectorDto = {
  name: 'Nessus',
  slug: 'nessus',
  version: '0.2.0',
  image: 'ghcr.io/oasm-platform/connector-nessus:0.2.0',
  author: 'oasm-platform',
  shortDescription: 'Tenable Nessus 漏洞扫描连接器',
  description: '通过 Nessus 扫描网络目标并回传漏洞发现。',
  capabilities: [
    {
      name: 'vulnerabilities',
      targetTypes: ['domain', 'ip', 'cidr'],
      inputsSchema: {
        type: 'object',
        required: ['target'],
        properties: {
          target: {
            type: 'string',
            title: 'Scan target',
            format: 'uri',
            'ui:placeholder': 'https://example.com',
            description: 'Target URL or hostname to scan.',
          },
        },
      },
    },
  ],
  configSchema: {
    type: 'object',
    required: ['url', 'accessKey', 'secretKey'],
    properties: {
      url: { type: 'string', title: 'Nessus URL', format: 'uri', 'ui:placeholder': 'https://nessus.local:8834' },
      accessKey: { type: 'string', title: 'API access key' },
      secretKey: { type: 'string', title: 'API secret key', 'ui:widget': 'password' },
      disableTlsChecks: { type: 'boolean', title: 'Disable TLS checks' },
    },
  },
  resourceDefaults: { cpu: '500m', memory: '512Mi', timeoutSeconds: 600 },
  logo: '',
};

const TRIVY_CONNECTOR: ConnectorDto = {
  name: 'Trivy',
  slug: 'trivy',
  version: '0.77.0',
  image: 'ghcr.io/oasm-platform/connector-trivy:0.77.0',
  author: 'oasm-platform',
  shortDescription: 'Trivy 代码仓库漏洞与配置扫描',
  description: '扫描 Git 仓库依赖与配置风险。',
  capabilities: [
    {
      name: 'vulnerabilities',
      targetTypes: ['git_org'],
      inputsSchema: {
        type: 'object',
        required: ['repository'],
        properties: {
          repository: {
            type: 'string',
            title: 'Repository',
            format: 'uri',
            'ui:placeholder': 'https://github.com/acme/repo.git',
          },
          token: { type: 'string', title: 'Token', 'ui:widget': 'password' },
        },
      },
    },
  ],
  configSchema: {
    type: 'object',
    properties: {
      scanners: { type: 'array', title: 'Scanners', default: ['vuln', 'misconfig'], items: { type: 'string', enum: ['vuln', 'misconfig', 'secret'] } },
      severity: { type: 'array', title: 'Severity', default: ['high', 'critical'], items: { type: 'string', enum: ['info', 'low', 'medium', 'high', 'critical'] } },
      ignoreUnfixed: { type: 'boolean', title: 'Ignore unfixed', default: false },
      skipDirs: { type: 'array', title: 'Skip directories', default: [], items: { type: 'string' } },
    },
  },
  resourceDefaults: { cpu: '1000m', memory: '2048Mi', timeoutSeconds: 1800 },
  logo: '',
};

function installFetch(options: { me?: typeof ADMIN | typeof NORMAL } = {}) {
  const me = options.me ?? ADMIN;
  const dedupProjects = makeOwnerProjects();
  const connectorProfiles: ConnectorProfileDto[] = [
    {
      id: 11,
      connectorSlug: 'nessus',
      name: '默认 Nessus',
      config: { url: 'https://nessus.demo:8834', accessKey: 'ak', secretKey: '', disableTlsChecks: false },
      configuredSecrets: ['secretKey'],
      isDefault: true,
      createdAt: '2026-12-15T02:00:00.000Z',
      updatedAt: '2026-12-15T02:00:00.000Z',
    },
    {
      id: 12,
      connectorSlug: 'trivy',
      name: '默认 Trivy',
      config: { scanners: ['vuln'], severity: ['high'], ignoreUnfixed: false, skipDirs: [] },
      configuredSecrets: [],
      isDefault: true,
      createdAt: '2026-12-15T02:00:00.000Z',
      updatedAt: '2026-12-15T02:00:00.000Z',
    },
  ];
  const connectorJobs: ConnectorJobDto[] = [];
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
    if (url === '/api/ai/status' || url === '/api/user/ai/status') {
      return json(UNCONFIGURED_AI);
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
    if (url.startsWith('/api/user/projects/detail')) {
      const id = new URL(`http://localhost${url}`).searchParams.get('id') ?? '';
      const found = dedupProjects.find((item) => item.id === id) ?? dedupProjects[0]!;
      return json({
        ...makeDetail(found),
        connectorJobs: connectorJobs.filter((job) => job.projectId === found.id),
      });
    }
    if (url === '/api/user/connectors' && method === 'GET') {
      return json({ connectors: [NESSUS_CONNECTOR, TRIVY_CONNECTOR], warnings: [] });
    }
    if (url.startsWith('/api/user/connectors/profiles') && method === 'GET') {
      const slug = new URL(`http://localhost${url}`).searchParams.get('slug');
      return json({
        profiles: slug
          ? connectorProfiles.filter((item) => item.connectorSlug === slug)
          : connectorProfiles,
      });
    }
    if (url === '/api/user/connectors/profiles/create' && method === 'POST') {
      const slug = String(body.connectorSlug ?? 'nessus');
      const config = { ...((body.config as Record<string, unknown>) ?? {}) };
      const secretKeys = slug === 'nessus' ? ['secretKey'] : [];
      for (const key of secretKeys) {
        if (config[key]) config[key] = '';
      }
      const created: ConnectorProfileDto = {
        id: 100 + connectorProfiles.length,
        connectorSlug: slug,
        name: String(body.name ?? '配置'),
        config,
        configuredSecrets: slug === 'nessus' && body.config ? ['secretKey'] : [],
        isDefault: body.isDefault === true || !connectorProfiles.some((item) => item.connectorSlug === slug),
        createdAt: '2026-12-15T03:00:00.000Z',
        updatedAt: '2026-12-15T03:00:00.000Z',
      };
      if (created.isDefault) {
        for (const item of connectorProfiles) {
          if (item.connectorSlug === slug) item.isDefault = false;
        }
      }
      connectorProfiles.push(created);
      return json({ profile: created }, 201);
    }
    if (url === '/api/user/connectors/profiles/update' && method === 'POST') {
      const id = Number(body.id);
      const existing = connectorProfiles.find((item) => item.id === id);
      if (!existing) return json({ error: '配置档案不存在' }, 404);
      if (typeof body.name === 'string') existing.name = body.name;
      if (typeof body.isDefault === 'boolean') {
        if (body.isDefault) {
          for (const item of connectorProfiles) {
            if (item.connectorSlug === existing.connectorSlug) item.isDefault = false;
          }
        }
        existing.isDefault = body.isDefault;
      }
      existing.updatedAt = '2026-12-15T03:10:00.000Z';
      return json({ profile: existing });
    }
    if (url === '/api/user/connectors/profiles/delete' && method === 'POST') {
      const index = connectorProfiles.findIndex((item) => item.id === Number(body.id));
      if (index >= 0) connectorProfiles.splice(index, 1);
      return json({ ok: true });
    }
    if (url === '/api/user/connectors/jobs' && method === 'POST') {
      const slug = String(body.connectorSlug ?? 'nessus');
      const profile = connectorProfiles.find((item) => item.id === Number(body.profileId));
      const inputs: Record<string, string> = {};
      for (const [key, value] of Object.entries(
        (body.inputs as Record<string, unknown>) ?? {},
      )) {
        inputs[key] = typeof value === 'string' ? value : JSON.stringify(value);
      }
      const job: ConnectorJobDto = {
        id: `job-${connectorJobs.length + 1}`,
        projectId: String(body.projectId ?? ''),
        connectorSlug: slug,
        profileId: profile?.id ?? null,
        profileName: profile?.name ?? '',
        inputs,
        status: 'succeeded',
        findingsCount: 3,
        severity: { critical: 1, high: 1, medium: 1, low: 0, info: 0 },
        error: '',
        reportFile: `${slug}-scan-job-${connectorJobs.length + 1}.json`,
        startedAt: '2026-12-15T03:00:00.000Z',
        finishedAt: '2026-12-15T03:01:00.000Z',
        createdAt: '2026-12-15T03:00:00.000Z',
        updatedAt: '2026-12-15T03:01:00.000Z',
      };
      connectorJobs.unshift(job);
      return json({ job }, 202);
    }
    if (url.startsWith('/api/user/connectors/jobs') && method === 'GET') {
      const projectId = new URL(`http://localhost${url}`).searchParams.get('projectId') ?? '';
      return json({ jobs: connectorJobs.filter((job) => job.projectId === projectId) });
    }
    if (url === '/api/user/connectors/jobs/cancel' && method === 'POST') {
      const job = connectorJobs.find((item) => item.id === String(body.jobId));
      if (!job) return json({ error: '任务不存在' }, 404);
      job.status = 'canceled';
      return json({ job });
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

    expect(await screen.findByText('项目监控看板 · 统一掌握项目状态与延期风险')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '一键填入' }));
    expect((screen.getByLabelText('用户名') as HTMLInputElement).value).toBe('admin');

    const loginButtons = screen.getAllByRole('button', { name: '登录' });
    fireEvent.click(loginButtons[loginButtons.length - 1]!);

    expect(await screen.findByRole('heading', { name: '项目监控看板' })).toBeTruthy();
    expect(screen.getAllByText('延期项目').length).toBeGreaterThan(0);
    expect(screen.getByText('延期 5 天')).toBeTruthy();
  });

  it('supports KPI drilldown, remind action and the AI panel missing-config state', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    const fetchMock = installFetch();
    render(<App />);

    expect(await screen.findByRole('heading', { name: '项目监控看板' })).toBeTruthy();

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

    fireEvent.click(screen.getByRole('button', { name: /催办/ }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).startsWith('/api/admin/projects/remind?id=p2'),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText(/已催办/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'AI 助手' }));
    expect(await screen.findByText('DSH 运行时尚未配置')).toBeTruthy();
    expect(screen.getByText(/缺少：DSH_HOME/)).toBeTruthy();
  });

  it('lets non-admin users manage their own projects and hides the admin entry', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByRole('heading', { name: '项目管理' })).toBeTruthy();
    expect(await screen.findByText('进行中项目')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '项目监控看板' })).toBeNull();

    const search = screen.getByLabelText('搜索项目');
    fireEvent.change(search, { target: { value: '已完成' } });
    expect(screen.queryByText('进行中项目')).toBeNull();
    expect(screen.getByText('已完成项目')).toBeTruthy();

    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '新建项目' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(
      dialog.querySelector('input[placeholder="例如：支付网关安全加固"]')!,
      { target: { value: '新项目A' } },
    );
    fireEvent.click(screen.getByRole('button', { name: '创建项目' }));
    expect(await screen.findByText('新项目A')).toBeTruthy();
  });

  it('shows a no-access screen when a non-admin opens the admin route directly', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/admin';
    installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByText('当前账号没有管理员权限')).toBeTruthy();
    expect(screen.getByRole('button', { name: '切换账号' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回项目管理' }));
    expect(await screen.findByRole('heading', { name: '项目管理' })).toBeTruthy();
  });

  it('renders project detail sections, stage update, release flow and AI session history', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const fetchMock = installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByRole('heading', { name: '进行中项目' })).toBeTruthy();
    expect(screen.getByText('漏洞处理流程')).toBeTruthy();
    expect(screen.getByText('测试环境')).toBeTruthy();
    expect(screen.getByText('扫描记录')).toBeTruthy();
    expect(screen.getByText('报告与补丁产物')).toBeTruthy();
    expect(screen.getByText('版本与发布')).toBeTruthy();
    expect(screen.getByText('全量扫描任务')).toBeTruthy();
    expect(screen.getAllByText('scan-report.html').length).toBeGreaterThan(0);
    expect(screen.getAllByText('fix-demo.patch').length).toBeGreaterThan(0);
    expect(screen.getByText('流程阶段更新为「漏洞验证」')).toBeTruthy();
    expect(await screen.findByText('帮我分析当前扫描报告')).toBeTruthy();
    expect(await screen.findByText('DSH 运行时尚未配置')).toBeTruthy();

    const patchStageButton = screen
      .getAllByRole('button')
      .find((button) => button.textContent?.includes('补丁制作'));
    expect(patchStageButton).toBeTruthy();
    fireEvent.click(patchStageButton!);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === '/api/user/projects/update' &&
            String(init?.body ?? '').includes('"pipelineStage":"patch_dev"'),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText(/流程阶段已更新为「补丁制作」/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '发布项目' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('关联补丁产物');
    fireEvent.click(screen.getByRole('button', { name: '确认发布' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => String(input) === '/api/user/projects/release'),
      ).toBe(true),
    );
    expect(await screen.findByText(/项目已发布（v3）/)).toBeTruthy();
  });

  it('shows connectors page and creates a Nessus profile with secret', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/connectors';
    const fetchMock = installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByRole('heading', { name: '连接器' })).toBeTruthy();
    expect(await screen.findByText('默认 Nessus')).toBeTruthy();
    expect(screen.getAllByText('Nessus').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Trivy').length).toBeGreaterThan(0);
    expect(screen.getByText('Trivy 代码仓库漏洞与配置扫描')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '新建配置档案' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('新建 Nessus 配置档案');

    fireEvent.change(dialog.querySelector('#connector-profile-name')!, {
      target: { value: 'Nessus 生产' },
    });
    fireEvent.change(dialog.querySelector('#profile-nessus-url')!, {
      target: { value: 'https://nessus.prod:8834' },
    });
    fireEvent.change(dialog.querySelector('#profile-nessus-accessKey')!, {
      target: { value: 'prod-ak' },
    });
    fireEvent.change(dialog.querySelector('#profile-nessus-secretKey')!, {
      target: { value: 'prod-secret' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '创建配置档案' }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === '/api/user/connectors/profiles/create' &&
            String(init?.body ?? '').includes('"connectorSlug":"nessus"') &&
            String(init?.body ?? '').includes('"secretKey":"prod-secret"'),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText('Nessus 生产')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('starts a Nessus connector job from project detail', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const fetchMock = installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByRole('heading', { name: '进行中项目' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Nessus 扫描' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('发起连接器扫描');
    expect(dialog.textContent).toContain('进行中项目');

    fireEvent.change(dialog.querySelector('#inputs-nessus-target')!, {
      target: { value: 'https://target.example' },
    });
    const startButton = within(dialog).getByRole('button', { name: '开始扫描' }) as HTMLButtonElement;
    await waitFor(() => expect(startButton.disabled).toBe(false));
    fireEvent.click(startButton);

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === '/api/user/connectors/jobs' &&
            String(init?.body ?? '').includes('"connectorSlug":"nessus"') &&
            String(init?.body ?? '').includes('"profileId":11') &&
            String(init?.body ?? '').includes('"target":"https://target.example"'),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText(/已发起 Nessus 扫描/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('发现 3 项风险')).toBeTruthy();
  });
});
