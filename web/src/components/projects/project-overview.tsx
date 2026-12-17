import { useState, type ReactNode } from 'react';
import {
  AlertCircle, Check, ExternalLink, Eye, EyeOff, FileText,
  Loader2, Pencil, Plus, Server, Tag, Workflow, type LucideIcon,
} from 'lucide-react';
import { PIPELINE_STAGES, projectStatusLabel, stageIndex } from '../../lib/projects';
import type { OwnerProjectDto, ProductVersionDto, TestEnvDto } from '../../lib/types';
import { cn, formatDateTime, formatNumber } from '../../lib/utils';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { ProductVersions, type ProductVersionsProps } from './product-versions';

interface OverviewProps {
  project: OwnerProjectDto;
  versionManager: ProductVersionsProps;
  stageBusy: string | null;
  onStageChange: (stage: (typeof PIPELINE_STAGES)[number]) => void;
  onEditEnvironment: () => void;
}

export function ProjectOverview({ project, versionManager, stageBusy, onStageChange, onEditEnvironment }: OverviewProps) {
  const selectedVersion = versionManager.versions.find(v => v.id === versionManager.selectedId);
  const current = stageIndex(project.pipelineStage);
  return (
    <div className="space-y-3 [overflow-wrap:anywhere]">
      {project.blockerReason && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-[13px] text-amber-800 dark:text-amber-300">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span className="whitespace-pre-wrap"><strong>阻塞或延期原因　</strong>{project.blockerReason}</span>
        </div>
      )}
      <Card className="p-4 @2xl:px-5">
        <Heading icon={Workflow} title="漏洞处理流程">
          <span className="text-xs tabular-nums text-muted-foreground">
            <span className="hidden @md:inline">阶段更新于 </span>{formatDateTime(project.stageUpdatedAt)}
          </span>
        </Heading>
        <ol className="mt-4 -mx-2 grid grid-cols-5 @sm:mx-0" aria-label="项目阶段">
          {PIPELINE_STAGES.map((stage, index) => {
            const done = index < current;
            const active = index === current;
            return (
              <li key={stage.value} className="relative min-w-0">
                {index > 0 && (
                  <span aria-hidden className={cn(
                    'pointer-events-none absolute top-[15px] right-[calc(50%+22px)] h-0.5 w-[calc(100%-44px)]',
                    index <= current ? 'bg-primary/65' : 'bg-border',
                  )} />
                )}
                <button
                  type="button"
                  className="group flex w-full flex-col items-center rounded-lg pb-1 text-center focus-visible:outline-primary enabled:hover:text-primary disabled:cursor-default"
                  title={active ? stage.description : `切换到${stage.label} · ${stage.description}`}
                  aria-current={active ? 'step' : undefined}
                  aria-label={stage.label}
                  disabled={Boolean(stageBusy) || active}
                  onClick={() => onStageChange(stage)}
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

      <div className="grid gap-3 @min-[820px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <ProjectInfo project={project} version={selectedVersion} />
        <Card className="flex min-w-0 flex-col p-4 @2xl:px-5">
          <Heading icon={Tag} title="版本管理">
            <span className="text-xs text-muted-foreground">共 {formatNumber(versionManager.versions.length)} 个版本</span>
          </Heading>
          <ProductVersions {...versionManager} />
        </Card>
      </div>
      <Environment env={project.testEnv} onEdit={onEditEnvironment} />
    </div>
  );
}

function Heading({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold">
        <Icon className="size-[17px] text-primary" aria-hidden />{title}
      </h2>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 text-[13px] @min-[412px]:flex-row @min-[412px]:gap-2">
      <dt className="shrink-0 whitespace-nowrap text-muted-foreground @min-[412px]:w-[5.5em]">{label}</dt>
      <dd className="min-w-0 tabular-nums">{children || <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

function ProjectInfo({ project, version }: { project: OwnerProjectDto; version?: ProductVersionDto }) {
  return (
    <Card className="@container min-w-0 p-4 @2xl:px-5">
      <Heading icon={FileText} title="项目信息">
        <span className="text-xs text-muted-foreground">处理状态　{projectStatusLabel(project.status)}</span>
      </Heading>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3.5">
        <Field label="负责人">{project.owner}</Field>
        <Field label="负责团队">{project.team || '未分配'}</Field>
        <Field label="计划完成">
          {project.planDueAt || '未设置'}
          {project.lifecycleStatus === 'delayed' && project.delayDays > 0 && (
            <span className="ml-1 inline-block text-xs text-amber-700 dark:text-amber-300">延期 {formatNumber(project.delayDays)} 天</span>
          )}
        </Field>
        <Field label="待处理任务">
          {formatNumber(project.pendingTasks)} 项
          {project.lastRemindedAt && <div className="text-xs text-muted-foreground">最近催办 {formatDateTime(project.lastRemindedAt)}</div>}
        </Field>
        <Field label="产品">{project.product}</Field>
        <Field label="产品版本">{version?.number || '尚未创建'}</Field>
        <Field label="创建时间">{formatDateTime(project.createdAt)}</Field>
        <Field label="最近更新">{formatDateTime(project.updatedAt)}</Field>
      </dl>
      <div className="mt-4 border-t border-border pt-3">
        <h3 className="text-[13px] text-muted-foreground">项目描述</h3>
        <p className={cn('mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed', !project.description && 'text-muted-foreground')}>
          {project.description || '暂未填写项目说明'}
        </p>
      </div>
    </Card>
  );
}

function Environment({ env, onEdit }: { env: TestEnvDto; onEdit: () => void }) {
  const [visible, setVisible] = useState(false);
  const configured = Boolean(env.name || env.url || env.sshUsername || env.sshPassword || env.remark);
  return (
    <Card className="p-4 @2xl:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-x-4 gap-y-1 @sm:flex-row @sm:items-center">
          <Heading icon={Server} title="测试环境" />
          {env.sshPassword && (
            <span className="text-xs text-muted-foreground">AI 协作会将明文密码发送给模型并写入会话历史</span>
          )}
        </div>
        <Button size="sm" variant="outline" onClick={() => { setVisible(false); onEdit(); }}>
          {configured ? <Pencil className="size-3.5" /> : <Plus className="size-3.5" />}
          {configured ? '编辑环境' : '配置测试环境'}
        </Button>
      </div>
      {configured && (
        <dl className="mt-4 grid gap-3 @lg:grid-cols-2 @min-[1060px]:grid-cols-[1fr_1.4fr_1fr_1fr]">
          <Field label="环境名称">{env.name}</Field>
          <Field label="环境地址">
            {env.url && (/^https?:\/\//i.test(env.url) ? (
              <a href={env.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                {env.url} <ExternalLink className="inline size-3" />
              </a>
            ) : env.url)}
          </Field>
          <Field label="SSH 用户名">{env.sshUsername}</Field>
          <Field label="SSH 密码">
            {env.sshPassword && (
              <div className="flex items-start gap-2">
                <span className="min-w-0 font-mono">{visible ? env.sshPassword : '••••••••'}</span>
                <button type="button" aria-label={visible ? '隐藏密码' : '显示密码'} aria-pressed={visible}
                  className="shrink-0 text-muted-foreground hover:text-primary" onClick={() => setVisible(!visible)}>
                  {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            )}
          </Field>
          {env.remark && <div className="col-span-full whitespace-pre-wrap"><Field label="环境备注">{env.remark}</Field></div>}
        </dl>
      )}
    </Card>
  );
}
