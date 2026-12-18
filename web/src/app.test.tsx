import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import { ProjectDetailPage } from './pages/project-detail-page';
import { DeliveryList } from './components/projects/delivery-list';
import { ProjectOverview } from './components/projects/project-overview';
import type {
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

function installFetch(options: { me?: typeof ADMIN | typeof NORMAL } = {}) {
  const me = options.me ?? ADMIN;
  const dedupProjects = makeOwnerProjects();
  const versions: ProjectDetailDto['productVersions'] = [];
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
      if (query.get('versionId') === 'ver2') {
        detail.selectedVersionId = 'ver2';
        detail.artifacts = { reports: [], patches: [] };
        detail.scans = [];
        detail.patchLinks = [];
      }
      return json(detail);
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
    expect(screen.queryByText('一键填入')).toBeNull();
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'test-only' } });
    expect((screen.getByLabelText('用户名') as HTMLInputElement).value).toBe('admin');

    const loginButtons = screen.getAllByRole('button', { name: '登录' });
    fireEvent.click(loginButtons[loginButtons.length - 1]!);

    expect(await screen.findByRole('heading', { name: '项目监控看板' })).toBeTruthy();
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

  it('supports KPI drilldown, remind action without global AI controls', async () => {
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
      '项目', '负责团队 / 负责人', '计划完成', '操作',
    ]);
    expect(screen.queryByRole('link', { name: '项目监控看板' })).toBeNull();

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

  it('switches the combined file list when creating and selecting a version', async () => {
    localStorage.setItem('vulnsight_token', 'tok');
    window.location.hash = '#/projects/p1';
    installFetch({ me: NORMAL });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '版本列表' }));
    expect(screen.getByText('scan-report.html')).toBeTruthy();
    await waitFor(() => expect((screen.getByLabelText('当前版本') as HTMLSelectElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: '新建版本' }));
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: '2.2.0' } });
    fireEvent.click(screen.getByRole('button', { name: '创建版本' }));
    const current = screen.getByLabelText('当前版本') as HTMLSelectElement;
    await waitFor(() => expect(current.value).toBe('ver2'));
    expect(screen.queryByText('scan-report.html')).toBeNull();
    expect(screen.queryByText('fix-demo.patch')).toBeNull();
    expect(screen.getByText('当前版本暂无报告或补丁')).toBeTruthy();
    expect(screen.getByText(/DSH 通过 MCP 和 Skill/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '项目概览' }));
    const versions = within(screen.getByRole('list', { name: '项目版本' }));
    expect(versions.getAllByRole('listitem')).toHaveLength(2);
    expect(versions.getAllByText('流程状态：漏洞扫描')).toHaveLength(2);
    fireEvent.click(versions.getByRole('button', { name: '切换版本' }));
    await waitFor(() => expect(current.value).toBe('ver1'));
    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    expect(screen.getByText('scan-report.html')).toBeTruthy();
    expect(screen.getByText('fix-demo.patch')).toBeTruthy();
  });

  it('keeps version management visible for an empty project', () => {
    const project = toOwner(DELAYED_PROJECT);
    project.testEnv = { name: '', url: '', sshUsername: '', sshPassword: '', remark: '' };
    const edit = vi.fn();
    render(<ProjectOverview project={project}
      versionManager={{ versions: [], selectedId: '', busy: false, onSelect: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() }}
      onEditEnvironment={edit} />);

    expect(screen.getByRole('heading', { name: '版本管理' })).toBeTruthy();
    expect(screen.getByText('暂无产品版本')).toBeTruthy();
    expect(screen.getByText('延期 5 天')).toBeTruthy();
    expect(screen.queryByText('SSH 用户名')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '配置测试环境' }));
    expect(edit).toHaveBeenCalledOnce();
  });

  it('keeps project navigation mounted while DSH displays a conversation below it', async () => {
    installFetch({ me: ADMIN });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    render(<ProjectDetailPage projectId="p1" nativeChat />);
    const chat = await screen.findByRole('button', { name: 'AI 协作' });
    const version = screen.getByLabelText('当前版本');
    fireEvent.click(chat);
    const host = new URL(window.location.origin);
    host.port = '3080';
    await waitFor(() => expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'vulninsight:open-chat', projectId: 'p1' }), host.origin,
    ));
    const request = post.mock.calls.find(([data]) => data.type === 'vulninsight:open-chat')![0];
    const ready = (requestId: string) => fireEvent(window, new MessageEvent('message', {
      source: window.parent, origin: host.origin, data: { ...request, requestId, type: 'vulninsight:chat-ready' },
    }));
    ready('stale');
    expect(screen.getByText('正在打开项目对话…')).toBeTruthy();
    ready(request.requestId);
    expect(post).toHaveBeenCalledWith({ ...request, type: 'vulninsight:chat-layout', height: expect.any(Number) }, host.origin);
    expect(screen.queryByText('正在打开项目对话…')).toBeNull();
    expect(chat.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByLabelText('当前版本')).toBe(version);
    fireEvent.click(screen.getByRole('button', { name: '版本列表' }));
    expect(post).toHaveBeenCalledWith({ ...request, type: 'vulninsight:cancel-chat' }, host.origin);
    expect(await screen.findByRole('table', { name: '扫描与交付清单' })).toBeTruthy();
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
    const table = within(screen.getByRole('table', { name: '扫描与交付清单' }));
    expect(table.getAllByRole('columnheader').map(h => h.textContent)).toEqual([
      '版本号', '扫描日期', '扫描工具', '漏扫报告', '系统补丁',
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
