import { RotateCw } from 'lucide-react';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { StatusBadge } from '../ui/badge';
import { teamOf } from '../../lib/dashboard';
import type { ProjectDto } from '../../lib/types';
import { formatDateTime, formatNumber } from '../../lib/utils';

interface ProjectDetailDialogProps {
  project: ProjectDto | null;
  reminding: boolean;
  onClose: () => void;
  onRemind: (project: ProjectDto) => void;
}

export function ProjectDetailDialog({
  project,
  reminding,
  onClose,
  onRemind,
}: ProjectDetailDialogProps) {
  return (
    <Dialog
      open={Boolean(project)}
      onClose={onClose}
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate">{project?.name ?? ''}</span>
          {project && <StatusBadge status={project.lifecycleStatus} />}
        </span>
      }
      description={
        project
          ? [project.product, project.version].filter(Boolean).join(' · ') || '项目详情'
          : undefined
      }
      footer={
        project ? (
          <>
            <Button variant="outline" size="sm" onClick={onClose}>
              关闭
            </Button>
            <Button
              size="sm"
              loading={reminding}
              onClick={() => onRemind(project)}
            >
              {!reminding && <RotateCw className="h-3.5 w-3.5" />}
              催办负责人
            </Button>
          </>
        ) : undefined
      }
    >
      {project && (
        <div className="space-y-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            <DetailItem label="负责团队" value={teamOf(project)} />
            <DetailItem label="负责人" value={project.owner || '—'} />
            <DetailItem label="计划完成时间" value={project.planDueAt || '—'} mono />
            <DetailItem
              label="当前延期"
              value={
                project.lifecycleStatus === 'delayed'
                  ? `延期 ${formatNumber(project.delayDays)} 天`
                  : '未延期'
              }
              accent={project.lifecycleStatus === 'delayed'}
            />
            <DetailItem
              label="待处理任务"
              value={`${formatNumber(project.pendingTasks)} 项`}
              mono
            />
            <DetailItem label="最近催办" value={formatDateTime(project.lastRemindedAt)} mono />
            <DetailItem label="创建时间" value={formatDateTime(project.createdAt)} mono />
            <DetailItem label="最近更新" value={formatDateTime(project.updatedAt)} mono />
          </dl>

          <div>
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">阻塞原因</div>
            <div className="whitespace-pre-wrap rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-sm leading-relaxed text-foreground">
              {project.blockerReason || '暂未填写阻塞原因'}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function DetailItem({
  label,
  value,
  mono,
  accent,
}: {
  label: string;
  value: string;
  mono?: boolean;
  accent?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd
        className={`mt-0.5 truncate text-[13px] text-foreground ${mono ? 'font-mono tabular-nums' : ''} ${
          accent ? 'font-medium text-amber-600 dark:text-amber-400' : ''
        }`}
        title={value}
      >
        {value}
      </dd>
    </div>
  );
}
