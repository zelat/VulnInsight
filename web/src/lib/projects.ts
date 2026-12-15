import type { LifecycleStatus, PipelineStage, SeverityCounts } from './types';

export const PIPELINE_STAGES: Array<{
  value: PipelineStage;
  label: string;
  description: string;
}> = [
  { value: 'vuln_scan', label: '漏洞扫描', description: '识别目标资产与漏洞风险' },
  { value: 'patch_dev', label: '补丁制作', description: '针对漏洞制作修复补丁' },
  { value: 'vuln_verify', label: '漏洞验证', description: '验证补丁修复效果' },
  { value: 'verify_done', label: '验证完成', description: '确认风险已闭环' },
  { value: 'release', label: '发布', description: '发布补丁与报告产物' },
];

export const PIPELINE_STAGE_LABELS: Record<PipelineStage, string> = {
  vuln_scan: '漏洞扫描',
  patch_dev: '补丁制作',
  vuln_verify: '漏洞验证',
  verify_done: '验证完成',
  release: '发布',
};

export function stageIndex(stage: PipelineStage): number {
  const index = PIPELINE_STAGES.findIndex((item) => item.value === stage);
  return index === -1 ? 0 : index;
}

export const PROJECT_STATUS_OPTIONS = [
  { value: 'not_started', label: '待启动' },
  { value: 'scanning', label: '扫描中' },
  { value: 'in_progress', label: '进行中' },
  { value: 'completed', label: '已修复' },
  { value: 'patch_released', label: '补丁已发布' },
  { value: 'cancelled', label: '已终止' },
];

export const PROJECT_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  PROJECT_STATUS_OPTIONS.map((item) => [item.value, item.label]),
);

export function projectStatusLabel(status: string): string {
  return PROJECT_STATUS_LABELS[status] ?? status ?? '—';
}

export const LIFECYCLE_OPTIONS: Array<{ value: LifecycleStatus; label: string }> = [
  { value: 'not_started', label: '待启动' },
  { value: 'in_progress', label: '进行中' },
  { value: 'delayed', label: '已延期' },
  { value: 'completed', label: '已完成' },
  { value: 'terminated', label: '已终止' },
];

export const SEVERITY_META: Array<{
  key: keyof SeverityCounts;
  label: string;
  className: string;
  barClassName: string;
}> = [
  {
    key: 'critical',
    label: '严重',
    className: 'text-rose-600 dark:text-rose-400',
    barClassName: 'bg-rose-500',
  },
  {
    key: 'high',
    label: '高危',
    className: 'text-orange-600 dark:text-orange-400',
    barClassName: 'bg-orange-500',
  },
  {
    key: 'medium',
    label: '中危',
    className: 'text-amber-600 dark:text-amber-400',
    barClassName: 'bg-amber-500',
  },
  {
    key: 'low',
    label: '低危',
    className: 'text-blue-600 dark:text-blue-400',
    barClassName: 'bg-blue-500',
  },
  {
    key: 'info',
    label: '信息',
    className: 'text-slate-600 dark:text-slate-300',
    barClassName: 'bg-slate-400',
  },
];

export const ACTION_LABELS: Record<string, string> = {
  create: '创建项目',
  update: '更新项目',
  stage: '阶段推进',
  release: '发布',
  scan: '连接器扫描',
};

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
