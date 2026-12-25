import {
  LIFECYCLE_LABELS,
  LIFECYCLE_STATUSES,
  type DashboardSnapshot,
  type LifecycleStatus,
  type ProjectDto,
  type ProjectRecord,
  type ProjectRow,
  type StatusDistributionItem,
  type TeamLoadItem,
  type TrendPoint,
} from './types.js';

const DAY_MS = 86_400_000;

export function toUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isYmd(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Whole days from `fromYmd` to `toYmd` (both UTC calendar days). */
export function diffDays(fromYmd: string, toYmd: string): number {
  return Math.round(
    (Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / DAY_MS,
  );
}

export function addDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function isoToYmd(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toISOString().slice(0, 10);
}

/** Effective lifecycle status per design doc 4.3 (priority order matters). */
export function effectiveLifecycleStatus(
  project: Pick<ProjectDto, 'status' | 'planDueAt'> & { lifecycleStatus: string },
  todayYmd: string,
): LifecycleStatus {
  const explicit = project.lifecycleStatus;
  if (explicit === 'completed' || explicit === 'terminated') return explicit;
  if (project.status === 'patch_released') return 'completed';
  if (project.planDueAt && isYmd(project.planDueAt) && project.planDueAt < todayYmd) {
    return 'delayed';
  }
  if (explicit === 'delayed') return 'delayed';
  if (explicit === 'not_started') return 'not_started';
  return 'in_progress';
}

export function delayDaysOf(
  project: Pick<ProjectDto, 'delayDays' | 'lifecycleStatus' | 'planDueAt'>,
  todayYmd: string,
): number {
  if (project.lifecycleStatus !== 'delayed') return 0;
  if (!project.planDueAt || !isYmd(project.planDueAt)) return project.delayDays ?? 0;
  return Math.max(0, diffDays(project.planDueAt, todayYmd));
}

export function isActiveStatus(status: LifecycleStatus): boolean {
  return status === 'in_progress' || status === 'delayed';
}

/** Convert a raw DB row into the internal record, deriving effective status. */
export function toProjectRecord(row: ProjectRow, todayYmd: string): ProjectRecord {
  const base: ProjectDto = {
    id: row.id,
    name: row.name,
    product: row.product || '',
    version: row.version || '',
    baselineVersion: row.baseline_version || '',
    hardwareModel: row.hardware_model || '',
    status: row.status || '',
    team: row.team || '',
    owner: row.owner || '',
    planDueAt: row.plan_due_at || '',
    delayDays: 0,
    blockerReason: row.blocker_reason || '',
    lifecycleStatus: 'in_progress',
    lastRemindedAt: row.last_reminded_at || '',
    pendingTasks: Number(row.pending_tasks) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  const lifecycleStatus = effectiveLifecycleStatus(
    { status: base.status, lifecycleStatus: row.lifecycle_status || 'in_progress', planDueAt: base.planDueAt },
    todayYmd,
  );
  base.lifecycleStatus = lifecycleStatus;
  base.delayDays = delayDaysOf(base, todayYmd);
  const completedAt =
    lifecycleStatus === 'completed' ? row.completed_at || row.updated_at || null : row.completed_at || null;
  return { ...base, completedAt };
}

/** Public DTO allow-list: deliberately drops test_env_url / ssh_* columns. */
export function toPublicProject(record: ProjectRecord): ProjectDto {
  return {
    id: record.id,
    name: record.name,
    product: record.product,
    version: record.version,
    baselineVersion: record.baselineVersion || '',
    hardwareModel: record.hardwareModel || '',
    status: record.status,
    team: record.team,
    owner: record.owner,
    planDueAt: record.planDueAt,
    delayDays: record.delayDays,
    blockerReason: record.blockerReason,
    lifecycleStatus: record.lifecycleStatus,
    lastRemindedAt: record.lastRemindedAt,
    pendingTasks: record.pendingTasks,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function teamOf(project: ProjectDto): string {
  return project.team.trim() || project.owner.trim() || '未分配';
}

function completedDateOf(project: ProjectRecord): string | null {
  if (project.lifecycleStatus !== 'completed') return null;
  return isoToYmd(project.completedAt) ?? isoToYmd(project.updatedAt);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function computeSnapshot(
  records: ProjectRecord[],
  rangeDays: number,
  now: Date = new Date(),
): DashboardSnapshot {
  const today = toUtcDate(now);
  const projects = records.map(toPublicProject);

  const total = projects.length;
  const activeProjects = projects.filter((p) => isActiveStatus(p.lifecycleStatus));
  const todayPending = activeProjects.filter(
    (p) => p.lifecycleStatus === 'delayed' || p.planDueAt === today,
  ).length;
  const dueSoonBoundary = addDays(today, 7);
  const dueSoon = activeProjects.filter(
    (p) => p.planDueAt !== '' && p.planDueAt >= today && p.planDueAt <= dueSoonBoundary,
  ).length;

  const statusDistribution: StatusDistributionItem[] = LIFECYCLE_STATUSES.map((status) => {
    const count = projects.filter((p) => p.lifecycleStatus === status).length;
    return {
      status,
      label: LIFECYCLE_LABELS[status],
      count,
      ratio: total > 0 ? Number((count / total).toFixed(4)) : 0,
    };
  });

  const trend: TrendPoint[] = [];
  const days = Number.isFinite(rangeDays) && rangeDays > 0 ? Math.floor(rangeDays) : 30;
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = addDays(today, -offset);
    let newProjects = 0;
    let completed = 0;
    let delayed = 0;
    let createdAsOf = 0;
    let completedAsOf = 0;

    for (const project of records) {
      const createdDate = isoToYmd(project.createdAt);
      const createdByDate = createdDate !== null && createdDate <= date;
      if (createdByDate) createdAsOf += 1;
      if (createdDate === date) newProjects += 1;

      const completedDate = completedDateOf(project);
      if (completedDate !== null && completedDate === date) completed += 1;
      if (completedDate !== null && completedDate <= date) completedAsOf += 1;

      // Backwards-looking backlog: still-active projects whose plan due date had passed.
      const activeNow = isActiveStatus(project.lifecycleStatus);
      if (
        activeNow &&
        createdByDate &&
        project.planDueAt !== '' &&
        isYmd(project.planDueAt) &&
        project.planDueAt <= date
      ) {
        delayed += 1;
      }
    }

    trend.push({
      date,
      newProjects,
      completed,
      delayed,
      completionRate: createdAsOf > 0 ? round1((completedAsOf / createdAsOf) * 100) : 0,
    });
  }

  const teamMap = new Map<string, TeamLoadItem>();
  for (const project of projects) {
    const team = teamOf(project);
    const entry = teamMap.get(team) ?? { team, total: 0, inProgress: 0, pendingTasks: 0 };
    entry.total += 1;
    if (isActiveStatus(project.lifecycleStatus)) {
      entry.inProgress += 1;
      entry.pendingTasks += project.pendingTasks;
    }
    teamMap.set(team, entry);
  }
  const teamLoad = [...teamMap.values()].sort(
    (a, b) =>
      b.inProgress - a.inProgress ||
      b.pendingTasks - a.pendingTasks ||
      a.team.localeCompare(b.team, 'zh-CN'),
  );

  const delayedProjects = projects
    .filter((p) => p.lifecycleStatus === 'delayed')
    .sort((a, b) => b.delayDays - a.delayDays || a.name.localeCompare(b.name, 'zh-CN'));

  const sortedProjects = [...projects].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name, 'zh-CN'),
  );

  return {
    generatedAt: now.toISOString(),
    rangeDays: days,
    overview: {
      total,
      inProgress: activeProjects.length,
      todayPending,
      dueSoon,
    },
    statusDistribution,
    trend,
    teamLoad,
    delayedProjects,
    delayedTotal: delayedProjects.length,
    projects: sortedProjects,
  };
}

/** Compact dashboard summary injected into a new AI session prompt. */
export function buildAiContext(snapshot: DashboardSnapshot): string {
  const delayed = snapshot.delayedProjects.slice(0, 15).map((p) => ({
    name: p.name,
    team: teamOf(p),
    owner: p.owner || '—',
    planDueAt: p.planDueAt,
    delayDays: p.delayDays,
    blockerReason: p.blockerReason || '未填写',
    lastRemindedAt: p.lastRemindedAt || '未催办',
    pendingTasks: p.pendingTasks,
  }));
  const recentTrend = snapshot.trend.slice(-14);
  const summary = {
    generatedAt: snapshot.generatedAt,
    rangeDays: snapshot.rangeDays,
    overview: snapshot.overview,
    statusDistribution: snapshot.statusDistribution.map((s) => ({
      status: s.label,
      count: s.count,
      ratio: `${Math.round(s.ratio * 1000) / 10}%`,
    })),
    teamLoad: snapshot.teamLoad,
    delayedProjects: delayed,
    delayedTotal: snapshot.delayedTotal,
    recentTrend,
  };
  return JSON.stringify(summary, null, 2);
}
