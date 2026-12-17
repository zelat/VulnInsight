import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { ApiError, deleteProject, fetchProjects } from '../lib/api';
import {
  PIPELINE_STAGES,
  PIPELINE_STAGE_LABELS,
  projectStatusLabel,
  stageIndex,
} from '../lib/projects';
import type { OwnerProjectDto, UserDto } from '../lib/types';
import { formatNumber, cn } from '../lib/utils';
import { navigate } from '../hooks/useHashRoute';
import { Button } from '../components/ui/button';
import { EmptyState } from '../components/ui/card';
import { StatusBadge } from '../components/ui/badge';
import { Input } from '../components/ui/input';
import { Dialog } from '../components/ui/dialog';
import { ProjectFormDialog } from '../components/projects/project-form-dialog';

interface ProjectsPageProps {
  user: UserDto;
}

export function ProjectsPage({ user }: ProjectsPageProps) {
  const [projects, setProjects] = useState<OwnerProjectDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<OwnerProjectDto | null>(null);
  const [deleting, setDeleting] = useState<OwnerProjectDto | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const next = await fetchProjects();
      setProjects(next);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载项目列表失败');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return projects;
    return projects.filter((project) =>
      [
        project.name,
        project.product,
        ...(project.versionNumbers ?? [project.version]),
        project.team,
        project.owner,
        project.blockerReason,
        project.description,
      ]
        .join(' ')
        .toLowerCase()
        .includes(keyword),
    );
  }, [projects, query]);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (project: OwnerProjectDto) => {
    setEditing(project);
    setFormOpen(true);
  };

  const handleSaved = async (saved: OwnerProjectDto) => {
    setFormOpen(false);
    setEditing(null);
    setProjects((current) => {
      const exists = current.some((item) => item.id === saved.id);
      return exists
        ? current.map((item) => (item.id === saved.id ? saved : item))
        : [saved, ...current];
    });
    await load(true);
  };

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteProject(deleting.id);
      setProjects((current) => current.filter((item) => item.id !== deleting.id));
      setDeleting(null);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : '删除项目失败');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">项目管理</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {user.username} 的项目工作台 · 共 {formatNumber(projects.length)} 个项目
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索项目名称、产品、团队、负责人…"
            className="pl-9"
            aria-label="搜索项目"
          />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load(true)}
            disabled={refreshing || loading}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            {refreshing ? '刷新中…' : '刷新'}
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            新建项目
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">加载项目列表失败</div>
            <div className="mt-0.5 opacity-90">{error}</div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="shrink-0 font-medium underline underline-offset-2"
          >
            重试
          </button>
        </div>
      )}

      {loading ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="h-10 border-b border-border/70 bg-muted/50" />
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="h-14 animate-pulse border-b border-border/60 bg-card last:border-b-0"
            />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-5">
          <EmptyState
            title="还没有项目"
            description="创建第一个项目后，即可在项目工作区中使用 AI 协作推进漏洞扫描、补丁制作与验证发布。"
            action={
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" />
                新建项目
              </Button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-5">
          <EmptyState
            title="没有匹配的项目"
            description={`没有找到与「${query.trim()}」相关的项目，尝试更换关键字。`}
            action={
              <Button size="sm" variant="outline" onClick={() => setQuery('')}>
                清除搜索
              </Button>
            }
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[880px] border-collapse text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="min-w-[220px] px-4 py-2.5 text-left font-medium">
                  项目
                </th>
                <th scope="col" className="px-4 py-2.5 text-left font-medium">
                  状态
                </th>
                <th scope="col" className="min-w-[170px] px-4 py-2.5 text-left font-medium">
                  流程阶段
                </th>
                <th scope="col" className="px-4 py-2.5 text-left font-medium">
                  负责团队 / 负责人
                </th>
                <th scope="col" className="px-4 py-2.5 text-left font-medium">
                  计划完成
                </th>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  onOpen={() => navigate(`#/projects/${encodeURIComponent(project.id)}`)}
                  onEdit={() => openEdit(project)}
                  onDelete={() => {
                    setDeleteError(null);
                    setDeleting(project);
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ProjectFormDialog
        open={formOpen}
        project={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSaved={handleSaved}
      />

      <Dialog
        open={Boolean(deleting)}
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        title="删除项目"
        description="删除后项目关联的扫描记录、产物文件、版本历史与 AI 会话将一并移除，且无法恢复。"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDeleting(null)}
              disabled={deleteBusy}
            >
              取消
            </Button>
            <Button
              size="sm"
              variant="destructive"
              loading={deleteBusy}
              onClick={() => void confirmDelete()}
            >
              确认删除
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p>
            确定删除项目「<span className="font-medium">{deleting?.name}</span>」吗？
          </p>
          {deleteError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{deleteError}</span>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}

function ProjectRow({
  project,
  onOpen,
  onEdit,
  onDelete,
}: {
  project: OwnerProjectDto;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const currentIndex = stageIndex(project.pipelineStage);
  const stageLabel = PIPELINE_STAGE_LABELS[project.pipelineStage] ?? project.pipelineStage;
  const numbers = project.versionNumbers ?? (project.version ? [project.version] : []);
  const productLine = [project.product, numbers[0], numbers.length > 1 && `共 ${numbers.length} 个版本`]
    .filter(Boolean).join(' · ');
  const delayed = project.lifecycleStatus === 'delayed';

  return (
    <tr className="border-t border-border/70 transition-colors hover:bg-muted/30">
      <td className="px-4 py-3 align-middle">
        <button
          type="button"
          onClick={onOpen}
          className="block max-w-[320px] truncate text-left font-medium text-foreground hover:text-primary hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          title={project.name}
        >
          {project.name}
        </button>
        <div className="mt-0.5 max-w-[320px] truncate text-[11px] text-muted-foreground" title={[project.product, ...numbers].filter(Boolean).join(' · ')}>
          {productLine || '未填写产品'}
        </div>
      </td>
      <td className="whitespace-nowrap px-4 py-3 align-middle">
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={project.lifecycleStatus} />
          <span className="text-[11px] text-muted-foreground">
            {projectStatusLabel(project.status)}
          </span>
        </div>
      </td>
      <td className="px-4 py-3 align-middle">
        <div className="flex w-[140px] items-center justify-between text-[12px] text-foreground/80">
          <span className="truncate" title={stageLabel}>
            {stageLabel}
          </span>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
            {currentIndex + 1}/{PIPELINE_STAGES.length}
          </span>
        </div>
        <div className="mt-1.5 flex w-[140px] gap-1" aria-hidden>
          {PIPELINE_STAGES.map((stage, index) => (
            <span
              key={stage.value}
              className={cn(
                'h-1.5 flex-1 rounded-full',
                index <= currentIndex ? 'bg-primary' : 'bg-muted',
              )}
            />
          ))}
        </div>
      </td>
      <td className="px-4 py-3 align-middle">
        <div className="max-w-[150px] truncate text-[13px] text-foreground">
          {project.team || '未分配'}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {project.owner || '—'}
        </div>
      </td>
      <td className="whitespace-nowrap px-4 py-3 align-middle">
        <div className="font-mono text-xs tabular-nums text-foreground/80">
          {project.planDueAt || '—'}
        </div>
        <div
          className={cn(
            'mt-0.5 text-[11px]',
            delayed ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
          )}
        >
          {delayed
            ? `延期 ${formatNumber(project.delayDays)} 天`
            : `待处理 ${formatNumber(project.pendingTasks)} 项`}
        </div>
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right align-middle">
        <div className="inline-flex items-center gap-1">
          <Button size="sm" variant="outline" onClick={onOpen} className="h-7 px-2.5 text-xs">
            详情
            <ArrowRight className="h-3 w-3" />
          </Button>
          <Button
            size="iconSm"
            variant="ghost"
            onClick={onEdit}
            aria-label="编辑项目"
            title="编辑项目"
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="iconSm"
            variant="ghost"
            onClick={onDelete}
            aria-label="删除项目"
            title="删除项目"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </td>
    </tr>
  );
}
