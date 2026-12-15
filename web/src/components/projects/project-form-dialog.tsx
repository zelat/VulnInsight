import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import {
  ApiError,
  createProject,
  updateProject,
  type ProjectWritePayload,
} from '../../lib/api';
import {
  LIFECYCLE_OPTIONS,
  PIPELINE_STAGES,
  PROJECT_STATUS_OPTIONS,
} from '../../lib/projects';
import type { OwnerProjectDto } from '../../lib/types';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Input, Select, Textarea } from '../ui/input';

interface ProjectFormDialogProps {
  open: boolean;
  project?: OwnerProjectDto | null;
  onClose: () => void;
  onSaved: (project: OwnerProjectDto) => void | Promise<void>;
  submitLabel?: string;
}

interface FormState {
  name: string;
  product: string;
  version: string;
  status: string;
  lifecycleStatus: string;
  team: string;
  owner: string;
  planDueAt: string;
  pendingTasks: string;
  pipelineStage: string;
  description: string;
  blockerReason: string;
  envName: string;
  envUrl: string;
  sshUsername: string;
  sshPassword: string;
  envRemark: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  product: '',
  version: '',
  status: 'in_progress',
  lifecycleStatus: 'in_progress',
  team: '',
  owner: '',
  planDueAt: '',
  pendingTasks: '0',
  pipelineStage: 'vuln_scan',
  description: '',
  blockerReason: '',
  envName: '',
  envUrl: '',
  sshUsername: '',
  sshPassword: '',
  envRemark: '',
};

function formFromProject(project: OwnerProjectDto): FormState {
  return {
    name: project.name,
    product: project.product,
    version: project.version,
    status: project.status,
    lifecycleStatus: project.lifecycleStatus,
    team: project.team,
    owner: project.owner,
    planDueAt: project.planDueAt,
    pendingTasks: String(project.pendingTasks ?? 0),
    pipelineStage: project.pipelineStage,
    description: project.description,
    blockerReason: project.blockerReason,
    envName: project.testEnv.name,
    envUrl: project.testEnv.url,
    sshUsername: project.testEnv.sshUsername,
    sshPassword: project.testEnv.sshPassword,
    envRemark: project.testEnv.remark,
  };
}

