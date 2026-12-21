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
  ProjectDetailDto,
  ProjectDto,
  VersionWorkflowRunDto,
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
          },
        ],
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

function installFetch(options: {
  me?: typeof ADMIN | typeof NORMAL;
  workflowFailures?: Array<{ action: 'start' | 'pause' | 'resume'; message: string }>;
  workflowCompleteOnPoll?: number;
  configuredAi?: boolean;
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
      return new Response('<h1>报告内容</h1>', { headers: { 'Content-Type': 'text/html' } });
    }
    if (url.startsWith('/api/user/projects/detail')) {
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
      if (action === 'status') {
        const current = workflows.get(key);
        if (options.workflowCompleteOnPoll && current?.status === 'running') {
          workflowPollCount += 1;
          if (workflowPollCount >= options.workflowCompleteOnPoll) {
            current.status = 'completed';
            current.message = '流程执行完成';
            current.revision += 1;
            current.completedAt = nowIso();
            current.updatedAt = nowIso();
          }
        }
        return json({
          workflow: current ?? {
            projectId, versionId, status: 'idle', message: '尚未启动', error: '', revision: 0, updatedAt: '',
          },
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
    expect(screen.getAllByText('延期项目').length).toBeGreaterThan(0);
    expect(screen.getByText('延期 5 天')).toBeTruthy();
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

  it('keeps delayed projects visible after status drilldown and allows clearing a team without delays', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    installFetch();
    render(<App />);
    const legend = await screen.findByLabelText('状态图例');
    expect(screen.getByText('今日到期 1 个')).toBeTruthy();
    expect(screen.getByText('延期峰值 3')).toBeTruthy();
    fireEvent.click(within(legend).getByRole('button', { name: /已完成/ }));
    expect((await screen.findByRole('dialog')).textContent).toContain('已完成项目');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByText('延期 5 天')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /平台工程组：在管/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect((screen.getByLabelText('按产品负责人筛选') as HTMLSelectElement).value).toBe('平台工程组');
    expect(screen.getByText('没有匹配筛选条件的延期项目')).toBeTruthy();
    fireEvent.click(screen.getByText('清除筛选'));
    expect(screen.getByText('延期 5 天')).toBeTruthy();
  });

  it('supports KPI drilldown, remind action without global AI controls', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    const fetchMock = installFetch();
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

    fireEvent.click(screen.getByRole('button', { name: /催办/ }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).startsWith('/api/admin/projects/remind?id=p2'),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText(/已催办/)).toBeTruthy();

    expect(screen.queryByTitle('AI 助手')).toBeNull();
    expect(screen.queryByRole('button', { name: /AI 助手/ })).toBeNull();
  });

  it('lets non-admin users manage their own projects and hides the admin entry', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    installFetch({ me: NORMAL });
    render(<App />);

    expect(await screen.findByRole('heading', { name: '项目管理' })).toBeTruthy();
    expect(await screen.findByText('进行中项目')).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map(column => column.textContent?.trim())).toEqual([
      '项目', '产品负责人 / 运维负责人', '计划完成', '操作',
    ]);
    expect(screen.queryByRole('link', { name: 'Dashboard' })).toBeNull();

    expect(screen.queryByTitle('Harness 配置')).toBeNull();
    const search = screen.getByLabelText('搜索项目');
    fireEvent.change(search, { target: { value: '已完成' } });
    expect(screen.queryByText('进行中项目')).toBeNull();
    expect(screen.getByText('已完成项目')).toBeTruthy();

    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '新建项目' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('版本')).toBeNull();
    expect(within(dialog).queryByLabelText('待处理任务量')).toBeNull();
    expect(within(dialog).getByText('产品负责人')).toBeTruthy();
    expect(within(dialog).getByText('运维负责人')).toBeTruthy();
    expect(within(dialog).queryByText('阻塞/延期原因')).toBeNull();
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

    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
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

  it('selects versions from the merged list and loads the matching workflow', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    installFetch({ me: NORMAL });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '版本列表' }));
    const table = () => within(screen.getByRole('table', { name: '版本管理列表' }));
    const waitIdle = () => waitFor(() =>
      expect(screen.getByRole('button', { name: '新建版本' }).hasAttribute('disabled')).toBe(false));
    expect(table().getByText('scan-report.html')).toBeTruthy();
    expect(screen.queryByLabelText('当前版本')).toBeNull();
    expect(screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' })).toBeTruthy();
    const flowHeading = screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' });
    const listHeading = screen.getByRole('heading', { name: '版本管理' });
    expect(flowHeading.compareDocumentPosition(listHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitIdle();
    fireEvent.click(screen.getByRole('button', { name: '新建版本' }));
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: '2.2.0' } });
    fireEvent.click(screen.getByRole('button', { name: '创建版本' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '漏洞处理流程 · 2.2.0' })).toBeTruthy());
    await waitIdle();
    expect(table().getAllByRole('row')).toHaveLength(3);
    expect(table().getByText('scan-report.html')).toBeTruthy();
    expect(table().getByText('fix-demo.patch')).toBeTruthy();
    expect(table().getByText('2.2.0')).toBeTruthy();

    fireEvent.click(table().getByRole('button', { name: 'v2.1' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' })).toBeTruthy());
    await waitIdle();
    expect(table().getByText('scan-report.html')).toBeTruthy();
    expect(table().getByText('fix-demo.patch')).toBeTruthy();

    fireEvent.click(table().getByRole('button', { name: '2.2.0' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '漏洞处理流程 · 2.2.0' })).toBeTruthy());
    await waitIdle();

    fireEvent.click(screen.getByRole('button', { name: '项目概览' }));
    expect(screen.getByText(/当前版本暂无扫描报告/)).toBeTruthy();
    expect(screen.queryByText('风险等级分布')).toBeNull();
    const versions = within(screen.getByRole('list', { name: '项目版本' }));
    expect(versions.getAllByRole('listitem')).toHaveLength(2);
    expect(versions.getAllByText('流程状态：漏洞扫描')).toHaveLength(2);
    fireEvent.click(versions.getByRole('button', { name: 'v2.1' }));
    await waitFor(() => expect(versions.getByRole('button', { name: 'v2.1' }).closest('li')?.getAttribute('aria-current')).toBe('true'));
    expect(screen.getByText('漏洞共 10 项 · 不含信息项')).toBeTruthy();
    expect(screen.getByText(/暂无可对比的历史报告/)).toBeTruthy();
  });

  it('compares only matching scans and resets the trend when viewing the first report', () => {
    const detail = makeDetail(toOwner(DELAYED_PROJECT));
    const first = detail.scans[0]!;
    const latest = { ...first, id: 'last', finishedAt: '2026-12-18T01:30:00Z',
      severity: { critical: 0, high: 0, medium: 1, low: 4, info: 7 } };
    detail.scans = [latest, first,
      { ...first, id: 'other-target', target: 'other', finishedAt: '2026-12-16T01:30:00Z' },
      { ...first, id: 'other-policy', scanPolicy: 'other', finishedAt: '2026-12-16T01:30:00Z' },
      { ...first, id: 'other-version', versionId: 'ver2', finishedAt: '2026-12-19T01:30:00Z' }];
    render(<ProjectOverview detail={detail}
      versionManager={{ versions: detail.productVersions, selectedId: 'ver1', busy: false,
        onSelect: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() }} onEditEnvironment={vi.fn()} />);
    expect(screen.getByText('较首次减少 5 项')).toBeTruthy();
    expect(screen.getByText('漏洞共 5 项 · 不含信息项')).toBeTruthy();
    expect(screen.getByText('扫描报告 4 份')).toBeTruthy();
    expect(within(screen.getByLabelText('历次扫描漏洞数量')).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('查看扫描报告'), { target: { value: first.id } });
    expect(screen.queryByLabelText('历次扫描漏洞数量')).toBeNull();
    expect(screen.getByText('漏洞共 10 项 · 不含信息项')).toBeTruthy();
  });

  it('keeps version management visible for an empty project', () => {
    const project = toOwner(DELAYED_PROJECT);
    project.testEnv = { name: '', url: '', sshUsername: '', sshPassword: '', remark: '' };
    const edit = vi.fn();
    render(<ProjectOverview detail={{ ...makeDetail(project), selectedVersionId: null, productVersions: [], scans: [] }}
      versionManager={{ versions: [], selectedId: '', busy: false, onSelect: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() }}
      onEditEnvironment={edit} />);

    expect(screen.getByRole('heading', { name: '版本管理' })).toBeTruthy();
    expect(screen.getByText('暂无产品版本')).toBeTruthy();
    expect(screen.getByText('产品负责人')).toBeTruthy();
    expect(screen.getByText('运维负责人')).toBeTruthy();
    for (const label of ['计划完成', '产品版本', '待处理任务', '负责团队', '负责人']) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.queryByRole('heading', { name: '测试环境' })).toBeNull();
    expect(screen.queryByText('SSH 用户名')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '配置测试环境' }));
    expect(edit).toHaveBeenCalledOnce();
  });

  it('polls running workflow status every 10 minutes and stops once terminal', async () => {
    expect(WORKFLOW_STATUS_POLL_INTERVAL_MS).toBe(600000);
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    const intervalSpy = vi.spyOn(window, 'setInterval');
    const clearSpy = vi.spyOn(window, 'clearInterval');
    const mock = installFetch({ workflowCompleteOnPoll: 2 });
    try {
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: '版本列表' }));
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
      fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
      await waitFor(() => expect(screen.getByText('已完成')).toBeTruthy());
      expect(clearSpy).toHaveBeenCalled();
      poll();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(statusCalls()).toHaveLength(2);
    } finally {
      intervalSpy.mockRestore();
      clearSpy.mockRestore();
    }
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
    expect(chat.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '新建版本' })).toBe(newVersion);
    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    expect(post).toHaveBeenCalledWith({ projectId: 'p1', requestId: request.requestId, type: 'vulninsight:cancel-chat' }, host.origin);
    expect(await screen.findByRole('table', { name: '版本管理列表' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '项目概览' }));
    expect(await screen.findByRole('heading', { name: '版本管理' })).toBeTruthy();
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
      '项目概览', '版本列表', 'AI 协作',
    ]);
    expect(screen.getByRole('heading', { name: '版本管理' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '编辑版本 v2.1' }));
    expect((screen.getByLabelText('版本号') as HTMLInputElement).value).toBe('v2.1');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '删除版本 v2.1' }));
    expect(screen.getByRole('dialog').textContent).toContain('确认删除版本');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '编辑环境' }));
    expect(document.activeElement).toBe(within(screen.getByRole('dialog')).getByLabelText('环境名称'));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '显示密码' }));
    expect(screen.getByRole('button', { name: '隐藏密码' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    expect(screen.queryByLabelText('当前版本')).toBeNull();
    const flowHeading = screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' });
    const listHeading = screen.getByRole('heading', { name: '版本管理' });
    expect(flowHeading.compareDocumentPosition(listHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const table = within(screen.getByRole('table', { name: '版本管理列表' }));
    expect(table.getAllByRole('columnheader').map(h => h.textContent)).toEqual([
      '版本号', '流程状态', '扫描日期', '扫描结果', '漏扫报告', '补丁下载链接', '复扫时间', '复扫结果', '复扫报告',
    ]);
    expect(table.getAllByRole('row')).toHaveLength(2);
    expect(table.getByText('2026-12-15')).toBeTruthy();
    fireEvent.click(table.getByText('scan-report.html'));
    const preview = await screen.findByTitle('漏洞分析报告预览');
    expect(preview.getAttribute('srcdoc')).toContain('报告内容');
    expect(preview.getAttribute('sandbox')).toBe('allow-scripts');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }));
    expect(table.getByText('fix-demo.patch')).toBeTruthy();
    expect(screen.queryByText('连接器扫描')).toBeNull();
    expect(screen.queryByRole('button', { name: /上传报告|上传补丁/ })).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(fetchMock.mock.calls.some(([path]) => String(path).startsWith('/api/user/connectors'))).toBe(false);
    expect(screen.queryByRole('heading', { name: '项目会话' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'AI 协作' }));
    expect(screen.getByRole('heading', { name: '项目会话' })).toBeTruthy();
    expect(await screen.findByText('帮我分析当前扫描报告')).toBeTruthy();
    expect(await screen.findByText('DSH 运行时尚未配置')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '项目概览' }));
    expect(screen.getByRole('button', { name: '显示密码' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    expect(screen.getByRole('heading', { name: '漏洞处理流程 · v2.1' })).toBeTruthy();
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
    const onOpen = vi.fn();
    const onDownload = vi.fn();
    render(<VersionManagementList detail={detail} busy={false} onSelect={vi.fn()} onEdit={vi.fn()}
      onDelete={vi.fn()} onOpen={onOpen} onDownload={onDownload} />);

    const table = within(screen.getByRole('table', { name: '版本管理列表' }));
    expect(table.getByText('2026-12-15')).toBeTruthy();
    expect(table.getByText('2026-12-16')).toBeTruthy();
    expect(table.getByText('2026-12-17')).toBeTruthy();
    expect(table.getAllByText('恢复重装后复扫')).toHaveLength(3);
    expect(table.getAllByText('低危 1')).toHaveLength(2);
    fireEvent.click(table.getByText('fix-demo.patch'));
    expect(onDownload).toHaveBeenCalledWith('ver1', expect.objectContaining({ name: 'fix-demo.patch' }));
    fireEvent.click(table.getByText('Nessus-恢复重装后复扫-2026-12-17-229.html'));
    expect(onOpen).toHaveBeenCalledWith('ver1', expect.objectContaining({
      name: 'Nessus-恢复重装后复扫-2026-12-17-229.html',
    }));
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
