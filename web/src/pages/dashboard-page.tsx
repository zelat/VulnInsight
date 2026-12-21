import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { useDashboard } from '../hooks/useDashboard';
import {
  ApiError,
  remindProject,
} from '../lib/api';
import {
  LIFECYCLE_LABELS,
  projectsCreatedOn,
  projectsForKpi,
  projectsForStatus,
  projectsForTeam,
} from '../lib/dashboard';
import type { LifecycleStatus, ProjectDto } from '../lib/types';
import { formatPercent, formatTime } from '../lib/utils';
import { Button } from '../components/ui/button';
import { SectionCard } from '../components/ui/card';
import { KpiCards, type KpiKey } from '../components/dashboard/kpi-cards';
import { StatusDonut } from '../components/dashboard/status-donut';
import { TrendChart } from '../components/dashboard/trend-chart';
import { TeamBarChart } from '../components/dashboard/team-bar-chart';
import { DelayedTable } from '../components/dashboard/delayed-table';
import { DrilldownDialog } from '../components/dashboard/drilldown-dialog';
import { ProjectDetailDialog } from '../components/dashboard/project-detail-dialog';

interface DrilldownState {
  title: string;
  description?: string;
  projects: ProjectDto[];
}

interface ToastState {
  tone: 'success' | 'error';
  message: string;
}

const KPI_META: Record<KpiKey, { label: string; description: string }> = {
  total: { label: '全部项目', description: '全量项目明细' },
  inProgress: { label: '在管项目', description: '包括进行中和已延期的项目' },
  todayPending: { label: '今日待处理项目', description: '已延期或计划完成日期为今日的在管项目' },
  dueSoon: { label: '即将到期项目', description: '从今天到 7 天后到期的在管项目' },
};

