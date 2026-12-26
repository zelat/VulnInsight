import { buildChatPrompt, type AiService } from './ai.js';
import { Store } from './db.js';
import {
  syncProjectSshCredentials,
  writePolicySyncAudit,
} from './nessus-policy.js';
import { buildProjectContext } from './project-context.js';
import type {
  PolicyCredentialSyncRecord,
  ProjectRow,
  ProductVersionDto,
  VersionWorkflowRunDto,
} from './types.js';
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
  '请读取并调用 vuln-patch-mg skill（workspace.patchSkillDir/SKILL.md），严格针对当前项目版本执行漏洞处理流程。',
  '所有操作限定在项目工作区与当前版本目录内，保护账号凭据；遇到需要人工确认、权限不足或无法继续的情况时明确说明原因。',
].join('\n');

export type PolicyCredentialSync = (project: ProjectRow) => Promise<PolicyCredentialSyncRecord>;

interface WorkflowDeps {
  store: Store;
  workspaceRoot: string;
  ai: AiService;
  nativeChat?: boolean;
  now?: () => Date;
  syncPolicyCredentials?: PolicyCredentialSync;
}

export class WorkflowService {
  private readonly store: Store;
  private readonly workspaceRoot: string;
  private readonly ai: AiService;
  private readonly now: () => Date;
  private readonly syncPolicyCredentials: PolicyCredentialSync;

  constructor(private readonly deps: WorkflowDeps) {
    this.store = deps.store;
    this.workspaceRoot = deps.workspaceRoot;
    this.ai = deps.ai;
    this.now = deps.now ?? (() => new Date());
    this.syncPolicyCredentials = deps.syncPolicyCredentials ?? (project => syncProjectSshCredentials(project));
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
      `请使用 vuln-patch-mg skill，针对当前版本「${version.number}」执行完整的漏洞处理流程：` +
      '漏洞扫描、漏洞分析报告、补丁制作、补丁覆盖与阻塞报告、补丁安装、漏洞复扫与交付验证；' +
      '补丁制作完成后必须使用 skill 标准模板 assets/补丁覆盖与阻塞报告模板.md 通过 coverage-report.mjs render 渲染报告并等待用户在确认弹窗中选择接收或退回，' +
      '严格按照 SKILL.md 与 workflow.mjs 返回的 next 推进，并持续同步当前操作、漏洞信息、处理进度和产出文件。';
    return `/goal [VulnInsight ${project.id}/${version.id}] ` + buildChatPrompt(
      rawContext,
      instruction,
      WORKFLOW_SYSTEM_PROMPT,
      '项目资料',
      '漏洞处理流程任务',
    );
  }

  reviewPrompt(
    project: ProjectRow,
    version: ProductVersionDto,
    action: 'accept' | 'rework',
    feedback = '',
    patchName = '',
    at = this.now(),
  ): string {
    const rawContext = buildProjectContext(this.store, this.workspaceRoot, project, version.id, at);
    ensureProjectWorkspace(this.workspaceRoot, project.id);
    const instruction = action === 'accept'
      ? `用户已确认接收当前补丁「${patchName || '当前补丁'}」及补丁覆盖与阻塞报告，流程已推进至 next=install。` +
        '请使用 vuln-patch-mg skill 从漏洞修复阶段继续执行后续流程（安装补丁、漏洞复扫与发布准备），' +
        '漏洞修复完成后只需执行一次复扫，不要恢复重装、重复扫描、重新制包或跳过前置校验。'
      : `用户指出当前补丁存在以下不足并补充了缺失内容：\n${feedback.trim()}\n` +
        '流程已回退至补丁制作阶段（next=package）。请使用 vuln-patch-mg skill 重新读取 .vuln-patch-mg.json 中的 ' +
        'patchReview.feedback，重新制作补丁、补充数据并重新渲染补丁覆盖与阻塞报告，执行 package 后等待用户确认，不得提前安装。';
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

    let policySync: PolicyCredentialSyncRecord;
    try {
      policySync = await this.syncPolicyCredentials(project);
    } catch (error) {
      const policyId = Number(process.env.NESSUS_POLICY_ID) || 4;
      const failedRecord: PolicyCredentialSyncRecord = {
        status: 'failed',
        policyId,
        verified: false,
        syncedAt: iso,
        message: error instanceof Error ? error.message : String(error),
      };
      try {
        writePolicySyncAudit(this.workspaceRoot, project.id, version.id, failedRecord);
      } catch {
        // The primary sync failure is already surfaced in the response below.
      }
      throw new WorkflowError(
        `同步测试环境 SSH 凭据到 Nessus 策略 ${policyId} 失败：${failedRecord.message}`,
        502,
        { policySync: failedRecord },
      );
    }

    try {
      writePolicySyncAudit(this.workspaceRoot, project.id, version.id, policySync);
    } catch (error) {
      throw new WorkflowError(
        `写入 Nessus 策略凭据同步审计记录失败：${error instanceof Error ? error.message : String(error)}`,
        500,
        { policySync },
      );
    }

    const prompt = this.prompt(project, version, startedAt);
    const claim = this.store.startWorkflow({
      projectId: project.id,
      versionId: version.id,
      userId,
      at: iso,
      message: `${policySync.message}；等待在 AI 协作原生对话框中执行漏洞处理流程…`,
      policySync,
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

  syncProgress(
    projectId: string,
    versionId: string,
    flowMessage: string | undefined,
    released: boolean,
  ): VersionWorkflowRunDto {
    const current = this.store.getWorkflow(projectId, versionId);
    if (current.status !== 'running') return current;
    const at = this.iso();
    if (released) {
      return this.store.finishWorkflow(
        projectId,
        versionId,
        'completed',
        '漏洞处理流程已完成并发布',
        '',
        at,
      ) ?? current;
    }
    const message = flowMessage?.trim();
    if (!message || message === current.message) return current;
    return this.store.setWorkflowMessage(projectId, versionId, message, at) ?? current;
  }

  complete(
    projectId: string,
    versionId: string,
    message = '漏洞处理流程已完成并发布',
    at = this.iso(),
  ): VersionWorkflowRunDto | undefined {
    return this.store.finishWorkflow(projectId, versionId, 'completed', message, '', at);
  }

  markInterrupted(): number {
    return this.store.markInterruptedWorkflows(
      this.iso(),
      '服务重启，流程已暂停，可点击继续恢复',
    );
  }
}
