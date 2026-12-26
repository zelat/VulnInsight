import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  FolderOpen,
  LayoutDashboard,
  MessagesSquare,
  Check,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
} from 'lucide-react';
import {
  ApiError,
  deleteProductVersion,
  fetchArtifactBlob,
  fetchProjectDetail,
  fetchProjectSessions,
  fetchVersionWorkflowStatus,
  pauseVersionWorkflow,
  releaseProject,
  resumeVersionWorkflow,
  reviewPatchWorkflow,
  selectProjectAiVersion,
  versionSessions,
  startVersionWorkflow,
  updateProductVersionStage,
} from '../lib/api';
import {
  PIPELINE_STAGE_LABELS,
  triggerBlobDownload,
} from '../lib/projects';
import type {
  ArtifactFileDto,
  ProjectDetailDto,
  PipelineStage,
  ProductVersionDto,
  VersionSummaryDto,
  VersionWorkflowStatus,
} from '../lib/types';
import { cn } from '../lib/utils';
import { navigate } from '../hooks/useHashRoute';
import { createRequestId } from '../lib/request-id';

export const WORKFLOW_STATUS_POLL_INTERVAL_MS = 5 * 1000;
const STOP_POLLING_WORKFLOW_STATUSES = new Set<string>(['completed', 'failed', 'cancelled', 'canceled']);
import { Button } from '../components/ui/button';
import { StatusBadge } from '../components/ui/badge';
import { Dialog } from '../components/ui/dialog';
import { Select, Textarea } from '../components/ui/input';
import { ProjectFormDialog } from '../components/projects/project-form-dialog';
import {
  ProductVersionDialog,
  VersionWorkflow,
  type VersionWorkflowAction,
} from '../components/projects/product-versions';
import { ProjectOverview } from '../components/projects/project-overview';
import { ProjectAiPanel } from '../components/projects/project-ai-panel';
import { VersionManagementList } from '../components/projects/version-management-list';
import { RemediationDashboard } from '../components/projects/remediation-dashboard';

interface ProjectDetailPageProps {
  projectId: string;
  nativeChat?: boolean;
}

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

