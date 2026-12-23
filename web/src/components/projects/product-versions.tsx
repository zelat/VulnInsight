import { useState, type FormEvent } from 'react';
import { Check, Loader2, Pause, Play, Workflow } from 'lucide-react';
import { ApiError, saveProductVersion } from '../../lib/api';
import { PIPELINE_STAGES, stageIndex } from '../../lib/projects';
import type { PipelineStage, ProductVersionDto, VersionWorkflowRunDto, VersionWorkflowStatus } from '../../lib/types';
import { cn, formatDateTime } from '../../lib/utils';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Input, Textarea } from '../ui/input';

export type VersionWorkflowAction = 'start' | 'pause' | 'resume';

const WORKFLOW_STATUS_LABELS: Record<VersionWorkflowStatus, string> = {
  idle: '未启动',
  running: '运行中',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败',
};

const WORKFLOW_STATUS_CLASSES: Record<VersionWorkflowStatus, string> = {
  idle: 'bg-muted text-muted-foreground',
  running: 'bg-primary/10 text-primary',
  paused: 'bg-amber-500/10 text-amber-700',
  completed: 'bg-emerald-500/10 text-emerald-700',
  failed: 'bg-destructive/10 text-destructive',
};

export function VersionWorkflow({ version, busy, stageBusy, onStageChange, workflow, workflowBusy = false,
  workflowAction = null, onWorkflowAction }: {
  version: ProductVersionDto;
  busy: boolean;
  stageBusy: PipelineStage | null;
  onStageChange: (stage: PipelineStage) => void;
  workflow?: VersionWorkflowRunDto;
  workflowBusy?: boolean;
  workflowAction?: VersionWorkflowAction | null;
  onWorkflowAction?: (action: VersionWorkflowAction) => void;
}) {
  const current = stageIndex(version.pipelineStage);
  const visibleStages = PIPELINE_STAGES.filter(stage => stage.value !== 'release');
  const status = workflow?.status ?? 'idle';
  const actionBusy = workflowBusy && workflowAction !== null;
  return (
    <Card className="p-4 @2xl:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Workflow className="size-[17px] text-primary" aria-hidden />漏洞处理流程 · {version.number}
          </h2>
          <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', WORKFLOW_STATUS_CLASSES[status])}>
            {WORKFLOW_STATUS_LABELS[status]}
          </span>
        </div>
        <span className="text-xs tabular-nums text-muted-foreground">
          <span className="hidden @md:inline">阶段更新于 </span>{formatDateTime(version.stageUpdatedAt)}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2"
        aria-label="漏洞处理流程操作区">
        {(status === 'idle' || status === 'completed' || status === 'failed') && (
          <Button size="sm" disabled={workflowBusy}
            loading={actionBusy && workflowAction === 'start'}
            onClick={() => onWorkflowAction?.('start')}>
            {!actionBusy && <Play className="size-3.5" aria-hidden />}启动
          </Button>
        )}
        {status === 'running' && (
          <>
            <Button size="sm" variant="outline" disabled={workflowBusy}
              loading={actionBusy && workflowAction === 'pause'}
              onClick={() => onWorkflowAction?.('pause')}>
              {!actionBusy && <Pause className="size-3.5" aria-hidden />}暂停
            </Button>
            <Button size="sm" variant="outline" disabled title="流程运行中，请先暂停">
              <Play className="size-3.5" aria-hidden />继续
            </Button>
          </>
        )}
        {status === 'paused' && (
          <Button size="sm" disabled={workflowBusy}
            loading={actionBusy && workflowAction === 'resume'}
            onClick={() => onWorkflowAction?.('resume')}>
            {!actionBusy && <Play className="size-3.5" aria-hidden />}继续
          </Button>
        )}
        {status === "idle" && <span className="text-xs text-muted-foreground">基于已有报告核对补丁和验证记录，不自动扫描或安装。</span>}
        {workflow?.message && (
          <span className="text-xs text-muted-foreground" role="status">{workflow.message}</span>
        )}
      </div>
      {workflow?.error && (
        <p role="alert" className="mt-2 text-xs text-destructive">{workflow.error}</p>
      )}
      <ol className="mt-4 -mx-2 grid grid-cols-3 gap-y-3 @sm:mx-0 @lg:grid-cols-6" aria-label="版本阶段">
        {visibleStages.map((stage, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li key={stage.value} className="relative min-w-0">
              {index > 0 && (
                <span aria-hidden className={cn(
                  'pointer-events-none absolute top-[15px] right-[calc(50%+22px)] h-0.5 w-[calc(100%-44px)]',
                  index === 3 && 'hidden @lg:block',
                  index <= current ? 'bg-primary/65' : 'bg-border',
                )} />
              )}
              <button
                type="button"
                className="group flex w-full flex-col items-center rounded-lg pb-1 text-center focus-visible:outline-primary enabled:hover:text-primary disabled:cursor-default"
                title={active ? stage.description : `切换到${stage.label} · ${stage.description}`}
                aria-current={active ? 'step' : undefined}
                aria-label={stage.label}
                disabled={busy || active}
                onClick={() => onStageChange(stage.value)}
              >
                <span className={cn(
                  'grid size-8 place-items-center rounded-full border text-[13px] font-semibold transition-colors',
                  !active && 'group-hover:border-primary group-hover:text-primary',
                  active ? 'border-primary bg-primary text-primary-foreground ring-4 ring-primary/15'
                    : done ? 'border-primary/15 bg-primary/10 text-primary'
                      : 'border-border bg-muted/60 text-muted-foreground',
                )}>
                  {stageBusy === stage.value ? <Loader2 className="size-4 animate-spin" />
                    : done ? <Check className="size-4" strokeWidth={2.5} /> : index + 1}
                </span>
                <span className={cn('mt-2.5 text-xs @md:text-sm', active ? 'font-semibold text-primary' : 'font-medium')}>
                  {stage.label}
                </span>
                <span className="mt-1 hidden text-xs text-muted-foreground @min-[760px]:block">
                  {stage.description}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

export function ProductVersionDialog({ projectId, version, onClose, onSaved }: {
  projectId: string;
  version?: ProductVersionDto;
  onClose: () => void;
  onSaved: (version: ProductVersionDto) => void;
}) {
  const [number, setNumber] = useState(version?.number ?? '');
  const [description, setDescription] = useState(version?.description ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!number.trim() || busy) return;
    setBusy(true);
    try {
      onSaved(await saveProductVersion(projectId, number.trim(), description.trim(), version?.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存版本失败');
      setBusy(false);
    }
  };

  return (
    <Dialog open title={version ? '编辑版本' : '新建版本'} className="max-w-md"
      description={version ? '修改版本号后，已有记录和文件仍归属此版本。' : '创建后自动切换至新版本，已有版本的文件会保留在原处。'}
      onClose={() => { if (!busy) onClose(); }}
      footer={<>
        <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
        <Button size="sm" type="submit" form="version-form" disabled={!number.trim()} loading={busy}>
          {version ? '保存修改' : '创建版本'}
        </Button>
      </>}>
      <form id="version-form" className="space-y-4 text-sm" onSubmit={submit}>
        <label className="block space-y-1.5">
          <span>版本号</span>
          <Input autoFocus required maxLength={50} placeholder="例如 v1.0.0" value={number}
            onChange={e => { setNumber(e.target.value); setError(''); }} />
        </label>
        <label className="block space-y-1.5">
          <span>版本说明（可选）</span>
          <Textarea rows={4} maxLength={1000} placeholder="本次变更内容、交付范围等" value={description}
            onChange={e => setDescription(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}
