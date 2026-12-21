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
} from 'lucide-react';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/card';
import { Input, Select } from '../ui/input';
import {
  delayedProjectsCsv,
  downloadCsv,
  teamOf,
} from '../../lib/dashboard';
import type { ProjectDto } from '../../lib/types';
import { formatShortDateTime, todayUtcYmd } from '../../lib/utils';

type SortKey = 'name' | 'team' | 'owner' | 'planDueAt' | 'delayDays';
type SortDir = 'asc' | 'desc';

interface DelayedTableProps {
  projects: ProjectDto[];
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
      if (teamFilter && teamOf(project) !== teamFilter) return false;
      if (!keyword) return true;
      const haystack = [
        project.name,
        project.owner,
        teamOf(project),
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
  }, [projects, teamFilter, search, sortKey, sortDir]);

  useEffect(() => {
    setPage(1);
  }, [search, teamFilter, sortKey, sortDir]);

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

  const hasFilters = Boolean(search.trim() || teamFilter);
  const resetFilters = () => {
    setSearch('');
    onTeamFilterChange('');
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
    <div className="@container">
      <div className="mb-3 flex flex-col gap-2.5 @[640px]:flex-row @[640px]:items-center @[640px]:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="relative w-full @[460px]:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索项目、产品负责人、运维负责人…"
              className="h-8 pl-8 text-xs"
              aria-label="搜索延期项目"
            />
          </div>
          <Select
            value={teamFilter}
            onChange={(event) => onTeamFilterChange(event.target.value)}
            className="h-8 max-w-40 text-xs"
            aria-label="按产品负责人筛选"
          >
            <option value="">全部产品负责人</option>
            {teamFilter && !teams.includes(teamFilter) && <option value={teamFilter}>{teamFilter}</option>}
            {teams.map((team) => (
              <option key={team} value={team}>
                {team}
              </option>
            ))}
          </Select>
          {hasFilters && (
            <button type="button" onClick={resetFilters} className="text-xs text-primary hover:underline">
              清除筛选
            </button>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleExport}
          disabled={rows.length === 0}
          className="h-8 self-start @[640px]:self-auto"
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
          description="可以调整搜索关键词或产品负责人筛选后重试。"
          icon={<Inbox className="h-6 w-6" />}
        />
      ) : (
        <>
          <div className="mb-2 flex items-center gap-2 text-xs @[980px]:hidden">
            <Select aria-label="排序字段" value={sortKey} onChange={(event) => toggleSort(event.target.value as SortKey)}>
              <option value="delayDays">延期天数</option>
              <option value="planDueAt">计划完成</option>
              <option value="name">项目名称</option>
              <option value="team">产品负责人</option>
              <option value="owner">运维负责人</option>
            </Select>
            <Button variant="outline" size="sm" onClick={() => toggleSort(sortKey)}>
              {sortDir === 'desc' ? '降序' : '升序'}
            </Button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-sm @max-[980px]:block @max-[980px]:[&_tbody]:block @max-[980px]:[&_td]:p-0">
              <thead className="@max-[980px]:hidden bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  {renderSortHeader('name', '项目名称', 'min-w-[170px]')}
                  {renderSortHeader('team', '产品负责人')}
                  {renderSortHeader('owner', '运维负责人')}
                  {renderSortHeader('planDueAt', '计划完成')}
                  {renderSortHeader('delayDays', '延期天数')}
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
                      className="@max-[980px]:grid @max-[980px]:grid-cols-[minmax(0,1fr)_minmax(5rem,auto)] @max-[980px]:items-center @max-[980px]:gap-2 @max-[980px]:p-3 border-t first:border-t-0 border-border/70 transition-colors hover:bg-muted/30"
                    >
                      <td className="@max-[980px]:min-w-0 px-3 py-2.5 align-middle">
                        <button
                          type="button"
                          onClick={() => onSelectProject(project)}
                          className="max-w-full @[980px]:max-w-[220px] truncate text-left font-medium text-foreground hover:text-primary hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                          title={project.name}
                        >
                          {project.name}
                        </button>
                        <div className="mt-0.5 max-w-48 truncate text-[11px] text-muted-foreground">
                          {productLine || '—'}
                        </div>
                      </td>
                      <td className="max-w-32 truncate whitespace-nowrap px-3 py-2.5 text-[13px] text-muted-foreground">
                        {teamOf(project)}
                      </td>
                      <td className="max-w-32 truncate whitespace-nowrap px-3 py-2.5 text-[13px]">
                        {project.owner || '—'}
                      </td>
                      <td className="@max-[980px]:col-span-2 whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                        <span className="@[980px]:hidden">计划完成 </span>{project.planDueAt || '—'}
                      </td>
                      <td className="@max-[980px]:row-start-1 @max-[980px]:col-start-2 whitespace-nowrap px-3 py-2.5">
                        <span className="rounded-md bg-amber-500/10 px-2 py-1 text-xs font-medium tabular-nums text-amber-700 dark:text-amber-400">
                          延期 {project.delayDays} 天
                        </span>
                      </td>
                      <td className="@max-[980px]:truncate whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                        <span className="@[980px]:hidden">最近催办 </span>{formatShortDateTime(project.lastRemindedAt)}
                      </td>
                      <td className="@max-[980px]:row-start-4 @max-[980px]:col-start-2 whitespace-nowrap px-3 py-2.5 text-right">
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