export function ProjectDetailPage({ projectId, nativeChat }: ProjectDetailPageProps) {
  const sections = [
    { name: '项目概览', icon: LayoutDashboard },
    { name: '版本列表', icon: FolderOpen },
    { name: '版本详情', icon: Activity },
    { name: 'AI 协作', icon: MessagesSquare },
  ] as const;
  const [section, setSection] = useState<(typeof sections)[number]['name']>('项目概览');
  const [openingVersionId, setOpeningVersionId] = useState<string | null>(null);
  const openingVersionRef = useRef<string | null>(null);
  const [detail, setDetail] = useState<ProjectDetailDto | null>(null);
  const [versionDialog, setVersionDialog] = useState<ProductVersionDto | 'new' | null>(null);
  const selectedId = useRef<string | null>(null);
  const requestId = useRef(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [editing, setEditing] = useState<'project' | 'environment' | null>(null);
  const [stageBusy, setStageBusy] = useState<PipelineStage | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseBusy, setReleaseBusy] = useState(false);
  const [workflowAction, setWorkflowAction] = useState<VersionWorkflowAction | null>(null);
  const [standalonePrompt, setStandalonePrompt] = useState<{ id: string; prompt: string } | null>(null);
  const [nativePromptRequest, setNativePromptRequest] = useState<{
    id: string;
    prompt: string;
    purpose: 'start' | 'pause' | 'resume';
  } | null>(null);
  const [patchReviewOpen, setPatchReviewOpen] = useState(false);
  const [patchReviewChoice, setPatchReviewChoice] = useState<'accept' | 'rework'>('accept');
  const [patchReviewFeedback, setPatchReviewFeedback] = useState('');
  const [patchReviewBusy, setPatchReviewBusy] = useState(false);
  const [patchReviewError, setPatchReviewError] = useState<string | null>(null);
  const autoOpenedReview = useRef<string | null>(null);
  const aiPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setNotice(null);
  }, [projectId]);

  const load = useCallback(
    async (silent = false, requested = selectedId.current) => {
      const request = ++requestId.current;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const data = await fetchProjectDetail(projectId, requested ?? undefined);
        if (requestId.current !== request) return;
        if (selectedId.current !== data.selectedVersionId) {
          setReleaseOpen(false);
        }
        selectedId.current = data.selectedVersionId;
        setDetail(data);
        setError(null);
      } catch (err) {
        if (requestId.current !== request) return;
        const message = err instanceof ApiError ? err.message : '加载项目详情失败';
        if (!silent) setError(message);
        else setNotice({ kind: 'error', text: message });
      } finally {
        if (requestId.current === request) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [projectId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const versionId = detail?.selectedVersionId ?? '';

  const reloadSessions = useCallback(async () => {
    try {
      const sessions = await fetchProjectSessions(projectId, versionId);
      setDetail((current) => (current ? { ...current, sessions } : current));
    } catch {
      // sessions refresh is best-effort; chat itself already showed the result
    }
  }, [projectId, versionId]);

  const project = detail?.project;
  const selectedVersion = detail?.productVersions.find(v => v.id === versionId);
  const versionBusy = refreshing || openingVersionId !== null ||
    Boolean(nativePromptRequest || stageBusy || releaseBusy || confirmBusy || workflowAction || patchReviewBusy);
  const pendingReview = detail?.patchWorkflow?.review?.status === 'pending' ? detail.patchWorkflow.review : undefined;
  const reviewKey = pendingReview ? `${versionId}:${pendingReview.patch}:${pendingReview.at}` : '';

  useEffect(() => {
    if (!pendingReview) {
      autoOpenedReview.current = null;
      return;
    }
    if (autoOpenedReview.current === reviewKey) return;
    autoOpenedReview.current = reviewKey;
    setPatchReviewChoice('accept');
    setPatchReviewFeedback('');
    setPatchReviewError(null);
    setPatchReviewOpen(true);
  }, [pendingReview, reviewKey]);

  useEffect(() => {
    if (section !== '版本列表' || loading || versionBusy || versionDialog || confirm || releaseOpen) return;
    const refreshFiles = () => void load(true);
    window.addEventListener('focus', refreshFiles);
    return () => window.removeEventListener('focus', refreshFiles);
  }, [section, loading, versionBusy, versionDialog, confirm, releaseOpen, load]);

  useEffect(() => {
    const workflowVersionId = detail?.selectedVersionId;
    if (!workflowVersionId || detail?.workflow?.status !== 'running') return;
    let cancelled = false;
    let inFlight = false;
    let timer: number | undefined;
    let lastRevision = detail.workflow?.revision ?? 0;
    let lastStatus: VersionWorkflowStatus = detail.workflow?.status ?? 'idle';
    let lastProgressKey = '';
    let lastRemediationKey = '';
    const remediationKey = (snapshot: ProjectDetailDto['remediation']) => snapshot
      ? JSON.stringify({
          versionId: snapshot.versionId,
          available: snapshot.available,
          baseline: snapshot.baseline
            ? [snapshot.baseline.scanId, snapshot.baseline.total, snapshot.baseline.vulnerabilities.length]
            : null,
          rescans: snapshot.rescans.map(scan => [scan.phase, scan.scanId, scan.total, scan.vulnerabilities.length]),
          chart: snapshot.chart,
          coverage: snapshot.coverage,
          unfixed: snapshot.unfixed.map(item => [item.id, item.severity, item.count, item.reason]),
        })
      : '';
    const progressKey = (summary: VersionSummaryDto) =>
      JSON.stringify({
        stage: summary.pipelineStage,
        message: summary.workflowMessage ?? '',
        reports: summary.reports.map(report => [
          report.file.name,
          report.file.updatedAt,
          report.file.size,
          report.phase,
          report.scan?.id,
          report.scan?.scanDate,
          report.scan?.startedAt,
          report.scan?.finishedAt,
          report.scan?.totalFindings,
          report.scan?.severity,
        ]),
        patches: summary.patches.map(patch => [patch.name, patch.updatedAt, patch.size]),
        coverageReport: summary.coverageReport
          ? [summary.coverageReport.name, summary.coverageReport.updatedAt, summary.coverageReport.size]
          : null,
      });
    const stopPolling = () => {
      if (timer === undefined) return;
      window.clearInterval(timer);
      timer = undefined;
    };
    const poll = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const snapshot = await fetchVersionWorkflowStatus(projectId, workflowVersionId);
        if (cancelled) return;
        const next = snapshot.workflow;
        const summary = snapshot.summary;
        const nextProgressKey = summary ? progressKey(summary) : '';
        const workflowChanged = next.revision !== lastRevision || next.status !== lastStatus;
        const progressChanged = Boolean(summary) && nextProgressKey !== lastProgressKey;
        const remediation = snapshot.remediation;
        const nextRemediationKey = remediationKey(remediation);
        const remediationChanged = Boolean(remediation) && nextRemediationKey !== lastRemediationKey;
        if (!workflowChanged && !progressChanged && !remediationChanged) return;
        lastRevision = next.revision;
        lastStatus = next.status;
        lastProgressKey = nextProgressKey;
        if (remediation) lastRemediationKey = nextRemediationKey;
        setDetail(current => {
          if (!current || current.selectedVersionId !== workflowVersionId) return current;
          const updated = { ...current, workflow: next };
          if (summary) {
            updated.versionSummaries = current.versionSummaries?.some(item => item.versionId === workflowVersionId)
              ? current.versionSummaries.map(item => item.versionId === workflowVersionId ? summary : item)
              : [...(current.versionSummaries ?? []), summary];
            updated.productVersions = current.productVersions.map(version =>
              version.id === workflowVersionId
                ? { ...version, pipelineStage: summary.pipelineStage }
                : version);
            if (Object.hasOwn(snapshot, 'patchWorkflow')) updated.patchWorkflow = snapshot.patchWorkflow;
            if (snapshot.scans) updated.scans = snapshot.scans;
            if (snapshot.artifacts) updated.artifacts = snapshot.artifacts;
          }
          if (remediation && remediation.versionId === current.selectedVersionId) {
            updated.remediation = remediation;
          }
          return updated;
        });
        const terminal = STOP_POLLING_WORKFLOW_STATUSES.has(next.status) || next.status !== 'running';
        if (terminal) stopPolling();
        if (terminal || summary?.pipelineStage === 'release') {
          void load(true, workflowVersionId);
        }
      } catch {
        // Keep the current state and retry on the next fixed interval.
      } finally {
        inFlight = false;
      }
    };
    void poll();
    timer = window.setInterval(() => void poll(), WORKFLOW_STATUS_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [projectId, detail?.selectedVersionId, detail?.workflow?.status, load]);

  const handleWorkflowAction = async (action: VersionWorkflowAction) => {
    if (!selectedVersion || workflowAction) return;
    const targetVersionId = selectedVersion.id;
    const versionNumber = selectedVersion.number;
    setWorkflowAction(action);
    setNotice(null);
    try {
      if (action === 'start') {
        const started = await startVersionWorkflow(projectId, targetVersionId);
        setDetail(current => {
          if (!current || current.selectedVersionId !== targetVersionId) return current;
          return { ...current, workflow: started.workflow };
        });
        const prompt = started.prompt;
        if (!prompt) throw new Error('未生成漏洞处理流程上下文 prompt');
        const requestId = createRequestId();
        setSection('AI 协作');
        if (nativeChat) {
          setNativePromptRequest({ id: requestId, prompt, purpose: 'start' });
        } else {
          setStandalonePrompt({ id: requestId, prompt });
        }
        setNotice({
          kind: 'success',
          text: `已启动版本「${versionNumber}」的漏洞处理流程，正在将上下文 prompt 发送至 AI 协作原生对话框`,
        });
        return;
      }
      if (action === 'pause') {
        const workflow = await pauseVersionWorkflow(projectId, targetVersionId);
        setDetail(current => {
          if (!current || current.selectedVersionId !== targetVersionId) return current;
          return { ...current, workflow };
        });
        if (nativeChat) {
          setNativePromptRequest({ id: createRequestId(), prompt: '/goal pause', purpose: 'pause' });
        }
        setNotice({ kind: 'success', text: `版本「${versionNumber}」的漏洞处理流程已暂停` });
        return;
      }
      const { workflow, prompt } = await resumeVersionWorkflow(projectId, targetVersionId);
      setDetail(current => {
        if (!current || current.selectedVersionId !== targetVersionId) return current;
        return { ...current, workflow };
      });
      if (nativeChat) {
        setNativePromptRequest({ id: createRequestId(), prompt, purpose: 'resume' });
      }
      setNotice({ kind: 'success', text: `版本「${versionNumber}」的漏洞处理流程已继续` });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError || err instanceof Error ? err.message : '漏洞处理流程操作失败，请稍后重试',
      });
    } finally {
      setWorkflowAction(null);
    }
  };

  const handlePatchReviewSubmit = async () => {
    if (!selectedVersion || !detail?.patchWorkflow?.review || patchReviewBusy) return;
    const targetVersionId = selectedVersion.id;
    const versionNumber = selectedVersion.number;
    const feedback = patchReviewFeedback.trim();
    if (patchReviewChoice === 'rework' && !feedback) {
      setPatchReviewError('请填写当前补丁存在的不足与缺失内容');
      return;
    }
    setPatchReviewBusy(true);
    setPatchReviewError(null);
    try {
      const result = await reviewPatchWorkflow(
        projectId,
        targetVersionId,
        patchReviewChoice,
        patchReviewChoice === 'rework' ? feedback : '',
      );
      setDetail(current => {
        if (!current || current.selectedVersionId !== targetVersionId) return current;
        const updated = { ...current, workflow: result.workflow };
        if (result.patchWorkflow) updated.patchWorkflow = result.patchWorkflow;
        if (result.summary) {
          updated.versionSummaries = current.versionSummaries?.some(item => item.versionId === targetVersionId)
            ? current.versionSummaries.map(item => item.versionId === targetVersionId ? result.summary! : item)
            : [...(current.versionSummaries ?? []), result.summary];
          updated.productVersions = current.productVersions.map(version =>
            version.id === targetVersionId
              ? { ...version, pipelineStage: result.summary!.pipelineStage }
              : version);
        }
        return updated;
      });
      setPatchReviewOpen(false);
      setPatchReviewFeedback('');
      const requestId = createRequestId();
      setSection('AI 协作');
      if (nativeChat) {
        setNativePromptRequest({ id: requestId, prompt: result.prompt, purpose: 'resume' });
      } else {
        setStandalonePrompt({ id: requestId, prompt: result.prompt });
      }
      setNotice({
        kind: 'success',
        text: patchReviewChoice === 'accept'
          ? `已确认接收版本「${versionNumber}」的补丁，流程将继续执行漏洞修复与复扫`
          : `已将版本「${versionNumber}」的补丁退回补丁制作，AI 将根据补充内容重新制作`,
      });
    } catch (err) {
      setPatchReviewError(
        err instanceof ApiError || err instanceof Error ? err.message : '提交补丁确认结果失败，请稍后重试',
      );
    } finally {
      setPatchReviewBusy(false);
    }
  };

  const handleNativePromptResult = useCallback((result: { id: string; ok: boolean; error?: string }) => {
    if (nativePromptRequest?.id !== result.id) return;
    setNativePromptRequest(null);
    if (!result.ok) {
      const id = detail?.selectedVersionId;
      if (id && nativePromptRequest.purpose !== 'pause') {
        void pauseVersionWorkflow(projectId, id).then(workflow => {
          setDetail(current => current?.selectedVersionId === id ? { ...current, workflow } : current);
        }).catch(() => void load(true, id));
      }
      setNotice({
        kind: 'error',
        text: `向 AI 协作原生对话框发送内容失败：${result.error || '未知错误'}`,
      });
    }
  }, [nativePromptRequest, detail?.selectedVersionId, projectId, load]);

  useEffect(() => {
    if (nativeChat || !standalonePrompt || section !== 'AI 协作') return;
    const container = aiPanelRef.current;
    if (!container) return;
    let cancelled = false;
    let timer: number | undefined;
    let injected = false;
    const started = Date.now();
    const target = standalonePrompt;
    const finish = (error?: string) => {
      if (cancelled) return;
      setStandalonePrompt(current => (current?.id === target.id ? null : current));
      if (error) setNotice({ kind: 'error', text: error });
    };
    const attempt = () => {
      if (cancelled) return;
      const textarea = container.querySelector('textarea');
      const sendButton = Array.from(container.querySelectorAll('button'))
        .find(button => (button.textContent ?? '').replace(/\s+/g, '').includes('发送'));
      if (!textarea) {
        if (Date.now() - started > 10000) {
          finish('未找到 AI 协作原生对话框输入框');
          return;
        }
        timer = window.setTimeout(attempt, 50);
        return;
      }
      if (textarea.disabled) {
        if (/DSH 运行时尚未配置|无法获取 AI 状态/.test(container.textContent ?? '')) {
          finish('AI 协作原生对话框当前不可用，请先完成 DSH 运行时配置');
          return;
        }
        if (Date.now() - started > 10000) {
          finish('AI 协作原生对话框不可用，无法发送上下文 prompt');
          return;
        }
        timer = window.setTimeout(attempt, 50);
        return;
      }
      if (!injected) {
        injected = true;
        const setter = typeof HTMLTextAreaElement !== 'undefined'
          ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
          : undefined;
        if (setter) setter.call(textarea, target.prompt);
        else textarea.value = target.prompt;
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (!sendButton || sendButton.disabled) {
        if (Date.now() - started > 10000) {
          finish('AI 协作原生对话框发送按钮不可用，无法发送上下文 prompt');
          return;
        }
        timer = window.setTimeout(attempt, 30);
        return;
      }
      sendButton.click();
      finish();
    };
    attempt();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [nativeChat, standalonePrompt, section]);

  const selectVersion = (id: string) => {
    setNotice(null);
    void load(true, id);
  };
  const openVersionDetail = (id: string) => {
    if (openingVersionRef.current || versionBusy) return;
    setNotice(null);
    setSection('版本详情');
    if (id === versionId) return;
    openingVersionRef.current = id;
    setOpeningVersionId(id);
    void load(true, id).then(() => {
      if (selectedId.current !== id) setSection('版本列表');
    }).finally(() => {
      if (openingVersionRef.current === id) openingVersionRef.current = null;
      setOpeningVersionId(current => (current === id ? null : current));
    });
  };
  const requestDeleteVersion = (version: ProductVersionDto) => {
    setConfirm({
      title: '删除版本',
      description: `确认删除版本「${version.number}」？已有文件或记录的版本不能删除。`,
      confirmLabel: '确认删除',
      onConfirm: async () => {
        await deleteProductVersion(projectId, version.id);
        await load(true, versionId === version.id ? null : versionId);
        setNotice({ kind: 'success', text: '版本已删除' });
      },
    });
  };

  const handleStageChange = async (stage: PipelineStage) => {
    if (!selectedVersion || versionBusy || selectedVersion.pipelineStage === stage) return;
    setStageBusy(stage);
    setNotice(null);
    try {
      await updateProductVersionStage(projectId, selectedVersion.id, stage);
      await load(true, selectedVersion.id);
      setNotice({ kind: 'success', text: `版本「${selectedVersion.number}」的流程阶段已更新为「${PIPELINE_STAGE_LABELS[stage]}」` });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : '更新流程阶段失败' });
    } finally {
      setStageBusy(null);
    }
  };

  const downloadArtifact = async (kind: 'report' | 'patch', name: string, targetVersionId = versionId) => {
    setNotice(null);
    try {
      const { blob } = await fetchArtifactBlob(projectId, targetVersionId, kind, name, false);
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
      setConfirm(null);
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : '操作失败，请稍后重试',
      });
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleRelease = async (payload: { patchFile?: string; reportFile?: string; note?: string }) => {
    if (releaseBusy) return;
    setReleaseBusy(true);
    setNotice(null);
    try {
      await releaseProject(projectId, versionId, payload);
      setReleaseOpen(false);
      await load(true);
      setNotice({
        kind: 'success',
        text: `版本已发布（${selectedVersion?.number}）`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : '发布版本失败',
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

  const openingVersion = openingVersionId
    ? detail.productVersions.find(version => version.id === openingVersionId)
    : undefined;
  const flow = detail.patchWorkflow;
  const reports = detail.artifacts.reports;
  const patches = detail.artifacts.patches;

  return (
    <div className="@container min-w-0 max-w-full space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 w-full items-center gap-3 @lg:flex-1">
          <Button variant="outline" size="iconSm" onClick={() => navigate('#/projects')}
            aria-label="返回项目列表" title="返回项目列表">
            <ArrowLeft className="size-4" />
          </Button>
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere] @lg:text-[22px]">
              {project.name}
            </h1>
            <StatusBadge status={project.lifecycleStatus} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="iconSm" onClick={() => void load(true)} disabled={versionBusy}
            aria-label="刷新详情" title="刷新详情">
            <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setEditing('project')}>
            <Pencil className="size-3.5" />
            编辑项目
          </Button>
          <Button size="sm" disabled={!versionId || versionBusy || flow?.ready === false} title={flow?.message ?? (!versionId ? '请先新建版本' : undefined)} onClick={() => setReleaseOpen(true)}>
            <Rocket className="size-3.5" />
            发布版本
          </Button>
        </div>
      </header>

      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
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
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 font-medium underline underline-offset-2"
          >
            关闭
          </button>
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 border-b border-border @min-[760px]:flex-row @min-[760px]:items-center @min-[760px]:justify-between">
        <div role="group" aria-label="项目分区" className="flex justify-between @lg:justify-start @lg:gap-3">
          {sections.map(({ name, icon: Icon }) => (
            <button
              key={name}
              type="button"
              aria-pressed={section === name}
              onClick={() => {
                setSection(name);
                if (name === '版本列表' && section !== name && !versionBusy) void load(true);
              }}
              className={cn(
                '-mb-px inline-flex items-center justify-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-xs font-medium transition-colors @sm:px-1 @sm:text-[13px] @xl:px-2 @xl:text-sm',
                section === name ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="hidden size-4 @lg:block" aria-hidden />
              {name}
            </button>
          ))}
        </div>
        <div className="flex min-w-0 items-center justify-end gap-2 @min-[760px]:pb-1">
          {section === 'AI 协作' && versionId && (
            <label className="mr-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <span className="shrink-0">版本</span>
              <select aria-label="AI 协作版本" value={versionId} disabled={versionBusy}
                className="h-8 min-w-0 max-w-56 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                onChange={event => selectVersion(event.target.value)}>
                {detail.productVersions.map(version => (
                  <option key={version.id} value={version.id}>{version.number}</option>
                ))}
              </select>
            </label>
          )}
          {!versionId && <span className="mr-auto text-xs text-muted-foreground">尚未创建版本</span>}
          <Button size="sm" variant={versionId ? 'outline' : 'default'} disabled={versionBusy}
            onClick={() => setVersionDialog('new')}>
            <Plus className="size-3.5" />新建版本
          </Button>
        </div>
      </div>

      {section === '项目概览' && (
        <ProjectOverview detail={detail} onEditEnvironment={() => setEditing('environment')} />
      )}

      {section === '版本列表' && (
        <div inert={refreshing} className="min-w-0 max-w-full">
          <VersionManagementList
            detail={detail}
            busy={versionBusy}
            onSelect={openVersionDetail}
            onEdit={setVersionDialog}
            onDelete={requestDeleteVersion}
            onDownload={(targetVersionId, file) => void downloadArtifact(file.kind, file.name, targetVersionId)}
          />
        </div>
      )}

      {section === '版本详情' && (
        <div className="min-w-0 max-w-full space-y-3" aria-busy={openingVersionId !== null || undefined}>
          {openingVersionId ? (
            <div
              role="status"
              className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card px-4 py-10 text-center text-muted-foreground"
            >
              <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
              <span className="text-sm">
                正在加载版本「{openingVersion?.number ?? openingVersionId}」的漏洞处理流程与修复看板…
              </span>
            </div>
          ) : selectedVersion ? (
            <>
              <VersionWorkflow version={selectedVersion} busy={versionBusy || Boolean(flow)} stageBusy={stageBusy}
                workflow={detail.workflow}
                workflowBusy={workflowAction !== null || nativePromptRequest !== null || refreshing || patchReviewBusy}
                workflowAction={workflowAction}
                onWorkflowAction={action => void handleWorkflowAction(action)}
                onStageChange={stage => void handleStageChange(stage)} />
              {flow && selectedVersion.pipelineStage !== 'release' && (
                <p className="text-sm text-muted-foreground" role="status">{flow.message}</p>
              )}
              <RemediationDashboard key={selectedVersion.id} version={selectedVersion} detail={detail} />
            </>
          ) : (
            <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-10 text-center">
              <Activity className="size-6 text-muted-foreground/70" aria-hidden />
              <p className="text-sm font-medium">暂无可查看的版本详情</p>
              <p className="text-xs text-muted-foreground">请先在版本列表中创建或选择一个版本。</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => setSection('版本列表')}>
                前往版本列表
              </Button>
            </div>
          )}
        </div>
      )}

      {nativeChat ? (
        ((section === 'AI 协作' && !refreshing) ||
          detail.workflow?.status === 'running' ||
          detail.workflow?.status === 'paused' ||
          nativePromptRequest !== null) && (
          <WorkbenchChat
            key={projectId + '/' + versionId}
            projectId={projectId}
            versionId={versionId}
            versionNumber={selectedVersion?.number ?? ''}
            projectName={project.name}
            active={section === 'AI 协作'}
            dialogOpen={Boolean(versionDialog || editing || releaseOpen || confirm || patchReviewOpen)}
            promptRequest={nativePromptRequest}
            onPromptResult={handleNativePromptResult}
          />
        )
      ) : (
        <div hidden={section !== 'AI 协作'} ref={aiPanelRef} className="space-y-3">
          <ProjectAiPanel
            visible={section === 'AI 协作'}
            projectId={projectId}
            versionId={versionId}
            projectName={project.name}
            sessions={detail.sessions}
            onReloadSessions={reloadSessions}
          />
        </div>
      )}

      {versionDialog && (
        <ProductVersionDialog projectId={projectId} version={versionDialog === 'new' ? undefined : versionDialog}
          onClose={() => setVersionDialog(null)}
          onSaved={version => {
            setVersionDialog(null);
            setNotice(null);
            void load(true, versionDialog === 'new' ? version.id : versionId);
          }} />
      )}

      <ProjectFormDialog
        open={editing !== null}
        focusEnvironment={editing === 'environment'}
        project={project}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await load(true);
          setNotice({ kind: 'success', text: '项目信息已保存' });
        }}
      />

      <ReleaseDialog
        open={releaseOpen}
        versionNumber={selectedVersion?.number ?? ''}
        busy={releaseBusy}
        managed={Boolean(flow)}
        patches={flow ? patches.filter(file => file.name === flow.patch?.name) : patches}
        reports={flow ? reports.filter(file => file.name === flow.report) : reports}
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

      <Dialog
        open={patchReviewOpen && Boolean(pendingReview)}
        onClose={() => {
          if (!patchReviewBusy) setPatchReviewOpen(false);
        }}
        title="补丁制作完成确认"
        description="补丁制作已完成，请确认是否接收当前补丁并继续后续漏洞处理流程。"
        className="max-w-xl"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={patchReviewBusy}
              onClick={() => setPatchReviewOpen(false)}
            >
              稍后处理
            </Button>
            <Button
              size="sm"
              loading={patchReviewBusy}
              onClick={() => void handlePatchReviewSubmit()}
            >
              {patchReviewChoice === 'accept' ? '确认接收并继续' : '提交不足并退回补丁制作'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {pendingReview?.patch && (
            <p className="text-sm text-muted-foreground">
              当前补丁：<span className="font-medium text-foreground">{pendingReview.patch}</span>
            </p>
          )}
          <div className="space-y-2" role="radiogroup" aria-label="补丁处理方式">
            <label className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors',
              patchReviewChoice === 'accept' ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40',
            )}>
              <input
                type="radio"
                name="patch-review-choice"
                className="mt-1 accent-primary"
                checked={patchReviewChoice === 'accept'}
                disabled={patchReviewBusy}
                onChange={() => {
                  setPatchReviewChoice('accept');
                  setPatchReviewError(null);
                }}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">确认接收当前补丁并继续推进后续流程</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  将进入漏洞修复阶段，继续安装补丁并执行后续复扫与发布流程。
                </span>
              </span>
            </label>
            <label className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors',
              patchReviewChoice === 'rework' ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40',
            )}>
              <input
                type="radio"
                name="patch-review-choice"
                className="mt-1 accent-primary"
                checked={patchReviewChoice === 'rework'}
                disabled={patchReviewBusy}
                onChange={() => {
                  setPatchReviewChoice('rework');
                  setPatchReviewError(null);
                }}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">指出当前补丁存在的不足并补充缺失内容</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  填写具体不足与需要补充的内容，提交后流程将回退至补丁制作环节。
                </span>
              </span>
            </label>
          </div>
          {patchReviewChoice === 'rework' && (
            <div className="space-y-1.5">
              <label htmlFor="patch-review-feedback" className="text-xs font-medium">
                补丁不足与需补充内容
              </label>
              <Textarea
                id="patch-review-feedback"
                rows={5}
                disabled={patchReviewBusy}
                value={patchReviewFeedback}
                placeholder="请说明当前补丁存在的不足、缺失的修复项或需要补充的内容"
                onChange={event => {
                  setPatchReviewFeedback(event.target.value);
                  if (patchReviewError) setPatchReviewError(null);
                }}
              />
            </div>
          )}
          {patchReviewError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {patchReviewError}
            </p>
          )}
        </div>
      </Dialog>
    </div>
  );
}

