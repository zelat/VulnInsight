import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/db.js';
import { seedInitialAdmin } from '../src/seed.js';
import { syncScanRecords } from '../src/workspace.js';
import { insertTestProject } from './fixtures/project.js';

test('restarting an existing installation with no projects leaves it empty', t => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.createUser('owner', 'unused', true, new Date().toISOString());
  seedInitialAdmin(store);
  assert.equal(store.countUsers(), 1);
  assert.equal(store.countProjects(), 0);
});

test('initialization preserves the existing administrator and projects', t => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  seedInitialAdmin(store);
  const admin = store.findUserByUsername('admin')!;
  const project = insertTestProject(store);
  seedInitialAdmin(store);
  assert.equal(store.countUsers(), 1);
  assert.equal(store.findUserByUsername('admin')?.password_hash, admin.password_hash);
  assert.deepEqual(store.listAllProjects().map(row => row.id), [project.id]);
});

test('project history retains distinct IDs for same-size reports with matching prefixes', t => {
  const root = mkdtempSync(join(tmpdir(), 'portal-records-'));
  const store = new Store(':memory:');
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  seedInitialAdmin(store);
  const project = insertTestProject(store);
  const readIds = () => syncScanRecords(store, root, project).map(item => item.id).sort();
  readIds();
  const add = (suffix: string) => writeFileSync(join(root, project.id, 'reports', 'project-report-' + suffix + '.html'), '<p>demo</p>');
  add('01');
  const [first] = readIds();
  add('02');
  const ids = readIds();
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.includes(first));
  assert.deepEqual(readIds(), ids);
});

test('legacy product numbers, document IDs, links and release history survive repeated upgrades', t => {
  const root = mkdtempSync(join(tmpdir(), 'portal-upgrade-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'upgrade.db');
  const original = new Store(file);
  // Reproduce the previous project-scoped keys without depending on the machine's installation.
  original.db.exec(`
    DROP TABLE product_versions;
    ALTER TABLE project_versions DROP COLUMN product_version_id;
    INSERT INTO portal_projects(id, name, version, created_at, updated_at)
      VALUES ('old','Old','v4.2','2026-01-01','2026-01-01'), ('blank','Blank','','2026-01-01','2026-01-01');
    INSERT INTO project_versions(project_id, user_id, seq, flow_version, action, created_at)
      VALUES ('old', 1, 1, 'v1', 'release', '2026-01-01');
  `);
  for (const table of ['scan_records', 'patch_links']) {
    const row = original.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table)!;
    const ddl = String(row.sql).replace('version_id TEXT NOT NULL,', '').replace('project_id, version_id,', 'project_id,');
    original.db.exec(`DROP TABLE ${table}; ${ddl};`);
  }
  original.db.exec(`
    INSERT INTO scan_records (id, project_id, user_id, file_name, format, parsed_at, created_at)
      VALUES ('record-1','old',1,'notes.md','md','2026-01-01','2026-01-01');
    INSERT INTO patch_links (id, project_id, patch_file, report_file, created_at)
      VALUES (7,'old','delivery.txt','notes.md','2026-01-01');
  `);
  original.close();
  for (let pass = 0; pass < 2; pass++) {
    const store = new Store(file);
    try {
      const versions = store.listProductVersions('old');
      assert.deepEqual(versions.map(v => v.number), ['v4.2']);
      const id = versions[0]!.id;
      assert.equal(store.listScans('old', id)[0]?.id, 'record-1');
      assert.equal(store.listPatchLinks('old', id)[0]?.id, 7);
      assert.equal(store.listVersions('old')[0]?.productVersionId, id);
      assert.equal(store.listProductVersions('blank').length, 0);
      assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally {
      store.close();
    }
  }
});
