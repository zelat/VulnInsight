import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// Only workbench owners may register projects with the local DSH host.
export function projectWorkspaceSync(db, registry, root) {
  const projects = db.prepare(`
    SELECT p.id, p.name, p.user_id FROM portal_projects p
    JOIN portal_users u ON u.id = p.user_id
    WHERE u.is_admin = 1 ORDER BY p.created_at
  `);
  const managed = new Map();
  return async () => {
    const rows = projects.all();
    const workspaces = [];
    const active = new Set(rows.map(row => row.id));
    const byPath = new Map(registry.list().map(item => [item.path, item]));
    for (const { id, name, user_id } of rows) {
      if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) continue;
      const dir = join(root, id);
      if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      const path = realpathSync(dir);
      const entry = byPath.get(path) ?? await registry.create(path, name);
      managed.set(id, entry.id);
      workspaces.push({ projectId: id, workspaceId: entry.id, userId: user_id });
      if (entry.title !== name) await entry.setTitle(name);
    }
    for (const [id, workspaceId] of managed) {
      if (active.has(id)) continue;
      // Registry deletion preserves DSH session logs and non-project workspaces.
      await registry.delete(workspaceId);
      managed.delete(id);
    }
    return workspaces;
  };
}
