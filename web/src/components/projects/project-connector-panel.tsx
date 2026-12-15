import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Play,
  Plug,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  ApiError,
  cancelConnectorJob,
  fetchConnectorJobs,
  fetchConnectors,
} from '../../lib/api';
import type {
  ConnectorDto,
  ConnectorJobDto,
  ConnectorJobStatus,
} from '../../lib/types';
import { formatDateTime, cn } from '../../lib/utils';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { ConnectorRunDialog } from '../connectors/connector-run-dialog';

const SEVERITY_ITEMS: Array<{ key: keyof ConnectorJobDto['severity']; label: string; className: string }> = [
  { key: 'critical', label: '严重', className: 'text-rose-600 dark:text-rose-400' },
  { key: 'high', label: '高危', className: 'text-orange-600 dark:text-orange-400' },
  { key: 'medium', label: '中危', className: 'text-amber-600 dark:text-amber-400' },
  { key: 'low', label: '低危', className: 'text-sky-600 dark:text-sky-400' },
  { key: 'info', label: '信息', className: 'text-slate-500 dark:text-slate-400' },
];

const STATUS_LABELS: Record<ConnectorJobStatus, string> = {
  queued: '排队中',
  running: '扫描中',
  succeeded: '已完成',
  failed: '失败',
  canceled: '已取消',
};

