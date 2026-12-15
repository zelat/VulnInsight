import type { DashboardSnapshot, LifecycleStatus, ProjectDto } from './types';

export const LIFECYCLE_LABELS: Record<LifecycleStatus, string> = {
  not_started: '待启动',
  in_progress: '进行中',
  delayed: '已延期',
  completed: '已完成',
  terminated: '已终止',
};

export const LIFECYCLE_COLORS: Record<LifecycleStatus, string> = {
  not_started: '#94a3b8',
  in_progress: '#3b82f6',
  delayed: '#f59e0b',
  completed: '#10b981',
  terminated: '#ef4444',
};

export const SERIES_COLORS = {
  newProjects: '#3b82f6',
  delayed: '#f59e0b',
  completionRate: '#10b981',
  teamInProgress: '#3b82f6',
  teamPendingTasks: '#14b8a6',
} as const;

export function isActiveStatus(status: LifecycleStatus): boolean {
  return status === 'in_progress' || status === 'delayed';
}

export function delayDaysOf(project: ProjectDto, todayYmd: string): number {
  if (project.lifecycleStatus !== 'delayed') return 0;
  if (!project.planDueAt) return project.delayDays;
  const due = Date.parse(`${project.planDueAt}T00:00:00Z`);
  const today = Date.parse(`${todayYmd}T00:00:00Z`);
  if (Number.isNaN(due) || Number.isNaN(today)) return project.delayDays;
  return Math.max(0, Math.round((today - due) / 86_400_000));
}

export function addDaysYmd(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function projectsForKpi(snapshot: DashboardSnapshot, key: 'total' | 'inProgress' | 'todayPending' | 'dueSoon', todayYmd: string): ProjectDto[] {
  if (key === 'total') return snapshot.projects;
  const active = snapshot.projects.filter((p) => isActiveStatus(p.lifecycleStatus));
  if (key === 'inProgress') return active;
  if (key === 'todayPending') {
    return active.filter((p) => p.lifecycleStatus === 'delayed' || p.planDueAt === todayYmd);
  }
  const boundary = addDaysYmd(todayYmd, 7);
  return active.filter((p) => p.planDueAt !== '' && p.planDueAt >= todayYmd && p.planDueAt <= boundary);
}

export function projectsForStatus(snapshot: DashboardSnapshot, status: LifecycleStatus): ProjectDto[] {
  return snapshot.projects.filter((p) => p.lifecycleStatus === status);
}

export function teamOf(project: ProjectDto): string {
  return project.team.trim() || project.owner.trim() || '未分配';
}

export function projectsForTeam(snapshot: DashboardSnapshot, team: string): ProjectDto[] {
  return snapshot.projects.filter((p) => teamOf(p) === team);
}

export function projectsCreatedOn(snapshot: DashboardSnapshot, date: string): ProjectDto[] {
  return snapshot.projects.filter((p) => {
    const created = new Date(p.createdAt);
    if (Number.isNaN(created.getTime())) return false;
    return created.toISOString().slice(0, 10) === date;
  });
}

// ---- CSV export ----

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function delayedProjectsCsv(projects: ProjectDto[]): string {
  const headers = [
    '项目名称',
    '负责团队',
    '负责人',
    '计划完成时间',
    '延期天数',
    '项目状态',
    '阻塞原因',
    '最近催办',
  ];
  const rows = projects.map((project) => [
    project.name,
    teamOf(project),
    project.owner || '',
    project.planDueAt || '',
    String(project.delayDays),
    LIFECYCLE_LABELS[project.lifecycleStatus],
    project.blockerReason || '',
    project.lastRemindedAt || '',
  ]);
  const body = [headers, ...rows]
    .map((row) => row.map((cell) => csvEscape(cell)).join(','))
    .join('\r\n');
  return `\uFEFF${body}`;
}

export function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
