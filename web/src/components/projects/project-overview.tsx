import { useState, type ReactNode } from 'react';
import {
  ExternalLink, Eye, EyeOff, FileText,
  Pencil, Plus, type LucideIcon,
} from 'lucide-react';
import { projectStatusLabel } from '../../lib/projects';
import type { OwnerProjectDto, ProjectDetailDto, TestEnvDto } from '../../lib/types';
import { cn, formatDateTime } from '../../lib/utils';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { ProductVersions, type ProductVersionsProps } from './product-versions';
import { RemediationDashboard } from './remediation-dashboard';

interface OverviewProps {
  detail: ProjectDetailDto;
  versionManager: ProductVersionsProps;
  onEditEnvironment: () => void;
}

export function ProjectOverview({ detail, versionManager, onEditEnvironment }: OverviewProps) {
  const { project } = detail;
  const selectedVersion = versionManager.versions.find(v => v.id === versionManager.selectedId);
  return (
    <div className="space-y-3 [overflow-wrap:anywhere]">
      {selectedVersion && <RemediationDashboard key={selectedVersion.id} version={selectedVersion} detail={detail} />}
      <div className="grid gap-3 @min-[820px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <ProjectInfo project={project} onEditEnvironment={onEditEnvironment} />
        <ProductVersions {...versionManager} />
      </div>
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

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1 text-[13px] @min-[412px]:flex-row @min-[412px]:gap-2', wide && 'col-span-full')}>
      <dt className="shrink-0 whitespace-nowrap text-muted-foreground @min-[412px]:w-[5.5em]">{label}</dt>
      <dd className="min-w-0 tabular-nums">{children || <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

function ProjectInfo({ project, onEditEnvironment }: { project: OwnerProjectDto; onEditEnvironment: () => void }) {
  return (
    <Card className="@container min-w-0 p-4 @2xl:px-5">
      <Heading icon={FileText} title="项目信息">
        <span className="text-xs text-muted-foreground">处理状态　{projectStatusLabel(project.status)}</span>
      </Heading>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
        <Field wide label="产品">{project.product}</Field>
        <Field label="运维负责人">{project.owner}</Field>
        <Field label="产品负责人">{project.team || '未分配'}</Field>
        <Field label="创建时间">{formatDateTime(project.createdAt)}</Field>
        <Field label="最近更新">{formatDateTime(project.updatedAt)}</Field>
        <Field wide label="项目描述">
          <p className={cn('max-h-36 overflow-y-auto whitespace-pre-wrap leading-relaxed', !project.description && 'text-muted-foreground')}>
            {project.description || '暂未填写项目说明'}
          </p>
        </Field>
      </dl>
      <EnvironmentFields env={project.testEnv} onEdit={onEditEnvironment} />
    </Card>
  );
}

function EnvironmentFields({ env, onEdit }: { env: TestEnvDto; onEdit: () => void }) {
  const [visible, setVisible] = useState(false);
  const configured = Boolean(env.name || env.url || env.sshUsername || env.sshPassword || env.remark);
  return (
    <div className="mt-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <dl><Field label="测试环境">{env.name || (configured ? '未命名' : '未配置')}</Field></dl>
        <Button size="sm" variant="outline" onClick={() => { setVisible(false); onEdit(); }}>
          {configured ? <Pencil className="size-3.5" /> : <Plus className="size-3.5" />}
          {configured ? '编辑环境' : '配置测试环境'}
        </Button>
      </div>
      {configured && (
        <dl className="mt-3 grid grid-cols-2 gap-3">
          <Field wide label="环境地址">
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
          {env.remark && <Field wide label="环境备注"><span className="whitespace-pre-wrap">{env.remark}</span></Field>}
        </dl>
      )}
      {env.sshPassword && (
        <p className="mt-3 text-xs text-muted-foreground">AI 协作的项目快照不包含 SSH 凭据字段</p>
      )}
    </div>
  );
}
