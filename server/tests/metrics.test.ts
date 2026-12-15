import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAiContext,
  computeSnapshot,
  effectiveLifecycleStatus,
  isActiveStatus,
  toProjectRecord,
  toPublicProject,
  toUtcDate,
} from '../src/metrics.js';
import type { ProjectRecord, ProjectRow } from '../src/types.js';

function record(overrides: Partial<ProjectRecord>): ProjectRecord {
  return {
    id: 'p-default',
    name: '示例项目',
    product: '',
    version: '',
    status: 'in_progress',
    team: '',
    owner: '',
    planDueAt: '',
    delayDays: 0,
    blockerReason: '',
    lifecycleStatus: 'in_progress',
    lastRemindedAt: '',
    pendingTasks: 0,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    completedAt: null,
    ...overrides,
  };
}

test('effective lifecycle status follows design doc priority rules', () => {
  const today = '2026-12-15';
  assert.equal(
    effectiveLifecycleStatus({ status: 'in_progress', lifecycleStatus: 'completed', planDueAt: '2026-12-01' }, today),
    'completed',
  );
  assert.equal(
    effectiveLifecycleStatus({ status: 'in_progress', lifecycleStatus: 'terminated', planDueAt: '2026-12-01' }, today),
    'terminated',
  );
  assert.equal(
    effectiveLifecycleStatus({ status: 'patch_released', lifecycleStatus: 'in_progress', planDueAt: '2026-12-01' }, today),
    'completed',
  );
  assert.equal(
    effectiveLifecycleStatus({ status: 'in_progress', lifecycleStatus: 'in_progress', planDueAt: '2026-12-14' }, today),
    'delayed',
  );
  assert.equal(
    effectiveLifecycleStatus({ status: 'in_progress', lifecycleStatus: 'delayed', planDueAt: '' }, today),
    'delayed',
  );
  assert.equal(
    effectiveLifecycleStatus({ status: 'in_progress', lifecycleStatus: 'not_started', planDueAt: '2026-12-20' }, today),
    'not_started',
  );
  assert.equal(
    effectiveLifecycleStatus({ status: 'in_progress', lifecycleStatus: 'in_progress', planDueAt: '2026-12-15' }, today),
    'in_progress',
  );
  assert.equal(isActiveStatus('delayed'), true);
  assert.equal(isActiveStatus('completed'), false);
});

