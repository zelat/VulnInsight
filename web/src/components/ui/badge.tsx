import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';
import { LIFECYCLE_LABELS } from '../../lib/dashboard';
import type { LifecycleStatus } from '../../lib/types';

const STATUS_CLASSES: Record<LifecycleStatus, string> = {
  not_started:
    'border-slate-500/25 bg-slate-500/10 text-slate-600 dark:text-slate-300',
  in_progress: 'border-blue-500/25 bg-blue-500/10 text-blue-600 dark:text-blue-400',
  delayed: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  completed:
    'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  terminated: 'border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400',
};

const STATUS_DOTS: Record<LifecycleStatus, string> = {
  not_started: 'bg-slate-400',
  in_progress: 'bg-blue-500',
  delayed: 'bg-amber-500',
  completed: 'bg-emerald-500',
  terminated: 'bg-rose-500',
};

export function StatusBadge({
  status,
  className,
  showDot = true,
}: {
  status: LifecycleStatus;
  className?: string;
  showDot?: boolean;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4',
        STATUS_CLASSES[status],
        className,
      )}
    >
      {showDot && <span className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOTS[status])} />}
      {LIFECYCLE_LABELS[status]}
    </span>
  );
}

export function Badge({
  className,
  tone = 'default',
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger' }) {
  const tones = {
    default: 'border-border bg-muted text-muted-foreground',
    primary: 'border-primary/25 bg-primary/10 text-primary',
    success: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    warning: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
    danger: 'border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  } as const;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4',
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
