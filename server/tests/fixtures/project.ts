import { randomUUID } from 'node:crypto';
import type { ProjectInsertRow, Store } from '../../src/db.js';

export function insertTestProject(store: Store, fields: Partial<ProjectInsertRow> = {}) {
  return store.insertProject({
    id: randomUUID(),
    userId: store.findUserByUsername('admin')!.id,
    name: '测试项目',
    product: '测试产品',
    version: '',
    status: 'in_progress',
    team: '测试组',
    owner: 'admin',
    planDueAt: '',
    blockerReason: '',
    lifecycleStatus: 'in_progress',
    completedAt: null,
    pendingTasks: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...fields,
  });
}