function JobStatusBadge({ status }: { status: ConnectorJobStatus }) {
  if (status === 'running' || status === 'queued') {
    return (
      <Badge tone="primary">
        <Loader2 className="h-3 w-3 animate-spin" />
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  if (status === 'succeeded') {
    return <Badge tone="success">{STATUS_LABELS[status]}</Badge>;
  }
  if (status === 'failed') {
    return <Badge tone="danger">{STATUS_LABELS[status]}</Badge>;
  }
  return <Badge>{STATUS_LABELS[status]}</Badge>;
}

function isActiveStatus(status: ConnectorJobStatus): boolean {
  return status === 'queued' || status === 'running';
}

function jobTarget(job: ConnectorJobDto): string {
  const preferred = job.inputs.target || job.inputs.repository;
  if (preferred) return preferred;
  const values = Object.values(job.inputs).filter(Boolean);
  return values[0] ?? '—';
}

interface ProjectConnectorPanelProps {
  projectId: string;
  projectName: string;
  jobs: ConnectorJobDto[];
  onRefresh?: () => void | Promise<void>;
}

export function ProjectConnectorPanel({
  projectId,
  projectName,
  jobs,
  onRefresh,
}: ProjectConnectorPanelProps) {
  const [connectors, setConnectors] = useState<ConnectorDto[]>([]);
  const [connectorsError, setConnectorsError] = useState<string | null>(null);
  const [connectorsLoading, setConnectorsLoading] = useState(true);
  const [jobList, setJobList] = useState<ConnectorJobDto[]>(jobs);
  const [runOpen, setRunOpen] = useState(false);
  const [runSlug, setRunSlug] = useState<string | undefined>(undefined);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    setJobList(jobs);
  }, [jobs]);

  const loadConnectors = useCallback(async () => {
    setConnectorsLoading(true);
    try {
      const result = await fetchConnectors();
      setConnectors(result.connectors);
      setConnectorsError(null);
    } catch (err) {
      setConnectorsError(err instanceof ApiError ? err.message : '加载连接器失败');
    } finally {
      setConnectorsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConnectors();
  }, [loadConnectors]);

  const hasActive = jobList.some((job) => isActiveStatus(job.status));

  useEffect(() => {
    if (!hasActive) return;
    let alive = true;
    const poll = async () => {
      try {
        const next = await fetchConnectorJobs(projectId);
        if (!alive) return;
        setJobList(next);
        if (!next.some((job) => isActiveStatus(job.status))) {
          void onRefreshRef.current?.();
        }
      } catch {
        // transient polling failure; next tick retries
      }
    };
    const timer = window.setInterval(() => void poll(), 2500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [hasActive, projectId]);

  const openRun = (slug?: string) => {
    setActionError(null);
    setRunSlug(slug);
    setRunOpen(true);
  };

  const handleStarted = (job: ConnectorJobDto, connector: ConnectorDto) => {
    setJobList((current) => [job, ...current.filter((item) => item.id !== job.id)]);
    setNotice(
      `已发起 ${connector.name} 扫描（${job.profileName || '默认配置'}），任务完成后将自动生成扫描记录与报告。`,
    );
    void onRefreshRef.current?.();
  };

  const handleCancel = async (job: ConnectorJobDto) => {
    if (cancelingId) return;
    setCancelingId(job.id);
    setActionError(null);
    try {
      const updated = await cancelConnectorJob(job.id);
      setJobList((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      void onRefreshRef.current?.();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '取消任务失败');
    } finally {
      setCancelingId(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-foreground">
            <Plug className="h-4 w-4 text-muted-foreground" />
            连接器扫描
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            通过 oasm-connectors 运行 Nessus / Trivy，完成后自动写入扫描记录与报告产物。
          </p>
        </div>
        <div className="flex flex-wrap shrink-0 items-center gap-2">
          {connectors.map((connector) => (
            <Button
              key={connector.slug}
              size="sm"
              variant="outline"
              onClick={() => openRun(connector.slug)}
            >
              <Play className="h-3.5 w-3.5" />
              {connector.name} 扫描
            </Button>
          ))}
          <Button
            size="iconSm"
            variant="ghost"
            aria-label="刷新连接器任务"
            title="刷新连接器任务"
            onClick={() => {
              void loadConnectors();
              void fetchConnectorJobs(projectId)
                .then((next) => setJobList(next))
                .catch(() => undefined);
              void onRefreshRef.current?.();
            }}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', connectorsLoading && 'animate-spin')} />
          </Button>
        </div>
      </div>

      <div className="space-y-3 px-5 pb-5">
        {connectorsError && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">无法加载连接器：{connectorsError}</span>
            <button
              type="button"
              onClick={() => void loadConnectors()}
              className="shrink-0 font-medium underline underline-offset-2"
            >
              重试
            </button>
          </div>
        )}

        {notice && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{notice}</span>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setNotice(null)}
              className="shrink-0 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {actionError && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        {jobList.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center">
            <p className="text-xs text-muted-foreground">
              {connectorsLoading
                ? '正在加载连接器…'
                : '还没有连接器扫描任务。选择上方连接器即可发起 Nessus 或 Trivy 扫描。'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border/70 rounded-lg border border-border">
            {jobList.map((job) => {
              const connectorName =
                connectors.find((item) => item.slug === job.connectorSlug)?.name ?? job.connectorSlug;
              const active = isActiveStatus(job.status);
              const totalFindings = job.findingsCount;
              return (
                <div key={job.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-medium">{connectorName} 扫描</span>
                        <JobStatusBadge status={job.status} />
                        <span className="text-[11px] text-muted-foreground">
                          配置：{job.profileName || '—'}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span className="truncate" title={jobTarget(job)}>
                          目标：{jobTarget(job)}
                        </span>
                        <span>创建：{formatDateTime(job.createdAt)}</span>
                        {job.finishedAt && <span>完成：{formatDateTime(job.finishedAt)}</span>}
                        {job.reportFile && (
                          <span className="font-mono text-[11px]">报告：{job.reportFile}</span>
                        )}
                      </div>
                    </div>
                    {active && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        loading={cancelingId === job.id}
                        onClick={() => void handleCancel(job)}
                      >
                        取消任务
                      </Button>
                    )}
                  </div>
                  {job.status === 'succeeded' && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                      <span className="font-medium text-foreground/80">
                        发现 {totalFindings} 项风险
                      </span>
                      {SEVERITY_ITEMS.map((item) =>
                        job.severity[item.key] > 0 ? (
                          <span key={item.key} className={item.className}>
                            {item.label} {job.severity[item.key]}
                          </span>
                        ) : null,
                      )}
                    </div>
                  )}
                  {job.status === 'failed' && job.error && (
                    <p className="mt-1.5 break-words text-[11px] text-destructive">{job.error}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConnectorRunDialog
        open={runOpen}
        connectors={connectors}
        initialConnectorSlug={runSlug}
        initialProjectId={projectId}
        initialProjectName={projectName}
        lockProject
        onClose={() => setRunOpen(false)}
        onStarted={handleStarted}
      />
    </section>
  );
}
