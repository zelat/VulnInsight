import { buildChatPrompt, type AiService } from './ai.js';
import { Store } from './db.js';
import { buildProjectContext } from './project-context.js';
import type { ProjectRow, ProductVersionDto, VersionWorkflowRunDto } from './types.js';
import { ensureProjectWorkspace, syncScanRecords } from './workspace.js';

export class WorkflowError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'WorkflowError';
  }
}

export interface WorkflowStartResult {
  workflow: VersionWorkflowRunDto;
  prompt: string;
}

const WORKFLOW_SYSTEM_PROMPT = [
  '你是 VulnInsight 的漏洞处理流程执行助手，请使用简体中文持续汇报进度。',
  '仅依据当前版本已有报告和补丁记录开展修复管理，不发起扫描、远程操作或安装。',
  '所有操作限定在项目工作区与当前版本目录内，保护账号凭据；遇到需要人工确认、权限不足或无法继续的情况时明确说明原因。',
].join('\n');

interface WorkflowDeps {
  store: Store;
  workspaceRoot: string;
  ai: AiService;
  nativeChat?: boolean;
  now?: () => Date;
}

export class WorkflowService {
  private readonly store: Store;
  private readonly workspaceRoot: string;
  private readonly ai: AiService;
  private readonly now: () => Date;

  constructor(private readonly deps: WorkflowDeps) {
    this.store = deps.store;
    this.workspaceRoot = deps.workspaceRoot;
    this.ai = deps.ai;
    this.now = deps.now ?? (() => new Date());
  }

  private iso(): string {
    return this.now().toISOString();
  }

  private requireConfigured(): void {
    // Native sessions use the host model and do not launch a second CLI.
    if (this.deps.nativeChat) return;
    const status = this.ai.status();
    if (status.configured) return;
    throw new WorkflowError(
      `DSH 运行时尚未完成配置，无法启动漏洞处理流程：缺少 ${status.missing.join('、') || '运行时配置'}`,
      503,
      { missing: status.missing, hint: status.hint },
    );
  }

  state(projectId: string, versionId: string): VersionWorkflowRunDto {
    return this.store.getWorkflow(projectId, versionId);
  }

  prompt(project: ProjectRow, version: ProductVersionDto, startedAt = this.now()): string {
    const rawContext = buildProjectContext(this.store, this.workspaceRoot, project, version.id, startedAt);
    ensureProjectWorkspace(this.workspaceRoot, project.id);
    const instruction =
      `针对当前版本「${version.number}」执行补丁管理流程：` +
      '整理已有报告、核对补丁关联、记录修复进度和已有验证结果，列出待确认事项和交付清单。';
    return `/goal [VulnInsight ${project.id}/${version.id}] ` + buildChatPrompt(
      rawContext,
      instruction,
      WORKFLOW_SYSTEM_PROMPT,
      '项目资料',
      '漏洞处理流程任务',
    );
  }

  async start(project: ProjectRow, version: ProductVersionDto, userId: number): Promise<WorkflowStartResult> {
    const current = this.store.getWorkflow(project.id, version.id);
    if (current.status === 'running') {
      throw new WorkflowError('当前版本已有运行中的漏洞处理流程，请先暂停或等待完成', 409);
    }
    if (current.status === 'paused') {
      throw new WorkflowError('当前版本的漏洞处理流程已暂停，请点击继续恢复', 409);
    }
    this.requireConfigured();

    const startedAt = this.now();
    const iso = startedAt.toISOString();
    syncScanRecords(this.store, this.workspaceRoot, project, startedAt, version.id);
    const prompt = this.prompt(project, version, startedAt);
    const claim = this.store.startWorkflow({
      projectId: project.id,
      versionId: version.id,
      userId,
      at: iso,
      message: '等待在 AI 协作原生对话框中执行漏洞处理流程…',
    });
    if (!claim.started) {
      throw new WorkflowError(
        claim.workflow.status === 'paused'
          ? '当前版本的漏洞处理流程已暂停，请点击继续恢复'
          : '当前版本已有运行中的漏洞处理流程，请先暂停或等待完成',
        409,
      );
    }
    return { workflow: claim.workflow, prompt };
  }

  async pause(projectId: string, versionId: string): Promise<VersionWorkflowRunDto> {
    const current = this.store.getWorkflow(projectId, versionId);
    if (current.status === 'idle') throw new WorkflowError('流程尚未启动，无法暂停', 409);
    if (current.status === 'paused') throw new WorkflowError('流程已暂停，无需重复暂停', 409);
    if (current.status === 'completed') throw new WorkflowError('流程已执行完成，无法暂停', 409);
    if (current.status === 'failed') throw new WorkflowError('流程已执行失败，请重新启动', 409);
    const pausedAt = this.iso();
    const updated = this.store.pauseWorkflow(projectId, versionId, pausedAt, '流程已暂停，上下文已保留');
    if (!updated) throw new WorkflowError('流程状态已变更，无法暂停', 409);
    return updated;
  }

  async resume(projectId: string, versionId: string): Promise<VersionWorkflowRunDto> {
    const current = this.store.getWorkflow(projectId, versionId);
    if (current.status === 'idle') throw new WorkflowError('流程尚未启动，无法继续', 409);
    if (current.status === 'running') throw new WorkflowError('流程正在运行中，无需继续', 409);
    if (current.status === 'completed') throw new WorkflowError('流程已完成，如需重新执行请点击启动', 409);
    if (current.status === 'failed') throw new WorkflowError('流程已执行失败，请点击启动重新运行', 409);
    this.requireConfigured();
    const resumedAt = this.iso();
    const updated = this.store.resumeWorkflow(projectId, versionId, resumedAt, '正在恢复漏洞处理流程…');
    if (!updated) throw new WorkflowError('流程状态已变更，无法继续', 409);
    return updated;
  }

  markInterrupted(): number {
    return this.store.markInterruptedWorkflows(
      this.iso(),
      '服务重启，流程已暂停，可点击继续恢复',
    );
  }
}