function WorkbenchChat({
  projectId,
  versionId,
  versionNumber,
  projectName,
  active,
  dialogOpen,
  promptRequest,
  onPromptResult,
}: {
  projectId: string;
  versionId: string;
  versionNumber: string;
  projectName: string;
  active: boolean;
  dialogOpen: boolean;
  promptRequest: { id: string; prompt: string; purpose: 'start' | 'pause' | 'resume' } | null;
  onPromptResult?: (result: { id: string; ok: boolean; error?: string }) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState<string | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const sentPromptId = useRef<string | null>(null);
  const onPromptResultRef = useRef(onPromptResult);
  onPromptResultRef.current = onPromptResult;
  const host = new URL(window.location.origin);
  host.port = new URLSearchParams(window.location.search).get('hostPort') || '3080';
  const origin = host.origin;

  useEffect(() => {
    if (failed) return;
    const requestId = createRequestId();
    const request = new AbortController();
    const timeout = window.setTimeout(() => setFailed(true), 15000);
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== window.parent ||
          event.data?.projectId !== projectId) return;
      if (event.data?.requestId === requestId) {
        if (event.data.type === 'vulninsight:version-sessions' && event.data.versionId === versionId) {
          const port = event.ports[0];
          if (!port || !versionId) return;
          void versionSessions(projectId, versionId, event.data.sessionId, request.signal)
            .then(result => port.postMessage(result), () => port.postMessage(null))
            .finally(() => port.close());
          return;
        }
        if (event.data.type === 'vulninsight:chat-ready') {
          window.clearTimeout(timeout);
          setReady(requestId);
        } else if (event.data.type === 'vulninsight:chat-error') {
          setFailed(true);
        }
      }
      if ((event.data?.type === 'vulninsight:prompt-submitted' ||
          event.data?.type === 'vulninsight:prompt-error') &&
          typeof event.data.promptId === 'string') {
        onPromptResultRef.current?.({
          id: event.data.promptId,
          ok: event.data.type === 'vulninsight:prompt-submitted',
          ...(typeof event.data.error === 'string' ? { error: event.data.error } : {}),
        });
      }
    };
    window.addEventListener('message', onMessage);
    selectProjectAiVersion(projectId, versionId, request.signal).then(() => {
      if (!request.signal.aborted) {
        window.parent.postMessage({ type: 'vulninsight:open-chat', projectId, versionId, versionNumber, projectName, requestId }, origin);
      }
    }).catch(() => {
      if (!request.signal.aborted) setFailed(true);
    });
    return () => {
      request.abort();
      window.clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
      window.parent.postMessage({ type: 'vulninsight:cancel-chat', projectId, requestId }, origin);
    };
  }, [projectId, versionId, versionNumber, projectName, origin, failed]);

  useEffect(() => {
    if (!failed || !promptRequest) return;
    onPromptResultRef.current?.({
      id: promptRequest.id,
      ok: false,
      error: '无法连接 DSH 原生对话',
    });
  }, [failed, promptRequest]);

  useEffect(() => {
    if (!ready || !promptRequest || sentPromptId.current === promptRequest.id) return;
    sentPromptId.current = promptRequest.id;
    window.parent.postMessage({
      type: 'vulninsight:submit-prompt',
      projectId,
      versionId,
      requestId: ready,
      promptId: promptRequest.id,
      prompt: promptRequest.prompt,
      purpose: promptRequest.purpose,
    }, origin);
  }, [ready, promptRequest, projectId, versionId, origin]);

  useEffect(() => {
    const detail = anchor.current?.parentElement;
    if (!ready || !detail) return;
    // The iframe needs its full height for project dialogs. Otherwise keep
    // just the project controls visible above the host's native conversation.
    const layout = () => {
      const height = dialogOpen || !active ? 0 : Math.ceil(detail.getBoundingClientRect().bottom);
      window.parent.postMessage({ type: 'vulninsight:chat-layout', projectId, requestId: ready, height }, origin);
    };
    const observer = new ResizeObserver(layout);
    observer.observe(detail);
    layout();
    return () => observer.disconnect();
  }, [ready, projectId, dialogOpen, origin, active]);

  if (ready) return <div ref={anchor} hidden data-chat-ready={active ? '' : undefined} />;
  if (!active) return <div ref={anchor} hidden />;
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
      {failed ? <>
        无法打开此项目的 DSH 对话
        <Button size="sm" variant="outline" onClick={() => setFailed(false)}>重试</Button>
      </> : <><Loader2 className="size-4 animate-spin" />正在打开项目对话…</>}
    </div>
  );
}

function ReleaseDialog({
  versionNumber,
  open,
  busy,
  patches,
  reports,
  managed,
  onClose,
  onSubmit,
}: {
  versionNumber: string;
  open: boolean;
  busy: boolean;
  patches: ArtifactFileDto[];
  reports: ArtifactFileDto[];
  managed: boolean;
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
      title="发布版本"
      description={`本次发布版本「${versionNumber}」。此版本的流程阶段将更新为「发布」，项目看板中的项目状态将更新为「补丁已发布」。`}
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
          <span className="mb-1 block text-xs font-medium text-muted-foreground">{managed ? '已验证的补丁' : '关联补丁产物（可选）'}</span>
          <Select value={patchFile} onChange={(event) => setPatchFile(event.target.value)}>
            {!managed && <option value="">不关联补丁</option>}
            {patches.map((file) => (
              <option key={file.name} value={file.name}>
                {file.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">{managed ? '第二次复扫报告' : '关联报告产物（可选）'}</span>
          <Select value={reportFile} onChange={(event) => setReportFile(event.target.value)}>
            {!managed && <option value="">不关联报告</option>}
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