export function DashboardPage() {
  const [range, setRange] = useState<30 | 90>(30);
  const { snapshot, initialLoading, syncing, error, lastSync, refresh, reload, mutate } =
    useDashboard(range);

  const [teamFilter, setTeamFilter] = useState('');
  const [drilldown, setDrilldown] = useState<DrilldownState | null>(null);
  const [detailProject, setDetailProject] = useState<ProjectDto | null>(null);
  const [remindingIds, setRemindingIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);

  const todayUtc = useMemo(
    () => (snapshot ? snapshot.generatedAt.slice(0, 10) : new Date().toISOString().slice(0, 10)),
    [snapshot],
  );

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const showToast = useCallback((tone: ToastState['tone'], message: string) => {
    setToast({ tone, message });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const handleKpiSelect = (key: KpiKey) => {
    if (!snapshot) return;
    const meta = KPI_META[key];
    const projects = projectsForKpi(snapshot, key, todayUtc);
    setDrilldown({
      title: meta.label,
      description: `共 ${projects.length} 个项目 · ${meta.description}`,
      projects,
    });
  };

  const handleStatusClick = (status: LifecycleStatus) => {
    if (!snapshot) return;
    const item = snapshot.statusDistribution.find((entry) => entry.status === status);
    setDrilldown({
      title: `${LIFECYCLE_LABELS[status]}项目`,
      description: `共 ${item?.count ?? 0} 个项目 · 占比 ${formatPercent(item?.ratio ?? 0)}`,
      projects: projectsForStatus(snapshot, status),
    });
  };

  const handleSelectTeam = (team: string) => {
    if (!snapshot) return;
    setTeamFilter(team);
    const projects = projectsForTeam(snapshot, team);
    setDrilldown({
      title: `${team} · 项目明细`,
      description: `共 ${projects.length} 个项目 · 已同步筛选延期项目明细表`,
      projects,
    });
  };

  const handleTrendDay = (date: string) => {
    if (!snapshot) return;
    const projects = projectsCreatedOn(snapshot, date);
    setDrilldown({
      title: `${date} 新增项目`,
      description: `共 ${projects.length} 个当日新增项目 · 点击项目可查看详情`,
      projects,
    });
  };

  const handleRemind = async (project: ProjectDto) => {
    if (remindingIds.has(project.id)) return;
    setRemindingIds((current) => new Set(current).add(project.id));
    try {
      const updated = await remindProject(project.id);
      mutate((current) => ({
        ...current,
        projects: current.projects.map((item) =>
          item.id === updated.id ? { ...item, ...updated } : item,
        ),
        delayedProjects: current.delayedProjects.map((item) =>
          item.id === updated.id ? { ...item, ...updated } : item,
        ),
      }));
      setDetailProject((current) =>
        current && current.id === updated.id ? { ...current, ...updated } : current,
      );
      showToast('success', `已催办「${project.name}」`);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : '催办失败，请稍后重试';
      showToast('error', message);
    } finally {
      setRemindingIds((current) => {
        const next = new Set(current);
        next.delete(project.id);
        return next;
      });
    }
  };

  if (initialLoading && !snapshot) {
    return <DashboardSkeleton />;
  }

  if (!snapshot) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <AlertCircle className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-semibold">看板数据加载失败</h2>
          <p className="mt-1 text-sm text-muted-foreground">{error || '请稍后重试'}</p>
        </div>
        <Button variant="outline" size="sm" onClick={reload}>
          重新加载
        </Button>
      </div>
    );
  }

  const longestDelay = snapshot.delayedProjects.reduce((max, p) => Math.max(max, p.delayDays), 0);
  const unreminded = snapshot.delayedProjects.filter((p) => !p.lastRemindedAt).length;

  return (
    <div className="@container mx-auto max-w-[1680px] space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Dashboard</h1>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
            <span className={`size-2 rounded-full ${error ? 'bg-destructive' : 'bg-emerald-500'}`} />
            {error ? '同步异常' : '每 5 秒同步'}
            {lastSync && ` · 上次更新 ${formatTime(lastSync)}`}
          </span>
          <Button variant="outline" size="sm" onClick={refresh} loading={syncing}>
            {!syncing && <RefreshCw className="h-3.5 w-3.5" />}
            立即刷新
          </Button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5" />
            数据同步失败：{error}
          </span>
          <button
            type="button"
            onClick={reload}
            className="font-medium underline underline-offset-2 hover:opacity-80"
          >
            重试
          </button>
        </div>
      )}

      <KpiCards overview={snapshot.overview} delayed={snapshot.delayedTotal} onSelect={handleKpiSelect} />

      <div className="grid gap-3 @[710px]:grid-cols-[minmax(240px,1fr)_1.8fr] @[1060px]:grid-cols-[1fr_1.85fr_1.15fr]">
        <StatusDonut
          items={snapshot.statusDistribution}
          total={snapshot.overview.total}
          onStatusClick={handleStatusClick}
        />
        <TrendChart
          points={snapshot.trend}
          rangeDays={range}
          onRangeChange={setRange}
          onDrillDay={handleTrendDay}
        />
        <TeamBarChart teams={snapshot.teamLoad} onSelectTeam={handleSelectTeam} />
      </div>

      <SectionCard
        title="延期项目明细"
        action={snapshot.delayedTotal > 0 && (
          <div className="flex gap-3 text-xs text-muted-foreground">
            <span>共 <strong className="text-foreground">{snapshot.delayedTotal}</strong> 个</span>
            <span>最长延期 <strong className="text-amber-600 dark:text-amber-400">{longestDelay} 天</strong></span>
            <span>未催办 <strong className="text-foreground">{unreminded}</strong> 个</span>
          </div>
        )}
      >
        <DelayedTable
          projects={snapshot.delayedProjects}
          teamFilter={teamFilter}
          onTeamFilterChange={setTeamFilter}
          remindingIds={remindingIds}
          onRemind={(project) => void handleRemind(project)}
          onSelectProject={setDetailProject}
        />
      </SectionCard>

      <DrilldownDialog
        open={Boolean(drilldown)}
        title={drilldown?.title ?? ''}
        description={drilldown?.description}
        projects={drilldown?.projects ?? []}
        onClose={() => setDrilldown(null)}
        onSelectProject={(project) => setDetailProject(project)}
      />

      <ProjectDetailDialog
        project={detailProject}
        reminding={detailProject ? remindingIds.has(detailProject.id) : false}
        onClose={() => setDetailProject(null)}
        onRemind={(project) => void handleRemind(project)}
      />

      {toast && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-6 left-1/2 z-[80] -translate-x-1/2"
        >
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm text-card-foreground shadow-lg">
            {toast.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            ) : (
              <AlertCircle className="h-4 w-4 text-destructive" />
            )}
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="@container mx-auto max-w-[1680px] space-y-4" aria-busy="true" aria-label="正在加载看板数据">
      <div className="space-y-2">
        <div className="h-7 w-48 animate-pulse rounded-md bg-muted" />
        <div className="h-4 w-48 animate-pulse rounded-md bg-muted/70" />
      </div>
      <div className="grid grid-cols-2 gap-3 @[710px]:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className="h-[108px] animate-pulse rounded-xl border border-border bg-card"
          />
        ))}
      </div>
      <div className="grid gap-3 @[710px]:grid-cols-[minmax(240px,1fr)_1.8fr] @[1060px]:grid-cols-[1fr_1.85fr_1.15fr]">
        <div className="h-[350px] animate-pulse rounded-xl border border-border bg-card" />
        <div className="h-[350px] animate-pulse rounded-xl border border-border bg-card" />
        <div className="h-[350px] animate-pulse rounded-xl border border-border bg-card @[710px]:col-span-2 @[1060px]:col-span-1" />
      </div>
      <div className="h-[360px] animate-pulse rounded-xl border border-border bg-card" />
    </div>
  );
}