export function ProjectFormDialog({
  open,
  project,
  onClose,
  onSaved,
  submitLabel,
}: ProjectFormDialogProps) {
  const isEdit = Boolean(project);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSubmitting(false);
    setForm(project ? formFromProject(project) : EMPTY_FORM);
  }, [open, project]);

  const update = (key: keyof FormState, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const name = form.name.trim();
    if (!name) {
      setError('请填写项目名称');
      return;
    }
    const pending = Number(form.pendingTasks);
    if (!Number.isFinite(pending) || pending < 0) {
      setError('待处理任务量需为非负数字');
      return;
    }
    const payload: ProjectWritePayload = {
      name,
      product: form.product.trim(),
      version: form.version.trim(),
      status: form.status,
      lifecycleStatus: form.lifecycleStatus,
      team: form.team.trim(),
      owner: form.owner.trim(),
      planDueAt: form.planDueAt.trim(),
      pendingTasks: Math.round(pending),
      pipelineStage: form.pipelineStage,
      description: form.description.trim(),
      blockerReason: form.blockerReason.trim(),
      envName: form.envName.trim(),
      envUrl: form.envUrl.trim(),
      sshUsername: form.sshUsername.trim(),
      sshPassword: form.sshPassword,
      envRemark: form.envRemark.trim(),
    };
    setSubmitting(true);
    setError(null);
    try {
      const saved = project
        ? await updateProject(project.id, payload)
        : await createProject(payload);
      await onSaved(saved);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存项目失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={isEdit ? '编辑项目' : '新建项目'}
      description={
        isEdit
          ? '更新项目基础信息、流程阶段与测试环境配置。'
          : '创建项目后将自动初始化项目工作区（reports/ 与 patches/）。'
      }
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose} disabled={submitting}>
            取消
          </Button>
          <Button size="sm" type="submit" form="project-form" loading={submitting}>
            {submitLabel ?? (isEdit ? '保存修改' : '创建项目')}
          </Button>
        </>
      }
    >
      <form id="project-form" className="space-y-5" onSubmit={(event) => void handleSubmit(event)}>
        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <FormSection title="基础信息">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="项目名称" required className="sm:col-span-2">
              <Input
                value={form.name}
                onChange={(event) => update('name', event.target.value)}
                placeholder="例如：支付网关安全加固"
                maxLength={200}
                required
              />
            </Field>
            <Field label="产品">
              <Input
                value={form.product}
                onChange={(event) => update('product', event.target.value)}
                placeholder="例如：VulnSight 扫描引擎"
                maxLength={100}
              />
            </Field>
            <Field label="版本">
              <Input
                value={form.version}
                onChange={(event) => update('version', event.target.value)}
                placeholder="例如：v2.1"
                maxLength={50}
              />
            </Field>
            <Field label="负责团队">
              <Input
                value={form.team}
                onChange={(event) => update('team', event.target.value)}
                placeholder="留空则回退负责人"
                maxLength={100}
              />
            </Field>
            <Field label="负责人">
              <Input
                value={form.owner}
                onChange={(event) => update('owner', event.target.value)}
                placeholder="留空默认当前账号"
                maxLength={100}
              />
            </Field>
            <Field label="计划完成日期">
              <Input
                type="date"
                value={form.planDueAt}
                onChange={(event) => update('planDueAt', event.target.value)}
              />
            </Field>
            <Field label="待处理任务量">
              <Input
                type="number"
                min={0}
                max={100000}
                value={form.pendingTasks}
                onChange={(event) => update('pendingTasks', event.target.value)}
              />
            </Field>
            <Field label="项目状态">
              <Select value={form.status} onChange={(event) => update('status', event.target.value)}>
                {PROJECT_STATUS_OPTIONS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="生命周期状态">
              <Select
                value={form.lifecycleStatus}
                onChange={(event) => update('lifecycleStatus', event.target.value)}
              >
                {LIFECYCLE_OPTIONS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="流程阶段" className="sm:col-span-2">
              <Select
                value={form.pipelineStage}
                onChange={(event) => update('pipelineStage', event.target.value)}
              >
                {PIPELINE_STAGES.map((stage) => (
                  <option key={stage.value} value={stage.value}>
                    {stage.label} · {stage.description}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="项目说明" className="sm:col-span-2">
              <Textarea
                rows={2}
                value={form.description}
                onChange={(event) => update('description', event.target.value)}
                placeholder="项目目标、范围与交付说明"
                maxLength={2000}
              />
            </Field>
            <Field label="阻塞/延期原因" className="sm:col-span-2">
              <Textarea
                rows={2}
                value={form.blockerReason}
                onChange={(event) => update('blockerReason', event.target.value)}
                placeholder="如无阻塞可留空"
                maxLength={2000}
              />
            </Field>
          </div>
        </FormSection>

        <FormSection title="测试环境" description="仅项目负责人可见，不会出现在管理员看板聚合数据中。">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="环境名称">
              <Input
                value={form.envName}
                onChange={(event) => update('envName', event.target.value)}
                placeholder="例如：预发测试环境"
                maxLength={100}
              />
            </Field>
            <Field label="环境地址">
              <Input
                value={form.envUrl}
                onChange={(event) => update('envUrl', event.target.value)}
                placeholder="https://env.example.internal"
                maxLength={500}
              />
            </Field>
            <Field label="SSH 用户名">
              <Input
                value={form.sshUsername}
                onChange={(event) => update('sshUsername', event.target.value)}
                placeholder="vulnops"
                maxLength={100}
                autoComplete="off"
              />
            </Field>
            <Field label="SSH 密码">
              <Input
                type="password"
                value={form.sshPassword}
                onChange={(event) => update('sshPassword', event.target.value)}
                placeholder="仅负责人可见"
                maxLength={500}
                autoComplete="new-password"
              />
            </Field>
            <Field label="环境备注" className="sm:col-span-2">
              <Textarea
                rows={2}
                value={form.envRemark}
                onChange={(event) => update('envRemark', event.target.value)}
                placeholder="访问方式、注意事项等"
                maxLength={1000}
              />
            </Field>
          </div>
        </FormSection>
      </form>
    </Dialog>
  );
}

function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
        {description && <span className="text-[11px] text-muted-foreground">{description}</span>}
      </div>
      {children}
    </section>
  );
}

function Field({
  label,
  required,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`block min-w-0 ${className ?? ''}`}>
      <span className="mb-1 block text-xs font-medium text-muted-foreground">
        {label}
        {required && <span className="ml-0.5 text-destructive">*</span>}
      </span>
      {children}
    </label>
  );
}
