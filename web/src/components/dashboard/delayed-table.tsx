import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Inbox,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/card';
import { Input, Select } from '../ui/input';
import {
  LIFECYCLE_LABELS,
  delayedProjectsCsv,
  downloadCsv,
  teamOf,
} from '../../lib/dashboard';
import type { LifecycleStatus, ProjectDto } from '../../lib/types';
import { formatShortDateTime, todayUtcYmd } from '../../lib/utils';

type SortKey = 'name' | 'team' | 'owner' | 'planDueAt' | 'delayDays';
type SortDir = 'asc' | 'desc';

interface DelayedTableProps {
  projects: ProjectDto[];
  statusFilter: LifecycleStatus | null;
  onClearStatusFilter: () => void;
  teamFilter: string;
  onTeamFilterChange: (team: string) => void;
  remindingIds: Set<string>;
  onRemind: (project: ProjectDto) => void;
  onSelectProject: (project: ProjectDto) => void;
}

const PAGE_SIZE = 10;

const SORT_ICONS = {
  asc: ArrowUp,
  desc: ArrowDown,
  none: ArrowUpDown,
} as const;

export function DelayedTable({
  projects,
  statusFilter,
  onClearStatusFilter,
  teamFilter,
  onTeamFilterChange,
  remindingIds,
  onRemind,
  onSelectProject,
}: DelayedTableProps) {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('delayDays');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [page, setPage] = useState(1);

  const teams = useMemo(
    () =>
      [...new Set(projects.map((project) => teamOf(project)))].sort((a, b) =>
        a.localeCompare(b, 'zh-CN'),
      ),
    [projects],
  );

  const rows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const filtered = projects.filter((project) => {
      if (statusFilter && project.lifecycleStatus !== statusFilter) return false;
      if (teamFilter && teamOf(project) !== teamFilter) return false;
      if (!keyword) return true;
      const haystack = [
        project.name,
        project.owner,
        teamOf(project),
        project.blockerReason,
        project.product,
        project.version,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(keyword);
    });

    const factor = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let result = 0;
      if (sortKey === 'delayDays') result = a.delayDays - b.delayDays;
      else if (sortKey === 'team') result = teamOf(a).localeCompare(teamOf(b), 'zh-CN');
      else if (sortKey === 'owner') result = (a.owner || '').localeCompare(b.owner || '', 'zh-CN');
      else if (sortKey === 'planDueAt') result = (a.planDueAt || '').localeCompare(b.planDueAt || '');
      else result = a.name.localeCompare(b.name, 'zh-CN');
      if (result === 0) result = a.name.localeCompare(b.name, 'zh-CN');
      return result * factor;
    });
  }, [projects, statusFilter, teamFilter, search, sortKey, sortDir]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, teamFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'delayDays' ? 'desc' : 'asc');
    }
  };

  const handleExport = () => {
    downloadCsv(`延期项目_${todayUtcYmd()}.csv`, delayedProjectsCsv(rows));
  };

  const hasFilters = Boolean(search.trim() || teamFilter || statusFilter);
  const resetFilters = () => {
    setSearch('');
    onTeamFilterChange('');
    onClearStatusFilter();
  };

  const renderSortHeader = (key: SortKey, label: string, className?: string) => {
    const active = sortKey === key;
    const Icon = active ? SORT_ICONS[sortDir] : SORT_ICONS.none;
    return (
      <th
        scope="col"
        className={`px-3 py-2.5 text-left font-medium ${className ?? ''}`}
        aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
      >
        <button
          type="button"
          onClick={() => toggleSort(key)}
          className={`inline-flex items-center gap-1 rounded text-xs transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 ${
            active ? 'text-foreground' : ''
          }`}
        >
          {label}
          <Icon className={`h-3 w-3 ${active ? 'text-foreground' : 'text-muted-foreground/50'}`} />
        </button>
      </th>
    );
  };

  return (
    <div>
      <div className="mb-3 flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索项目、负责人、团队、阻塞原因…"
              className="h-8 pl-8 text-xs"
              aria-label="搜索延期项目"
            />
          </div>
          <Select
            value={teamFilter}
            onChange={(event) => onTeamFilterChange(event.target.value)}
            className="h-8 w-36 text-xs"
            aria-label="按团队筛选"
          >
            <option value="">全部团队</option>
            {teams.map((team) => (
              <option key={team} value={team}>
                {team}
              </option>
            ))}
          </Select>
          {statusFilter && (
            <button
              type="button"
              onClick={onClearStatusFilter}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/25 bg-primary/10 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              状态：{LIFECYCLE_LABELS[statusFilter]}
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleExport}
          disabled={rows.length === 0}
          className="h-8 self-start lg:self-auto"
        >
          <Download className="h-3.5 w-3.5" />
          导出 CSV
        </Button>
      </div>

      {projects.length === 0 ? (
        <EmptyState
          title="当前没有延期项目"
          description="所有在管项目都在计划节奏内。"
          icon={<Inbox className="h-6 w-6" />}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="没有匹配筛选条件的延期项目"
          description="可以调整搜索关键词、团队或清除状态筛选后重试。"
          icon={<Inbox className="h-6 w-6" />}
          action={
            hasFilters ? (
              <Button variant="outline" size="sm" onClick={resetFilters}>
                清除筛选
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[1040px] border-collapse text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  {renderSortHeader('name', '项目名称', 'min-w-[220px]')}
                  {renderSortHeader('team', '负责团队')}
                  {renderSortHeader('owner', '负责人')}
                  {renderSortHeader('planDueAt', '计划完成时间')}
                  {renderSortHeader('delayDays', '延期天数')}
                  <th scope="col" className="min-w-[200px] px-3 py-2.5 text-left font-medium">
                    阻塞原因
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-left font-medium">
                    最近催办
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((project) => {
                  const productLine = [project.product, project.version]
                    .filter(Boolean)
                    .join(' · ');
                  const reminding = remindingIds.has(project.id);
                  return (
                    <tr
                      key={project.id}
                      className="border-t border-border/70 transition-colors hover:bg-muted/30"
                    >
                      <td className="px-3 py-2.5 align-middle">
                        <button
                          type="button"
                          onClick={() => onSelectProject(project)}
                          className="max-w-[280px] truncate text-left font-medium text-foreground hover:text-primary hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                          title={project.name}
                        >
                          {project.name}
                        </button>
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {productLine || '—'}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[13px] text-muted-foreground">
                        {teamOf(project)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[13px]">
                        {project.owner || '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                        {project.planDueAt || '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className="font-mono text-xs font-medium tabular-nums text-amber-600 dark:text-amber-400">
                          延期 {project.delayDays} 天
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[13px] text-muted-foreground">
                        <span className="line-clamp-2 max-w-[260px]" title={project.blockerReason}>
                          {project.blockerReason || '—'}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                        {formatShortDateTime(project.lastRemindedAt)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          loading={reminding}
                          onClick={() => onRemind(project)}
                          className="h-7 px-2.5 text-xs"
                        >
                          {!reminding && <RotateCw className="h-3 w-3" />}
                          催办
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              共 {rows.length} 条 · 第 {currentPage} / {totalPages} 页
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={currentPage <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                上一页
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
              >
                下一页
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