test('raw row mapping derives delay days and public DTO drops sensitive columns', () => {
  const row: ProjectRow = {
    id: 'p1',
    user_id: 1,
    name: '核心项目',
    product: 'VulnSight',
    version: 'v1.0',
    status: 'in_progress',
    team: '安全研发组',
    owner: '张明',
    plan_due_at: '2026-12-10',
    blocker_reason: '等待环境',
    lifecycle_status: 'in_progress',
    completed_at: null,
    pending_tasks: 4,
    last_reminded_at: null,
    description: '',
    pipeline_stage: 'vuln_scan',
    stage_updated_at: '2026-12-01T00:00:00Z',
    env_name: '',
    env_remark: '',
    test_env_url: 'https://secret.internal',
    ssh_username: 'root',
    ssh_password: 'super-secret',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
  const recordValue = toProjectRecord(row, '2026-12-15');
  assert.equal(recordValue.lifecycleStatus, 'delayed');
  assert.equal(recordValue.delayDays, 5);
  const dto = toPublicProject(recordValue);
  assert.equal('testEnvUrl' in dto, false);
  assert.equal('sshPassword' in dto, false);
  assert.equal(JSON.stringify(dto).includes('super-secret'), false);
});

test('computeSnapshot aggregates overview, distribution, trend, team load and delayed list', () => {
  const now = new Date('2026-12-15T08:00:00Z');
  assert.equal(toUtcDate(now), '2026-12-15');
  const projects: ProjectRecord[] = [
    record({
      id: 'p1',
      name: '进行中项目',
      team: 'A组',
      owner: '甲',
      planDueAt: '2026-12-15',
      pendingTasks: 5,
      createdAt: '2026-12-10T02:00:00Z',
      updatedAt: '2026-12-10T02:00:00Z',
    }),
    record({
      id: 'p2',
      name: '延期项目',
      team: 'A组',
      owner: '乙',
      planDueAt: '2026-12-10',
      delayDays: 5,
      lifecycleStatus: 'delayed',
      blockerReason: '等待测试环境',
      pendingTasks: 7,
      createdAt: '2026-12-01T02:00:00Z',
      updatedAt: '2026-12-01T02:00:00Z',
    }),
    record({
      id: 'p3',
      name: '已完成项目',
      team: 'B组',
      owner: '丙',
      lifecycleStatus: 'completed',
      completedAt: '2026-12-12T06:00:00Z',
      createdAt: '2026-12-02T02:00:00Z',
    }),
    record({
      id: 'p4',
      name: '终止项目',
      lifecycleStatus: 'terminated',
      createdAt: '2026-11-20T02:00:00Z',
    }),
    record({
      id: 'p5',
      name: '待启动项目',
      team: 'B组',
      owner: '丁',
      lifecycleStatus: 'not_started',
      planDueAt: '2026-12-20',
      createdAt: '2026-12-14T02:00:00Z',
    }),
    record({
      id: 'p6',
      name: '补丁发布项目',
      team: 'B组',
      owner: '戊',
      status: 'patch_released',
      lifecycleStatus: 'completed',
      completedAt: '2026-12-05T02:00:00Z',
      planDueAt: '2026-12-18',
      createdAt: '2026-11-25T02:00:00Z',
    }),
  ];

  const snapshot = computeSnapshot(projects, 30, now);
  assert.deepEqual(snapshot.overview, { total: 6, inProgress: 2, todayPending: 2, dueSoon: 1 });
  assert.equal(snapshot.rangeDays, 30);
  assert.equal(snapshot.trend.length, 30);

  const byStatus = Object.fromEntries(snapshot.statusDistribution.map((item) => [item.status, item.count]));
  assert.deepEqual(byStatus, { not_started: 1, in_progress: 1, delayed: 1, completed: 2, terminated: 1 });
  assert.equal(snapshot.statusDistribution.reduce((sum, item) => sum + item.count, 0), 6);

  const last = snapshot.trend.at(-1)!;
  assert.equal(last.date, '2026-12-15');
  assert.equal(last.newProjects, 0);
  assert.equal(last.completed, 0);
  assert.equal(last.delayed, 2);
  assert.equal(last.completionRate, 33.3);

  const dec12 = snapshot.trend.find((point) => point.date === '2026-12-12')!;
  assert.equal(dec12.completed, 1);
  assert.equal(dec12.newProjects, 0);
  // Created by 12-12: p1 (12-10), p2 (12-01), p3 (12-02), p4 (11-20), p6 (11-25) = 5;
  // Completed by 12-12: p3 (12-12) and p6 (12-05) = 2 -> 40%.
  assert.equal(dec12.completionRate, 40);
  const dec14 = snapshot.trend.find((point) => point.date === '2026-12-14')!;
  assert.equal(dec14.newProjects, 1);

  const teamA = snapshot.teamLoad.find((item) => item.team === 'A组')!;
  assert.deepEqual(teamA, { team: 'A组', total: 2, inProgress: 2, pendingTasks: 12 });
  const teamB = snapshot.teamLoad.find((item) => item.team === 'B组')!;
  assert.deepEqual(teamB, { team: 'B组', total: 3, inProgress: 0, pendingTasks: 0 });
  assert.equal(snapshot.teamLoad[0]!.team, 'A组');
  assert.equal(snapshot.teamLoad.some((item) => item.team === '未分配'), true);

  assert.equal(snapshot.delayedTotal, 1);
  assert.equal(snapshot.delayedProjects[0]!.id, 'p2');
  assert.equal(snapshot.delayedProjects[0]!.delayDays, 5);

  const context = JSON.parse(buildAiContext(snapshot));
  assert.equal(context.overview.total, 6);
  assert.equal(context.delayedProjects[0].name, '延期项目');
});
