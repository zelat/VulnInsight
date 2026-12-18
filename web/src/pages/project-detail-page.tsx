import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  deleteArtifact,
  deleteProductVersion,
  fetchArtifactBlob,
  fetchProjectDetail,
  fetchProjectSessions,
  releaseProject,
  removePatchLink,
  selectProjectAiVersion,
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
} from '../lib/types';
import { cn } from '../lib/utils';
import { navigate } from '../hooks/useHashRoute';
import { Button } from '../components/ui/button';
import { StatusBadge } from '../components/ui/badge';
import { Dialog } from '../components/ui/dialog';
import { Select, Textarea } from '../components/ui/input';
import { ProjectFormDialog } from '../components/projects/project-form-dialog';
import { ProductVersionDialog, ProductVersions, VersionWorkflow } from '../components/projects/product-versions';
import { ProjectOverview } from '../components/projects/project-overview';
import { ProjectAiPanel } from '../components/projects/project-ai-panel';
import { DeliveryList } from '../components/projects/delivery-list';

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
    { name: 'AI 协作', icon: MessagesSquare },
  ] as const;
  const [section, setSection] = useState<(typeof sections)[number]['name']>('项目概览');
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
  const [preview, setPreview] = useState<{ name: string; html: string } | null>(null);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseBusy, setReleaseBusy] = useState(false);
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
          setPreview(null);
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

  const reloadSessions = useCallback(async () => {
    try {
      const sessions = await fetchProjectSessions(projectId);
      setDetail((current) => (current ? { ...current, sessions } : current));
    } catch {
      // sessions refresh is best-effort; chat itself already showed the result
    }
  }, [projectId]);

  const project = detail?.project;
  const versionId = detail?.selectedVersionId ?? '';
  const selectedVersion = detail?.productVersions.find(v => v.id === versionId);
  const versionBusy = refreshing || Boolean(stageBusy || releaseBusy || confirmBusy);

  useEffect(() => {
    if (section !== '版本列表' || loading || versionBusy || versionDialog || confirm || releaseOpen) return;
    const refreshFiles = () => void load(true);
    window.addEventListener('focus', refreshFiles);
    return () => window.removeEventListener('focus', refreshFiles);
  }, [section, loading, versionBusy, versionDialog, confirm, releaseOpen, load]);

  const selectVersion = (id: string) => {
    setNotice(null);
    void load(true, id);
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

  const openArtifact = async (kind: 'report' | 'patch', name: string) => {
    setNotice(null);
    try {
      const { blob, contentType } = await fetchArtifactBlob(projectId, versionId, kind, name, true);
      if (kind === 'report' && /\.html?$/i.test(name)) {
        const html = await blob.text();
        if (selectedId.current === versionId) setPreview({ name, html });
        return;
      }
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
      const { blob } = await fetchArtifactBlob(projectId, versionId, kind, name, false);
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

  const requestDeleteArtifact = (kind: 'report' | 'patch', file: ArtifactFileDto) => {
    setConfirm({
      title: `删除${kind === 'report' ? '报告' : '补丁'}文件`,
      description: kind === 'report'
        ? `将删除「${file.name}」及其扫描记录和关联，保留补丁文件。`
        : `将删除「${file.name}」及其与所有报告的关联，保留报告文件。`,
      confirmLabel: '确认删除',
      onConfirm: async () => {
        await deleteArtifact(projectId, versionId, kind, file.name);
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
        await removePatchLink(projectId, versionId, linkId);
        await load(true);
        setNotice({ kind: 'success', text: '已移除补丁关联' });
      },
    });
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

  const versionManager = {
    versions: detail.productVersions,
    selectedId: versionId,
    busy: versionBusy,
    onSelect: selectVersion,
    onEdit: setVersionDialog,
    onDelete: requestDeleteVersion,
  };
  const flow = detail.patchWorkflow;
  const reports = detail.artifacts.reports;
  const patches = detail.artifacts.patches;

  return (
    <div className="@container space-y-3">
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
        <div className="flex min-w-0 items-center justify-between gap-2 @min-[760px]:pb-1">
          {versionId ? (
            <label className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">当前版本</span>
              <select aria-label="当前版本" value={versionId} disabled={versionBusy}
                className="h-8 min-w-0 max-w-40 truncate rounded-lg border border-input bg-card px-2 text-[13px] font-medium focus-visible:outline-primary"
                onChange={event => selectVersion(event.target.value)}>
                {detail.productVersions.map(item => <option key={item.id} value={item.id}>{item.number}</option>)}
              </select>
            </label>
          ) : <span className="text-xs text-muted-foreground">尚未创建版本</span>}
          <Button size="sm" variant={versionId ? 'outline' : 'default'} disabled={versionBusy}
            onClick={() => setVersionDialog('new')}>
            <Plus className="size-3.5" />新建版本
          </Button>
        </div>
      </div>

      {section === '项目概览' && (
        <ProjectOverview project={project} versionManager={versionManager}
          onEditEnvironment={() => setEditing('environment')} />
      )}

      {section === '版本列表' && (
        <div className="space-y-3">
          <ProductVersions {...versionManager} />
          {selectedVersion && (
            <>
              <VersionWorkflow version={selectedVersion} busy={versionBusy || Boolean(flow)} stageBusy={stageBusy}
                onStageChange={stage => void handleStageChange(stage)} />
              {flow && selectedVersion.pipelineStage !== 'release' && (
                <p className="text-sm text-muted-foreground" role="status">{flow.message}</p>
              )}
              <div inert={refreshing}>
                <DeliveryList
                  key={versionId}
                  detail={detail}
                  version={selectedVersion}
                  busy={versionBusy}
                  refresh={() => load(true)}
                  onOpen={file => void openArtifact(file.kind, file.name)}
                  onDownload={file => void downloadArtifact(file.kind, file.name)}
                  onDelete={file => requestDeleteArtifact(file.kind, file)}
                  onUnlink={link => requestRemoveLink(link.id, link.patchFile, link.reportFile)}
                />
              </div>
            </>
          )}
        </div>
      )}

      {nativeChat ? (
        section === 'AI 协作' && !refreshing && (
          <WorkbenchChat projectId={projectId} versionId={versionId}
            dialogOpen={Boolean(versionDialog || editing || releaseOpen || confirm)} />
        )
      ) : (
        <div hidden={section !== 'AI 协作'} className="space-y-3">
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

      {preview && (
        <Dialog open title={preview.name} onClose={() => setPreview(null)} className="max-w-[1400px] max-h-[95vh]">
          <iframe className="h-[78vh] w-full border-0" sandbox="allow-scripts" referrerPolicy="no-referrer"
            title="漏洞分析报告预览" srcDoc={preview.html} />
        </Dialog>
      )}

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
    </div>
  );
}

function WorkbenchChat({ projectId, versionId, dialogOpen }: {
  projectId: string;
  versionId: string;
  dialogOpen: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState<string | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const host = new URL(window.location.origin);
  host.port = new URLSearchParams(window.location.search).get('hostPort') || '3080';
  const origin = host.origin;

  useEffect(() => {
    if (failed) return;
    const requestId = crypto.randomUUID();
    const request = new AbortController();
    const timeout = window.setTimeout(() => setFailed(true), 15000);
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== window.parent ||
          event.data?.projectId !== projectId || event.data.requestId !== requestId) return;
      if (event.data.type === 'vulninsight:chat-ready') {
        window.clearTimeout(timeout);
        setReady(requestId);
      } else if (event.data.type === 'vulninsight:chat-error') {
        setFailed(true);
      }
    };
    window.addEventListener('message', onMessage);
    selectProjectAiVersion(projectId, versionId, request.signal).then(() => {
      if (!request.signal.aborted) {
        window.parent.postMessage({ type: 'vulninsight:open-chat', projectId, requestId }, origin);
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
  }, [projectId, versionId, origin, failed]);

  useEffect(() => {
    const detail = anchor.current?.parentElement;
    if (!ready || !detail) return;
    // The iframe needs its full height for project dialogs. Otherwise keep
    // just the project controls visible above the host's native conversation.
    const layout = () => {
      const height = dialogOpen ? 0 : Math.ceil(detail.getBoundingClientRect().bottom);
      window.parent.postMessage({ type: 'vulninsight:chat-layout', projectId, requestId: ready, height }, origin);
    };
    const observer = new ResizeObserver(layout);
    observer.observe(detail);
    layout();
    return () => observer.disconnect();
  }, [ready, projectId, dialogOpen, origin]);

  if (ready) return <div ref={anchor} hidden data-chat-ready />;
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
