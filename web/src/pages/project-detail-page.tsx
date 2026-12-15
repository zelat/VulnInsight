import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Circle,
  Download,
  Eye,
  ExternalLink,
  FileCode2,
  FileText,
  GitBranch,
  History,
  KeyRound,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ApiError,
  addPatchLink,
  deleteArtifact,
  deleteScan,
  fetchArtifactBlob,
  fetchProjectDetail,
  fetchProjectSessions,
  releaseProject,
  removePatchLink,
  updateProject,
  uploadArtifact,
} from '../lib/api';
import {
  PIPELINE_STAGES,
  PIPELINE_STAGE_LABELS,
  SEVERITY_META,
  actionLabel,
  fileToBase64,
  formatBytes,
  projectStatusLabel,
  stageIndex,
  triggerBlobDownload,
} from '../lib/projects';
import type {
  ArtifactFileDto,
  ProjectDetailDto,
  ProjectVersionDto,
  ScanRecordDto,
} from '../lib/types';
import { cn, formatDateTime, formatNumber } from '../lib/utils';
import { navigate } from '../hooks/useHashRoute';
import { Button } from '../components/ui/button';
import { EmptyState, SectionCard } from '../components/ui/card';
import { StatusBadge } from '../components/ui/badge';
import { Dialog } from '../components/ui/dialog';
import { Select, Textarea } from '../components/ui/input';
import { ProjectFormDialog } from '../components/projects/project-form-dialog';
import { ProjectAiPanel } from '../components/projects/project-ai-panel';
import { ProjectConnectorPanel } from '../components/projects/project-connector-panel';

interface ProjectDetailPageProps {
  projectId: string;
}

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

