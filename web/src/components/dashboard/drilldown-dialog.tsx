import { Inbox } from 'lucide-react';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/card';
import { Dialog } from '../ui/dialog';
import { StatusBadge } from '../ui/badge';
import { teamOf } from '../../lib/dashboard';
import type { ProjectDto } from '../../lib/types';
import { formatNumber } from '../../lib/utils';

interface DrilldownDialogProps {
  open: boolean;
  title: string;
  description?: string;
  projects: ProjectDto[];
  onClose: () => void;
  onSelectProject: (project: ProjectDto) => void;
}

export function DrilldownDialog({
  open,
  title,
  description,
  projects,
  onClose,
  onSelectProject,
}: DrilldownDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      className="max-w-3xl"
      footer={
        <Button variant="outline" size="sm" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {projects.length === 0 ? (
        <EmptyState
          title="暂无符合条件的项目"
          description="试试调整筛选条件或刷新数据。"
          icon={<Inbox className="h-6 w-6" />}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  项目名称
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  产品负责人 / 运维负责人
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  状态
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  计划完成
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  延期
                </th>
              </tr>
            </thead>
            <tbody>
              {projects.map((project) => (
                <tr
                  key={project.id}
                  className="border-t border-border/70 transition-colors hover:bg-muted/30"
                >
                  <td className="px-3 py-2.5 align-middle">
                    <button
                      type="button"
                      onClick={() => onSelectProject(project)}
                      className="max-w-[240px] truncate text-left font-medium text-foreground hover:text-primary hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                      title={project.name}
                    >
                      {project.name}
                    </button>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {[project.product, project.version].filter(Boolean).join(' · ') || '—'}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-[13px] text-muted-foreground">
                    <div>{teamOf(project)}</div>
                    <div className="text-[11px]">{project.owner || '—'}</div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <StatusBadge status={project.lifecycleStatus} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                    {project.planDueAt || '—'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">
                    {project.lifecycleStatus === 'delayed' ? (
                      <span className="font-medium text-amber-600 dark:text-amber-400">
                        {formatNumber(project.delayDays)} 天
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