export function ProjectDetailPage({ projectId }: ProjectDetailPageProps) {
  const [detail, setDetail] = useState<ProjectDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [stageBusy, setStageBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseBusy, setReleaseBusy] = useState(false);
  const [uploading, setUploading] = useState<'report' | 'patch' | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [linkPatch, setLinkPatch] = useState('');
  const [linkReport, setLinkReport] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const reportInputRef = useRef<HTMLInputElement | null>(null);
  const patchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setNotice(null);
  }, [projectId]);

  const load = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const data = await fetchProjectDetail(projectId);
        setDetail(data);
        setError(null);
      } catch (err) {
        const message = err instanceof ApiError ? err.message : '加载项目详情失败';
        if (!silent) setError(message);
        else setNotice({ kind: 'error', text: message });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const reloadSessions = useCallback(async () => {
    try {
      const sessions = await fetchProjectSessions(projectId);
      setDetail((current) => (current ? { ...current, sessions } : current));
    } catch {
      // sessions refresh is best-effort; chat itself already showed the result
    }
  }, [projectId]);

  const project = detail?.project;

  const handleStageChange = async (stage: (typeof PIPELINE_STAGES)[number]) => {
    if (!project || stageBusy) return;
    if (project.pipelineStage === stage.value) return;
    setStageBusy(stage.value);
    setNotice(null);
    try {
      await updateProject(project.id, {
        pipelineStage: stage.value,
        note: `流程阶段更新为「${stage.label}」`,
      });
      await load(true);
      setNotice({ kind: 'success', text: `流程阶段已更新为「${stage.label}」` });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : '更新流程阶段失败',
      });
    } finally {
      setStageBusy(null);
    }
  };

  const handleUpload = async (
    kind: 'report' | 'patch',
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(kind);
    setNotice(null);
    try {
      const base64 = await fileToBase64(file);
      const result = await uploadArtifact(projectId, kind, file.name, base64);
      await load(true);
      if (kind === 'report' && result.scans) {
        setNotice({
          kind: 'success',
          text: `已上传报告「${result.artifact.name}」，自动识别 ${result.scans.length} 条扫描记录`,
        });
      } else {
        setNotice({
          kind: 'success',
          text: `已上传${kind === 'report' ? '报告' : '补丁'}「${result.artifact.name}」`,
        });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : `上传${kind === 'report' ? '报告' : '补丁'}失败`,
      });
    } finally {
      setUploading(null);
    }
  };

  const openArtifact = async (kind: 'report' | 'patch', name: string) => {
    setNotice(null);
    try {
      const { blob, contentType } = await fetchArtifactBlob(projectId, kind, name, true);
      const typed = new Blob([blob], { type: contentType || blob.type });
      const url = URL.createObjectURL(typed);
      window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : '打开产物文件失败',
      });
    }
  };

  const downloadArtifact = async (kind: 'report' | 'patch', name: string) => {
    setNotice(null);
    try {
      const { blob } = await fetchArtifactBlob(projectId, kind, name, false);
      triggerBlobDownload(blob, name);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : '下载产物文件失败',
      });
    }
  };

  const runConfirm = async () => {
    if (!confirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirm.onConfirm();
      setConfirm(null);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : '操作失败，请稍后重试',
      });
    } finally {
      setConfirmBusy(false);
    }
  };

  const requestDeleteScan = (scan: ScanRecordDto) => {
    setConfirm({
      title: '删除扫描记录',
      description: `删除后将同时移除工作区中的报告文件「${scan.fileName}」及其关联记录，且无法恢复。`,
      confirmLabel: '确认删除',
      onConfirm: async () => {
        await deleteScan(projectId, scan.id);
        await load(true);
        setNotice({ kind: 'success', text: `已删除扫描记录「${scan.fileName}」` });
      },
    });
  };

  const requestDeleteArtifact = (kind: 'report' | 'patch', file: ArtifactFileDto) => {
    setConfirm({
      title: `删除${kind === 'report' ? '报告' : '补丁'}文件`,
      description: `将删除工作区文件「${file.name}」及其扫描记录、补丁关联，且无法恢复。`,
      confirmLabel: '确认删除',
      onConfirm: async () => {
        await deleteArtifact(projectId, kind, file.name);
        await load(true);
        setNotice({ kind: 'success', text: `已删除文件「${file.name}」` });
      },
    });
  };

  const requestRemoveLink = (linkId: number, patchFile: string, reportFile: string) => {
    setConfirm({
      title: '移除补丁关联',
      description: `解除补丁「${patchFile}」与报告「${reportFile}」的关联关系，不会删除文件。`,
      confirmLabel: '确认移除',
      onConfirm: async () => {
        await removePatchLink(projectId, linkId);
        await load(true);
        setNotice({ kind: 'success', text: '已移除补丁关联' });
      },
    });
  };

  const handleAddLink = async () => {
    if (!linkPatch || !linkReport || linkBusy) return;
    setLinkBusy(true);
    setNotice(null);
    try {
      await addPatchLink(projectId, linkPatch, linkReport);
      setLinkPatch('');
      setLinkReport('');
      await load(true);
      setNotice({ kind: 'success', text: '已添加补丁与报告的关联' });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : '添加补丁关联失败',
      });
    } finally {
      setLinkBusy(false);
    }
  };

  const handleRelease = async (payload: { patchFile?: string; reportFile?: string; note?: string }) => {
    if (releaseBusy) return;
    setReleaseBusy(true);
    setNotice(null);
    try {
      const result = await releaseProject(projectId, payload);
      setReleaseOpen(false);
      await load(true);
      setNotice({
        kind: 'success',
        text: `项目已发布（${result.version.flowVersion}），状态更新为「补丁已发布」`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : '发布项目失败',
      });
    } finally {
      setReleaseBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span className="text-sm">正在加载项目详情…</span>
      </div>
    );
  }

  if (error || !detail || !project) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-8 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
          <AlertCircle className="h-5 w-5" />
        </div>
        <h1 className="mt-3 text-base font-semibold">无法打开项目</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{error ?? '项目不存在或无权访问'}</p>
        <Button size="sm" className="mt-5" onClick={() => navigate('#/projects')}>
          返回项目列表
        </Button>
      </div>
    );
  }

  const reports = detail.artifacts.reports;
  const patches = detail.artifacts.patches;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigate('#/projects')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回项目列表
        </button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void load(true)}
          disabled={refreshing}
        >
          <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
          {refreshing ? '刷新中…' : '刷新详情'}
        </Button>
      </div>

      <section className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{project.name}</h1>
              <StatusBadge status={project.lifecycleStatus} />
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] text-foreground/80">
                {projectStatusLabel(project.status)}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span>{project.product || '未填写产品'}</span>
              {project.version && <span className="font-mono">· {project.version}</span>}
              <span>· 最近更新 {formatDateTime(project.updatedAt)}</span>
            </div>
            {project.description && (
              <p className="mt-3 max-w-3xl text-sm leading-relaxed text-foreground/90">
                {project.description}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setFormOpen(true)}>
              <Pencil className="h-3.5 w-3.5" />
              编辑项目
            </Button>
            <Button size="sm" onClick={() => setReleaseOpen(true)}>
              <Rocket className="h-3.5 w-3.5" />
              发布项目
            </Button>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border/70 pt-4 sm:grid-cols-4">
          <SummaryItem label="负责团队" value={project.team || '未分配'} />
          <SummaryItem label="负责人" value={project.owner || '—'} />
          <SummaryItem
            label="计划完成"
            value={project.planDueAt || '—'}
            sub={project.lifecycleStatus === 'delayed' ? `延期 ${formatNumber(project.delayDays)} 天` : undefined}
            accent={project.lifecycleStatus === 'delayed'}
            mono
          />
          <SummaryItem
            label="待处理任务"
            value={`${formatNumber(project.pendingTasks)} 项`}
            sub={`最近催办 ${formatDateTime(project.lastRemindedAt)}`}
            mono
          />
        </dl>

        {project.blockerReason && (
          <div className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
            <span className="font-medium">阻塞/延期原因：</span>
            <span className="whitespace-pre-wrap">{project.blockerReason}</span>
          </div>
        )}
      </section>

      {notice && (
        <div
          className={cn(
            'flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs',
            notice.kind === 'success'
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-destructive/25 bg-destructive/10 text-destructive',
          )}
        >
          {notice.kind === 'success' ? (
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span className="min-w-0 flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 font-medium underline underline-offset-2"
          >
            关闭
          </button>
        </div>
      )}

      <SectionCard
        title="漏洞处理流程"
        description={`当前阶段：${PIPELINE_STAGE_LABELS[project.pipelineStage]} · 阶段更新于 ${formatDateTime(project.stageUpdatedAt)}`}
      >
        <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
          {PIPELINE_STAGES.map((stage, index) => {
            const currentIndex = stageIndex(project.pipelineStage);
            const done = index < currentIndex;
            const active = index === currentIndex;
            const busy = stageBusy === stage.value;
            return (
              <li key={stage.value}>
                <button
                  type="button"
                  disabled={Boolean(stageBusy) || active}
                  onClick={() => void handleStageChange(stage)}
                  className={cn(
                    'flex w-full items-start gap-2.5 rounded-xl border px-3 py-3 text-left transition-colors',
                    active
                      ? 'border-primary/40 bg-primary/10'
                      : done
                        ? 'border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-500/50'
                        : 'border-border bg-background/40 hover:border-primary/30 hover:bg-accent',
                    active && 'cursor-default',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold',
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : done
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'border-border bg-muted text-muted-foreground',
                    )}
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : done ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : active ? (
                      <Circle className="h-3 w-3 fill-current" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={cn(
                        'block text-[13px] font-medium',
                        active ? 'text-primary' : done ? 'text-foreground' : 'text-foreground/80',
                      )}
                    >
                      {stage.label}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                      {stage.description}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="mt-2.5 text-[11px] text-muted-foreground">
          点击任意阶段可手动推进流程，系统会记录阶段更新时间与流程版本历史。
        </p>
      </SectionCard>

      <SectionCard
        title="测试环境"
        description="仅项目负责人可见，不会出现在管理员看板聚合数据中。"
        action={
          <Button variant="outline" size="sm" onClick={() => setFormOpen(true)}>
            <Pencil className="h-3.5 w-3.5" />
            编辑环境
          </Button>
        }
      >
        {project.testEnv.name || project.testEnv.url || project.testEnv.sshUsername || project.testEnv.remark ? (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <EnvItem label="环境名称" value={project.testEnv.name || '—'} />
            <div className="min-w-0">
              <dt className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <ExternalLink className="h-3 w-3" />
                环境地址
              </dt>
              <dd className="mt-0.5 truncate text-[13px]">
                {project.testEnv.url ? (
                  <a
                    href={project.testEnv.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-primary underline-offset-2 hover:underline"
                  >
                    {project.testEnv.url}
                  </a>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </dd>
            </div>
            <EnvItem label="SSH 用户名" value={project.testEnv.sshUsername || '—'} mono />
            <div className="min-w-0">
              <dt className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <KeyRound className="h-3 w-3" />
                SSH 密码
              </dt>
              <dd className="mt-0.5 flex items-center gap-2 text-[13px]">
                <span className="truncate font-mono">
                  {project.testEnv.sshPassword
                    ? showPassword
                      ? project.testEnv.sshPassword
                      : '•'.repeat(Math.min(12, project.testEnv.sshPassword.length))
                    : '—'}
                </span>
                {project.testEnv.sshPassword && (
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                  >
                    <Eye className="h-3 w-3" />
                    {showPassword ? '隐藏' : '显示'}
                  </button>
                )}
              </dd>
            </div>
            <div className="min-w-0 sm:col-span-2 lg:col-span-1">
              <dt className="text-[11px] font-medium text-muted-foreground">环境备注</dt>
              <dd className="mt-0.5 whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
                {project.testEnv.remark || '—'}
              </dd>
            </div>
          </dl>
        ) : (
          <EmptyState
            title="尚未配置测试环境"
            description="点击「编辑环境」填写环境名称、访问地址与 SSH 信息，便于项目 AI 助手结合环境协助验证。"
            action={
              <Button size="sm" variant="outline" onClick={() => setFormOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                配置测试环境
              </Button>
            }
          />
        )}
      </SectionCard>

      <SectionCard
        title="扫描记录"
        description="自动识别工作区 reports/ 目录中的扫描报告文件（HTML/PDF/Markdown/CSV/JSON/XML），解析严重程度分布与扫描任务信息。"
        action={
          <>
            <input
              ref={reportInputRef}
              type="file"
              accept=".html,.htm,.pdf,.md,.markdown,.csv,.json,.xml"
              className="hidden"
              onChange={(event) => void handleUpload('report', event)}
            />
            <Button
              variant="outline"
              size="sm"
              loading={uploading === 'report'}
              onClick={() => reportInputRef.current?.click()}
            >
              {!uploading && <Upload className="h-3.5 w-3.5" />}
              上传报告
            </Button>
            <Button variant="ghost" size="iconSm" onClick={() => void load(true)} title="重新识别工作区报告" aria-label="重新识别工作区报告">
              <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            </Button>
          </>
        }
      >
        {detail.scans.length === 0 ? (
          <EmptyState
            title="暂无扫描记录"
            description="将扫描报告放入项目工作区 reports/ 目录，或点击右上角「上传报告」，系统会自动识别并解析。"
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {detail.scans.map((scan) => (
              <ScanCard
                key={scan.id}
                scan={scan}
                onView={() => void openArtifact('report', scan.fileName)}
                onDownload={() => void downloadArtifact('report', scan.fileName)}
                onDelete={() => requestDeleteScan(scan)}
              />
            ))}
          </div>
        )}
      </SectionCard>

      <ProjectConnectorPanel
        projectId={projectId}
        projectName={project.name}
        jobs={detail.connectorJobs ?? []}
        onRefresh={() => load(true)}
      />

      <SectionCard
        title="报告与补丁产物"
        description="集中管理工作区 reports/ 与 patches/ 中的文件，下载、查看或删除产物，并维护补丁与报告的关联关系。"
        action={
          <>
            <input
              ref={patchInputRef}
              type="file"
              className="hidden"
              onChange={(event) => void handleUpload('patch', event)}
            />
            <Button
              variant="outline"
              size="sm"
              loading={uploading === 'patch'}
              onClick={() => patchInputRef.current?.click()}
            >
              {!uploading && <Upload className="h-3.5 w-3.5" />}
              上传补丁
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ArtifactList
            title="报告产物"
            kind="report"
            icon={<FileText className="h-4 w-4" />}
            files={reports}
            loading={uploading === 'report'}
            onUpload={() => reportInputRef.current?.click()}
            onView={(file) => void openArtifact('report', file.name)}
            onDownload={(file) => void downloadArtifact('report', file.name)}
            onDelete={(file) => requestDeleteArtifact('report', file)}
          />
          <ArtifactList
            title="补丁产物"
            kind="patch"
            icon={<FileCode2 className="h-4 w-4" />}
            files={patches}
            loading={uploading === 'patch'}
            onUpload={() => patchInputRef.current?.click()}
            onView={(file) => void openArtifact('patch', file.name)}
            onDownload={(file) => void downloadArtifact('patch', file.name)}
            onDelete={(file) => requestDeleteArtifact('patch', file)}
          />
        </div>

        <div className="mt-5 border-t border-border/70 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="flex items-center gap-1.5 text-[13px] font-semibold">
                <Link2 className="h-3.5 w-3.5 text-muted-foreground" />
                补丁与报告关联
              </h4>
              <p className="mt-0.5 text-xs text-muted-foreground">
                将修复补丁与对应扫描报告建立关联，发布时可一并追溯。
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Select
              value={linkPatch}
              onChange={(event) => setLinkPatch(event.target.value)}
              className="w-full sm:w-56"
              aria-label="选择补丁文件"
              disabled={patches.length === 0}
            >
              <option value="">{patches.length === 0 ? '暂无补丁文件' : '选择补丁文件'}</option>
              {patches.map((file) => (
                <option key={file.name} value={file.name}>
                  {file.name}
                </option>
              ))}
            </Select>
            <span className="hidden text-xs text-muted-foreground sm:inline">关联</span>
            <Select
              value={linkReport}
              onChange={(event) => setLinkReport(event.target.value)}
              className="w-full sm:w-56"
              aria-label="选择报告文件"
              disabled={reports.length === 0}
            >
              <option value="">{reports.length === 0 ? '暂无报告文件' : '选择报告文件'}</option>
              {reports.map((file) => (
                <option key={file.name} value={file.name}>
                  {file.name}
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="outline"
              loading={linkBusy}
              disabled={!linkPatch || !linkReport || linkBusy}
              onClick={() => void handleAddLink()}
            >
              {!linkBusy && <Plus className="h-3.5 w-3.5" />}
              添加关联
            </Button>
          </div>

          <div className="mt-3 space-y-2">
            {detail.patchLinks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border px-3.5 py-4 text-center text-xs text-muted-foreground">
                还没有补丁与报告的关联记录。
              </div>
            ) : (
              detail.patchLinks.map((link) => (
                <div
                  key={link.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/50 px-3 py-2 text-xs"
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="min-w-0 break-all font-mono text-foreground">{link.patchFile}</span>
                  <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="min-w-0 break-all font-mono text-foreground">{link.reportFile}</span>
                  <span className="ml-auto text-[11px] text-muted-foreground">
                    {formatDateTime(link.createdAt)}
                  </span>
                  <Button
                    variant="ghost"
                    size="iconSm"
                    onClick={() => requestRemoveLink(link.id, link.patchFile, link.reportFile)}
                    title="移除关联"
                    aria-label="移除关联"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <SectionCard
          title="版本与发布"
          description="记录项目流程版本历史；发布后项目状态更新为「补丁已发布」并关联补丁/报告产物。"
          action={
            <Button size="sm" onClick={() => setReleaseOpen(true)}>
              <Rocket className="h-3.5 w-3.5" />
              发布
            </Button>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-background/50 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">当前项目状态</div>
              <div className="mt-1 text-[13px] font-medium">{projectStatusLabel(project.status)}</div>
            </div>
            <div className="rounded-lg border border-border bg-background/50 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">当前流程阶段</div>
              <div className="mt-1 text-[13px] font-medium">
                {PIPELINE_STAGE_LABELS[project.pipelineStage]}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-background/50 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">当前版本</div>
              <div className="mt-1 font-mono text-[13px] font-medium">
                {detail.versions[0]?.flowVersion ?? '暂无记录'}
              </div>
            </div>
          </div>

          <div className="mt-4">
            <h4 className="flex items-center gap-1.5 text-[13px] font-semibold">
              <History className="h-3.5 w-3.5 text-muted-foreground" />
              版本历史
            </h4>
            {detail.versions.length === 0 ? (
              <div className="mt-2 rounded-lg border border-dashed border-border px-3.5 py-4 text-center text-xs text-muted-foreground">
                暂无版本记录，编辑项目、推进阶段或发布后会自动生成。
              </div>
            ) : (
              <VersionTimeline versions={detail.versions} />
            )}
          </div>
        </SectionCard>

        <SectionCard title="项目说明" description="项目目标、范围与交付信息。">
          <div className="space-y-3 text-sm">
            <InfoBlock label="产品 / 版本" value={[project.product, project.version].filter(Boolean).join(' · ') || '—'} />
            <InfoBlock label="创建时间" value={formatDateTime(project.createdAt)} mono />
            <InfoBlock label="最近更新" value={formatDateTime(project.updatedAt)} mono />
            <div>
              <div className="text-[11px] font-medium text-muted-foreground">项目描述</div>
              <div className="mt-1 whitespace-pre-wrap rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-[13px] leading-relaxed">
                {project.description || '暂未填写项目说明'}
              </div>
            </div>
          </div>
        </SectionCard>
      </div>

      <ProjectAiPanel
        projectId={projectId}
        projectName={project.name}
        sessions={detail.sessions}
        onReloadSessions={reloadSessions}
      />

      <ProjectFormDialog
        open={formOpen}
        project={project}
        onClose={() => setFormOpen(false)}
        onSaved={async () => {
          setFormOpen(false);
          await load(true);
          setNotice({ kind: 'success', text: '项目信息已保存' });
        }}
      />

      <ReleaseDialog
        open={releaseOpen}
        busy={releaseBusy}
        patches={patches}
        reports={reports}
        onClose={() => {
          if (!releaseBusy) setReleaseOpen(false);
        }}
        onSubmit={(payload) => void handleRelease(payload)}
      />

      <Dialog
        open={Boolean(confirm)}
        onClose={() => {
          if (!confirmBusy) setConfirm(null);
        }}
        title={confirm?.title ?? ''}
        description={confirm?.description}
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirm(null)}
              disabled={confirmBusy}
            >
              取消
            </Button>
            <Button
              size="sm"
              variant="destructive"
              loading={confirmBusy}
              onClick={() => void runConfirm()}
            >
              {confirm?.confirmLabel ?? '确认'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">该操作不可撤销，请确认后继续。</p>
      </Dialog>
    </div>
  );
}

function SummaryItem({
  label,
  value,
  sub,
  mono,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  mono?: boolean;
  accent?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'mt-0.5 truncate text-[13px] font-medium text-foreground',
          mono && 'font-mono tabular-nums',
        )}
      >
        {value}
      </dd>
      {sub && (
        <div
          className={cn(
            'mt-0.5 truncate text-[11px] text-muted-foreground',
            accent && 'font-medium text-amber-600 dark:text-amber-400',
          )}
        >
          {sub}
        </div>
      )}
    </div>
  );
}

function EnvItem({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className={cn('mt-0.5 truncate text-[13px] text-foreground', mono && 'font-mono')} title={value}>
        {value}
      </dd>
    </div>
  );
}

function InfoBlock({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className={cn('mt-0.5 text-[13px] text-foreground', mono && 'font-mono')}>{value}</div>
    </div>
  );
}

function ScanCard({
  scan,
  onView,
  onDownload,
  onDelete,
}: {
  scan: ScanRecordDto;
  onView: () => void;
  onDownload: () => void;
  onDelete: () => void;
}) {
  return (
    <article className="rounded-xl border border-border bg-background/40 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="truncate text-[13px] font-semibold text-foreground" title={scan.fileName}>
            {scan.taskName || scan.fileName}
          </h4>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono uppercase">{scan.format}</span>
            <span className="truncate font-mono">{scan.fileName}</span>
            <span>· {formatBytes(scan.fileSize)}</span>
          </div>
        </div>
        <Button
          variant="ghost"
          size="iconSm"
          onClick={onDelete}
          title="删除扫描记录"
          aria-label="删除扫描记录"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="mt-3 grid grid-cols-5 gap-1.5">
        {SEVERITY_META.map((item) => (
          <div
            key={item.key}
            className="rounded-lg border border-border/70 bg-card px-1.5 py-1.5 text-center"
          >
            <div className={cn('text-[10px] font-medium', item.className)}>{item.label}</div>
            <div className={cn('mt-0.5 font-mono text-base font-semibold tabular-nums', item.className)}>
              {formatNumber(scan.severity[item.key])}
            </div>
          </div>
        ))}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
        <MetaItem label="目标" value={scan.target || '—'} />
        <MetaItem label="扫描策略" value={scan.scanPolicy || '—'} />
        <MetaItem label="开始时间" value={scan.startedAt || '—'} />
        <MetaItem label="结束时间" value={scan.finishedAt || '—'} />
        <MetaItem label="耗时" value={scan.duration || '—'} />
        <MetaItem label="主机数" value={scan.hostCount ? String(scan.hostCount) : '—'} />
      </dl>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
        <span className="text-[11px] text-muted-foreground">
          共 {formatNumber(scan.totalFindings)} 项发现 · 识别于 {formatDateTime(scan.parsedAt)}
        </span>
        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={onView}>
            <Eye className="h-3.5 w-3.5" />
            查看报告
          </Button>
          <Button variant="ghost" size="iconSm" onClick={onDownload} title="下载报告" aria-label="下载报告">
            <Download className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </article>
  );
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="inline text-muted-foreground">{label}：</dt>
      <dd className="inline truncate text-foreground" title={value}>
        {value}
      </dd>
    </div>
  );
}

function ArtifactList({
  title,
  kind,
  icon,
  files,
  loading,
  onUpload,
  onView,
  onDownload,
  onDelete,
}: {
  title: string;
  kind: 'report' | 'patch';
  icon: React.ReactNode;
  files: ArtifactFileDto[];
  loading: boolean;
  onUpload: () => void;
  onView: (file: ArtifactFileDto) => void;
  onDownload: (file: ArtifactFileDto) => void;
  onDelete: (file: ArtifactFileDto) => void;
}) {
  return (
    <div className="rounded-xl border border-border bg-background/40 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[13px] font-semibold">
          <span className="text-primary">{icon}</span>
          {title}
          <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            {files.length}
          </span>
        </h4>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" loading={loading} onClick={onUpload}>
          {!loading && <Upload className="h-3.5 w-3.5" />}
          上传
        </Button>
      </div>
      <div className="mt-2.5 space-y-1.5">
        {files.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground">
            暂无{kind === 'report' ? '报告' : '补丁'}产物
          </div>
        ) : (
          files.map((file) => (
            <div
              key={file.name}
              className="flex items-center gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-foreground" title={file.name}>
                  {file.name}
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">
                  {formatBytes(file.size)} · {formatDateTime(file.updatedAt)}
                </div>
              </div>
              <Button variant="ghost" size="iconSm" onClick={() => onView(file)} title="查看" aria-label="查看文件">
                <Eye className="h-3.5 w-3.5" />
              </Button>
              <Button variant="ghost" size="iconSm" onClick={() => onDownload(file)} title="下载" aria-label="下载文件">
                <Download className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="iconSm"
                onClick={() => onDelete(file)}
                title="删除"
                aria-label="删除文件"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function VersionTimeline({ versions }: { versions: ProjectVersionDto[] }) {
  return (
    <ol className="mt-2.5 space-y-2">
      {versions.map((version) => (
        <li
          key={version.id}
          className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-background/50 px-3 py-2.5"
        >
          <span
            className={cn(
              'mt-0.5 flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-[11px] font-semibold',
              version.action === 'release'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : version.action === 'stage'
                  ? 'bg-primary/10 text-primary'
                  : 'bg-muted text-muted-foreground',
            )}
          >
            <GitBranch className="h-3 w-3" />
            {version.flowVersion}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-xs font-semibold text-foreground">{actionLabel(version.action)}</span>
              {version.stage && (
                <span className="text-[11px] text-muted-foreground">
                  {PIPELINE_STAGE_LABELS[version.stage as keyof typeof PIPELINE_STAGE_LABELS] ?? version.stage}
                </span>
              )}
              <span className="text-[11px] text-muted-foreground">· {projectStatusLabel(version.status)}</span>
              <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                {formatDateTime(version.createdAt)}
              </span>
            </div>
            {version.note && (
              <p className="mt-0.5 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                {version.note}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function ReleaseDialog({
  open,
  busy,
  patches,
  reports,
  onClose,
  onSubmit,
}: {
  open: boolean;
  busy: boolean;
  patches: ArtifactFileDto[];
  reports: ArtifactFileDto[];
  onClose: () => void;
  onSubmit: (payload: { patchFile?: string; reportFile?: string; note?: string }) => void;
}) {
  const [patchFile, setPatchFile] = useState('');
  const [reportFile, setReportFile] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setPatchFile(patches[0]?.name ?? '');
    setReportFile(reports[0]?.name ?? '');
    setNote('');
  }, [open, patches, reports]);

  const selectedPatch = useMemo(() => patches.find((item) => item.name === patchFile), [patches, patchFile]);
  const selectedReport = useMemo(() => reports.find((item) => item.name === reportFile), [reports, reportFile]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="发布项目"
      description="发布后将项目状态更新为「补丁已发布」、流程阶段推进至「发布」，并生成新的流程版本记录。"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            size="sm"
            loading={busy}
            onClick={() =>
              onSubmit({
                patchFile: patchFile || undefined,
                reportFile: reportFile || undefined,
                note: note.trim() || undefined,
              })
            }
          >
            {!busy && <Rocket className="h-3.5 w-3.5" />}
            确认发布
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">关联补丁产物（可选）</span>
          <Select value={patchFile} onChange={(event) => setPatchFile(event.target.value)}>
            <option value="">不关联补丁</option>
            {patches.map((file) => (
              <option key={file.name} value={file.name}>
                {file.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">关联报告产物（可选）</span>
          <Select value={reportFile} onChange={(event) => setReportFile(event.target.value)}>
            <option value="">不关联报告</option>
            {reports.map((file) => (
              <option key={file.name} value={file.name}>
                {file.name}
              </option>
            ))}
          </Select>
        </label>
        {selectedPatch && selectedReport && (
          <div className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-foreground/80">
            发布时将自动建立补丁「{selectedPatch.name}」与报告「{selectedReport.name}」的关联。
          </div>
        )}
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">发布说明（可选）</span>
          <Textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="例如：已修复全部高危漏洞并通过验证"
            maxLength={500}
          />
        </label>
      </div>
    </Dialog>
  );
}
