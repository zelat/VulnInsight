import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ConnectorJobRow,
  ConnectorProfileRow,
  PatchLinkDto,
  ProjectRow,
  ProjectSessionDto,
  ProjectVersionDto,
  ScanRecordRow,
  SessionMessageDto,
  UserRow,
} from './types.js';

const PROJECT_COLUMNS: Array<[string, string]> = [
  ['product', "TEXT NOT NULL DEFAULT ''"],
  ['version', "TEXT NOT NULL DEFAULT ''"],
  ['status', "TEXT NOT NULL DEFAULT 'in_progress'"],
  ['team', "TEXT NOT NULL DEFAULT ''"],
  ['owner', "TEXT NOT NULL DEFAULT ''"],
  ['plan_due_at', "TEXT NOT NULL DEFAULT ''"],
  ['blocker_reason', "TEXT NOT NULL DEFAULT ''"],
  ['lifecycle_status', "TEXT NOT NULL DEFAULT 'in_progress'"],
  ['completed_at', 'TEXT'],
  ['pending_tasks', 'INTEGER NOT NULL DEFAULT 0'],
  ['last_reminded_at', 'TEXT'],
  ['test_env_url', "TEXT NOT NULL DEFAULT ''"],
  ['ssh_username', "TEXT NOT NULL DEFAULT ''"],
  ['ssh_password', "TEXT NOT NULL DEFAULT ''"],
  ['description', "TEXT NOT NULL DEFAULT ''"],
  ['pipeline_stage', "TEXT NOT NULL DEFAULT 'vuln_scan'"],
  ['stage_updated_at', "TEXT NOT NULL DEFAULT ''"],
  ['env_name', "TEXT NOT NULL DEFAULT ''"],
  ['env_remark', "TEXT NOT NULL DEFAULT ''"],
];

export interface ProjectWriteInput {
  name?: string;
  product?: string;
  version?: string;
  status?: string;
  team?: string;
  owner?: string;
  planDueAt?: string;
  blockerReason?: string;
  lifecycleStatus?: string;
  completedAt?: string | null;
  pendingTasks?: number;
  description?: string;
  pipelineStage?: string;
  stageUpdatedAt?: string;
  envName?: string;
  envUrl?: string;
  sshUsername?: string;
  sshPassword?: string;
  envRemark?: string;
}

export interface ProjectInsertRow {
  id: string;
  userId: number;
  name: string;
  product: string;
  version: string;
  status: string;
  team: string;
  owner: string;
  planDueAt: string;
  blockerReason: string;
  lifecycleStatus: string;
  completedAt: string | null;
  pendingTasks: number;
  createdAt: string;
  updatedAt: string;
  description?: string;
  pipelineStage?: string;
  stageUpdatedAt?: string;
  envName?: string;
  envUrl?: string;
  sshUsername?: string;
  sshPassword?: string;
  envRemark?: string;
}

export interface ScanUpsertInput {
  id: string;
  projectId: string;
  userId: number;
  fileName: string;
  format: string;
  fileSize: number;
  severityCritical: number;
  severityHigh: number;
  severityMedium: number;
  severityLow: number;
  severityInfo: number;
  taskName: string;
  target: string;
  scanPolicy: string;
  startedAt: string;
  finishedAt: string;
  duration: string;
  hostCount: number;
  parsedAt: string;
  createdAt: string;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS portal_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS portal_projects (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL DEFAULT 1,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const columns = new Set(
      (this.db.prepare('PRAGMA table_info(portal_projects)').all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    );
    for (const [name, ddl] of PROJECT_COLUMNS) {
      if (!columns.has(name)) {
        this.db.exec(`ALTER TABLE portal_projects ADD COLUMN ${name} ${ddl}`);
      }
    }
    this.db.exec(`
      UPDATE portal_projects SET stage_updated_at = updated_at WHERE stage_updated_at = '';
      CREATE TABLE IF NOT EXISTS project_sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL DEFAULT '新对话',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_project_sessions_project ON project_sessions(project_id);
      CREATE TABLE IF NOT EXISTS session_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_messages_session ON session_messages(session_id);
      CREATE TABLE IF NOT EXISTS scan_records (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        file_name TEXT NOT NULL,
        format TEXT NOT NULL,
        file_size INTEGER NOT NULL DEFAULT 0,
        severity_critical INTEGER NOT NULL DEFAULT 0,
        severity_high INTEGER NOT NULL DEFAULT 0,
        severity_medium INTEGER NOT NULL DEFAULT 0,
        severity_low INTEGER NOT NULL DEFAULT 0,
        severity_info INTEGER NOT NULL DEFAULT 0,
        task_name TEXT NOT NULL DEFAULT '',
        target TEXT NOT NULL DEFAULT '',
        scan_policy TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL DEFAULT '',
        finished_at TEXT NOT NULL DEFAULT '',
        duration TEXT NOT NULL DEFAULT '',
        host_count INTEGER NOT NULL DEFAULT 0,
        parsed_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(project_id, file_name)
      );
      CREATE INDEX IF NOT EXISTS idx_scan_records_project ON scan_records(project_id);
      CREATE TABLE IF NOT EXISTS project_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        flow_version TEXT NOT NULL,
        action TEXT NOT NULL,
        stage TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_project_versions_project ON project_versions(project_id);
      CREATE TABLE IF NOT EXISTS patch_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL,
        patch_file TEXT NOT NULL,
        report_file TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(project_id, patch_file, report_file)
      );
      CREATE INDEX IF NOT EXISTS idx_patch_links_project ON patch_links(project_id);
      CREATE TABLE IF NOT EXISTS connector_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        connector_slug TEXT NOT NULL,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_connector_profiles_user ON connector_profiles(user_id, connector_slug);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_connector_profiles_name ON connector_profiles(user_id, connector_slug, name);
      CREATE TABLE IF NOT EXISTS connector_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        connector_slug TEXT NOT NULL,
        profile_id INTEGER,
        profile_name TEXT NOT NULL DEFAULT '',
        inputs_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'queued',
        findings_count INTEGER NOT NULL DEFAULT 0,
        severity_json TEXT NOT NULL DEFAULT '{}',
        error TEXT NOT NULL DEFAULT '',
        report_file TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL DEFAULT '',
        finished_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_connector_jobs_project ON connector_jobs(project_id);
      CREATE INDEX IF NOT EXISTS idx_connector_jobs_status ON connector_jobs(status);
    `);

    // Legacy upgrade rule: earliest account becomes admin when nobody is admin yet.
    const adminCount = this.db
      .prepare('SELECT COUNT(*) AS count FROM portal_users WHERE is_admin = 1')
      .get() as { count: number };
    if (Number(adminCount.count) === 0) {
      const earliest = this.db
        .prepare('SELECT id FROM portal_users ORDER BY id ASC LIMIT 1')
        .get() as { id: number } | undefined;
      if (earliest) {
        this.db.prepare('UPDATE portal_users SET is_admin = 1 WHERE id = ?').run(earliest.id);
      }
    }
  }

  // ---- users ----

  countUsers(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM portal_users').get() as {
      count: number;
    };
    return Number(row.count);
  }

  findUserByUsername(username: string): UserRow | undefined {
    return this.db
      .prepare('SELECT * FROM portal_users WHERE username = ?')
      .get(username) as UserRow | undefined;
  }

  findUserById(id: number): UserRow | undefined {
    return this.db.prepare('SELECT * FROM portal_users WHERE id = ?').get(id) as UserRow | undefined;
  }

  createUser(username: string, passwordHash: string, isAdmin: boolean, createdAt: string): UserRow {
    const result = this.db
      .prepare(
        'INSERT INTO portal_users (username, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(username, passwordHash, isAdmin ? 1 : 0, createdAt);
    return this.findUserById(Number(result.lastInsertRowid))!;
  }

  // ---- projects ----

  countProjects(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM portal_projects').get() as {
      count: number;
    };
    return Number(row.count);
  }

  listAllProjects(): ProjectRow[] {
    return this.db
      .prepare('SELECT * FROM portal_projects ORDER BY created_at DESC')
      .all() as unknown as ProjectRow[];
  }

  listProjectsByUser(userId: number): ProjectRow[] {
    return this.db
      .prepare('SELECT * FROM portal_projects WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as ProjectRow[];
  }

  findProject(id: string): ProjectRow | undefined {
    return this.db.prepare('SELECT * FROM portal_projects WHERE id = ?').get(id) as
      | ProjectRow
      | undefined;
  }

  findProjectByUser(id: string, userId: number): ProjectRow | undefined {
    return this.db
      .prepare('SELECT * FROM portal_projects WHERE id = ? AND user_id = ?')
      .get(id, userId) as ProjectRow | undefined;
  }

  insertProject(row: ProjectInsertRow): ProjectRow {
    this.db
      .prepare(
        `INSERT INTO portal_projects
          (id, user_id, name, product, version, status, team, owner, plan_due_at, blocker_reason,
           lifecycle_status, completed_at, pending_tasks, description, pipeline_stage,
           stage_updated_at, env_name, test_env_url, ssh_username, ssh_password, env_remark,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.userId,
        row.name,
        row.product,
        row.version,
        row.status,
        row.team,
        row.owner,
        row.planDueAt,
        row.blockerReason,
        row.lifecycleStatus,
        row.completedAt,
        row.pendingTasks,
        row.description ?? '',
        row.pipelineStage ?? 'vuln_scan',
        row.stageUpdatedAt ?? row.updatedAt,
        row.envName ?? '',
        row.envUrl ?? '',
        row.sshUsername ?? '',
        row.sshPassword ?? '',
        row.envRemark ?? '',
        row.createdAt,
        row.updatedAt,
      );
    return this.findProject(row.id)!;
  }

  updateRemind(id: string, isoNow: string): ProjectRow | undefined {
    const result = this.db
      .prepare('UPDATE portal_projects SET last_reminded_at = ?, updated_at = ? WHERE id = ?')
      .run(isoNow, isoNow, id);
    if (Number(result.changes) === 0) return undefined;
    return this.findProject(id);
  }

  updateProject(id: string, userId: number, input: ProjectWriteInput): ProjectRow | undefined {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    const mapping: Array<[keyof ProjectWriteInput, string]> = [
      ['name', 'name'],
      ['product', 'product'],
      ['version', 'version'],
      ['status', 'status'],
      ['team', 'team'],
      ['owner', 'owner'],
      ['planDueAt', 'plan_due_at'],
      ['blockerReason', 'blocker_reason'],
      ['lifecycleStatus', 'lifecycle_status'],
      ['completedAt', 'completed_at'],
      ['pendingTasks', 'pending_tasks'],
      ['description', 'description'],
      ['pipelineStage', 'pipeline_stage'],
      ['stageUpdatedAt', 'stage_updated_at'],
      ['envName', 'env_name'],
      ['envUrl', 'test_env_url'],
      ['sshUsername', 'ssh_username'],
      ['sshPassword', 'ssh_password'],
      ['envRemark', 'env_remark'],
    ];
    for (const [key, column] of mapping) {
      const value = input[key];
      if (value !== undefined) {
        sets.push(`${column} = ?`);
        values.push(value as string | number | null);
      }
    }
    if (sets.length === 0) return this.findProjectByUser(id, userId);
    sets.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id, userId);
    const result = this.db
      .prepare(`UPDATE portal_projects SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
      .run(...values);
    if (Number(result.changes) === 0) return undefined;
    return this.findProject(id);
  }

  /** Remove a project and every related row owned by the user. */
  deleteProject(id: string, userId: number): boolean {
    let removed = false;
    this.transaction(() => {
      const exists = this.findProjectByUser(id, userId);
      if (!exists) return;
      this.db.prepare('DELETE FROM session_messages WHERE session_id IN (SELECT id FROM project_sessions WHERE project_id = ?)').run(id);
      this.db.prepare('DELETE FROM project_sessions WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM scan_records WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM project_versions WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM patch_links WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM connector_jobs WHERE project_id = ?').run(id);
      const result = this.db
        .prepare('DELETE FROM portal_projects WHERE id = ? AND user_id = ?')
        .run(id, userId);
      removed = Number(result.changes) > 0;
    });
    return removed;
  }

  // ---- versions ----

  listVersions(projectId: string): ProjectVersionDto[] {
    const rows = this.db
      .prepare('SELECT * FROM project_versions WHERE project_id = ? ORDER BY seq DESC')
      .all(projectId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      projectId: String(row.project_id),
      seq: Number(row.seq),
      flowVersion: String(row.flow_version),
      action: String(row.action),
      stage: String(row.stage || ''),
      status: String(row.status || ''),
      note: String(row.note || ''),
      createdAt: String(row.created_at),
    }));
  }

  addVersion(
    projectId: string,
    userId: number,
    input: { action: string; stage: string; status: string; note?: string; createdAt: string },
  ): ProjectVersionDto {
    const last = this.db
      .prepare('SELECT MAX(seq) AS seq FROM project_versions WHERE project_id = ?')
      .get(projectId) as { seq: number | null };
    const seq = Number(last.seq ?? 0) + 1;
    const flowVersion = `v${seq}`;
    const result = this.db
      .prepare(
        `INSERT INTO project_versions (project_id, user_id, seq, flow_version, action, stage, status, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        projectId,
        userId,
        seq,
        flowVersion,
        input.action,
        input.stage,
        input.status,
        input.note ?? '',
        input.createdAt,
      );
    return {
      id: Number(result.lastInsertRowid),
      projectId,
      seq,
      flowVersion,
      action: input.action,
      stage: input.stage,
      status: input.status,
      note: input.note ?? '',
      createdAt: input.createdAt,
    };
  }

  // ---- sessions & messages ----

  listSessions(projectId: string): ProjectSessionDto[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM session_messages m WHERE m.session_id = s.id) AS message_count
         FROM project_sessions s WHERE s.project_id = ? ORDER BY s.updated_at DESC`,
      )
      .all(projectId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title || '新对话'),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      messageCount: Number(row.message_count ?? 0),
    }));
  }

  findSession(id: string): (ProjectSessionDto & { userId: number }) | undefined {
    const row = this.db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM session_messages m WHERE m.session_id = s.id) AS message_count
         FROM project_sessions s WHERE s.id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title || '新对话'),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      messageCount: Number(row.message_count ?? 0),
      userId: Number(row.user_id),
    };
  }

  createSession(id: string, projectId: string, userId: number, title: string, at: string): ProjectSessionDto {
    this.db
      .prepare(
        'INSERT INTO project_sessions (id, project_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, projectId, userId, title, at, at);
    return {
      id,
      projectId,
      title,
      createdAt: at,
      updatedAt: at,
      messageCount: 0,
    };
  }

  touchSession(id: string, at: string, title?: string): void {
    if (title) {
      this.db
        .prepare('UPDATE project_sessions SET updated_at = ?, title = ? WHERE id = ?')
        .run(at, title, id);
    } else {
      this.db.prepare('UPDATE project_sessions SET updated_at = ? WHERE id = ?').run(at, id);
    }
  }

  addMessage(sessionId: string, role: 'user' | 'assistant', content: string, at: string): SessionMessageDto {
    const result = this.db
      .prepare('INSERT INTO session_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)')
      .run(sessionId, role, content, at);
    return {
      id: Number(result.lastInsertRowid),
      sessionId,
      role,
      content,
      createdAt: at,
    };
  }

  listMessages(sessionId: string): SessionMessageDto[] {
    const rows = this.db
      .prepare('SELECT * FROM session_messages WHERE session_id = ? ORDER BY id ASC')
      .all(sessionId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      sessionId: String(row.session_id),
      role: row.role === 'assistant' ? 'assistant' : 'user',
      content: String(row.content),
      createdAt: String(row.created_at),
    }));
  }

  // ---- scans ----

  listScans(projectId: string): ScanRecordRow[] {
    return this.db
      .prepare('SELECT * FROM scan_records WHERE project_id = ? ORDER BY parsed_at DESC, file_name ASC')
      .all(projectId) as unknown as ScanRecordRow[];
  }

  findScan(id: string): ScanRecordRow | undefined {
    return this.db.prepare('SELECT * FROM scan_records WHERE id = ?').get(id) as
      | ScanRecordRow
      | undefined;
  }

  upsertScan(input: ScanUpsertInput): ScanRecordRow {
    const existing = this.db
      .prepare('SELECT id, created_at FROM scan_records WHERE project_id = ? AND file_name = ?')
      .get(input.projectId, input.fileName) as { id: string; created_at: string } | undefined;
    if (existing) {
      this.db
        .prepare(
          `UPDATE scan_records SET
            format = ?, file_size = ?, severity_critical = ?, severity_high = ?, severity_medium = ?,
            severity_low = ?, severity_info = ?, task_name = ?, target = ?, scan_policy = ?,
            started_at = ?, finished_at = ?, duration = ?, host_count = ?, parsed_at = ?
           WHERE id = ?`,
        )
        .run(
          input.format,
          input.fileSize,
          input.severityCritical,
          input.severityHigh,
          input.severityMedium,
          input.severityLow,
          input.severityInfo,
          input.taskName,
          input.target,
          input.scanPolicy,
          input.startedAt,
          input.finishedAt,
          input.duration,
          input.hostCount,
          input.parsedAt,
          existing.id,
        );
      return this.findScan(existing.id)!;
    }
    this.db
      .prepare(
        `INSERT INTO scan_records
          (id, project_id, user_id, file_name, format, file_size, severity_critical, severity_high,
           severity_medium, severity_low, severity_info, task_name, target, scan_policy,
           started_at, finished_at, duration, host_count, parsed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.projectId,
        input.userId,
        input.fileName,
        input.format,
        input.fileSize,
        input.severityCritical,
        input.severityHigh,
        input.severityMedium,
        input.severityLow,
        input.severityInfo,
        input.taskName,
        input.target,
        input.scanPolicy,
        input.startedAt,
        input.finishedAt,
        input.duration,
        input.hostCount,
        input.parsedAt,
        input.createdAt,
      );
    return this.findScan(input.id)!;
  }

  deleteScan(id: string, projectId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM scan_records WHERE id = ? AND project_id = ?')
      .run(id, projectId);
    return Number(result.changes) > 0;
  }

  deleteScanByFile(projectId: string, fileName: string): void {
    this.db
      .prepare('DELETE FROM scan_records WHERE project_id = ? AND file_name = ?')
      .run(projectId, fileName);
  }

  // ---- patch links ----

  listPatchLinks(projectId: string): PatchLinkDto[] {
    const rows = this.db
      .prepare('SELECT * FROM patch_links WHERE project_id = ? ORDER BY id ASC')
      .all(projectId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      projectId: String(row.project_id),
      patchFile: String(row.patch_file),
      reportFile: String(row.report_file),
      createdAt: String(row.created_at),
    }));
  }

  addPatchLink(projectId: string, patchFile: string, reportFile: string, at: string): PatchLinkDto {
    const existing = this.db
      .prepare('SELECT * FROM patch_links WHERE project_id = ? AND patch_file = ? AND report_file = ?')
      .get(projectId, patchFile, reportFile) as Record<string, unknown> | undefined;
    if (existing) {
      return {
        id: Number(existing.id),
        projectId: String(existing.project_id),
        patchFile: String(existing.patch_file),
        reportFile: String(existing.report_file),
        createdAt: String(existing.created_at),
      };
    }
    const result = this.db
      .prepare('INSERT INTO patch_links (project_id, patch_file, report_file, created_at) VALUES (?, ?, ?, ?)')
      .run(projectId, patchFile, reportFile, at);
    return {
      id: Number(result.lastInsertRowid),
      projectId,
      patchFile,
      reportFile,
      createdAt: at,
    };
  }

  removePatchLink(id: number, projectId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM patch_links WHERE id = ? AND project_id = ?')
      .run(id, projectId);
    return Number(result.changes) > 0;
  }

  removePatchLinksByFile(projectId: string, fileName: string): void {
    this.db
      .prepare('DELETE FROM patch_links WHERE project_id = ? AND (patch_file = ? OR report_file = ?)')
      .run(projectId, fileName, fileName);
  }

  // ---- connector profiles ----

  listConnectorProfiles(userId: number, slug?: string): ConnectorProfileRow[] {
    if (slug) {
      return this.db
        .prepare(
          'SELECT * FROM connector_profiles WHERE user_id = ? AND connector_slug = ? ORDER BY is_default DESC, id ASC',
        )
        .all(userId, slug) as unknown as ConnectorProfileRow[];
    }
    return this.db
      .prepare(
        'SELECT * FROM connector_profiles WHERE user_id = ? ORDER BY connector_slug ASC, is_default DESC, id ASC',
      )
      .all(userId) as unknown as ConnectorProfileRow[];
  }

  findConnectorProfile(id: number, userId: number): ConnectorProfileRow | undefined {
    return this.db
      .prepare('SELECT * FROM connector_profiles WHERE id = ? AND user_id = ?')
      .get(id, userId) as ConnectorProfileRow | undefined;
  }

  findConnectorProfileByName(
    userId: number,
    slug: string,
    name: string,
  ): ConnectorProfileRow | undefined {
    return this.db
      .prepare('SELECT * FROM connector_profiles WHERE user_id = ? AND connector_slug = ? AND name = ?')
      .get(userId, slug, name) as ConnectorProfileRow | undefined;
  }

  createConnectorProfile(input: {
    userId: number;
    connectorSlug: string;
    name: string;
    configJson: string;
    isDefault: boolean;
    at: string;
  }): ConnectorProfileRow {
    let created: ConnectorProfileRow | undefined;
    this.transaction(() => {
      if (input.isDefault) {
        this.db
          .prepare('UPDATE connector_profiles SET is_default = 0 WHERE user_id = ? AND connector_slug = ?')
          .run(input.userId, input.connectorSlug);
      }
      const result = this.db
        .prepare(
          `INSERT INTO connector_profiles (user_id, connector_slug, name, config_json, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.userId,
          input.connectorSlug,
          input.name,
          input.configJson,
          input.isDefault ? 1 : 0,
          input.at,
          input.at,
        );
      created = this.db
        .prepare('SELECT * FROM connector_profiles WHERE id = ?')
        .get(Number(result.lastInsertRowid)) as ConnectorProfileRow | undefined;
    });
    return created!;
  }

  updateConnectorProfile(
    id: number,
    userId: number,
    input: { name?: string; configJson?: string; isDefault?: boolean; at: string },
  ): ConnectorProfileRow | undefined {
    const existing = this.findConnectorProfile(id, userId);
    if (!existing) return undefined;
    this.transaction(() => {
      if (input.isDefault) {
        this.db
          .prepare(
            'UPDATE connector_profiles SET is_default = 0 WHERE user_id = ? AND connector_slug = ? AND id <> ?',
          )
          .run(userId, existing.connector_slug, id);
      }
      const sets: string[] = [];
      const values: Array<string | number> = [];
      if (input.name !== undefined) {
        sets.push('name = ?');
        values.push(input.name);
      }
      if (input.configJson !== undefined) {
        sets.push('config_json = ?');
        values.push(input.configJson);
      }
      if (input.isDefault !== undefined) {
        sets.push('is_default = ?');
        values.push(input.isDefault ? 1 : 0);
      }
      sets.push('updated_at = ?');
      values.push(input.at);
      values.push(id, userId);
      this.db
        .prepare(`UPDATE connector_profiles SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
        .run(...values);
    });
    return this.findConnectorProfile(id, userId);
  }

  deleteConnectorProfile(id: number, userId: number): boolean {
    let removed = false;
    this.transaction(() => {
      const existing = this.findConnectorProfile(id, userId);
      if (!existing) return;
      this.db.prepare('DELETE FROM connector_profiles WHERE id = ? AND user_id = ?').run(id, userId);
      removed = true;
      if (existing.is_default) {
        const next = this.db
          .prepare(
            'SELECT id FROM connector_profiles WHERE user_id = ? AND connector_slug = ? ORDER BY id ASC LIMIT 1',
          )
          .get(userId, existing.connector_slug) as { id: number } | undefined;
        if (next) {
          this.db
            .prepare('UPDATE connector_profiles SET is_default = 1, updated_at = ? WHERE id = ?')
            .run(new Date().toISOString(), next.id);
        }
      }
    });
    return removed;
  }

  // ---- connector jobs ----

  insertConnectorJob(input: {
    id: string;
    projectId: string;
    userId: number;
    connectorSlug: string;
    profileId: number | null;
    profileName: string;
    inputsJson: string;
    status: string;
    createdAt: string;
  }): ConnectorJobRow {
    this.db
      .prepare(
        `INSERT INTO connector_jobs
          (id, project_id, user_id, connector_slug, profile_id, profile_name, inputs_json,
           status, findings_count, severity_json, error, report_file, started_at, finished_at,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '{}', '', '', '', '', ?, ?)`,
      )
      .run(
        input.id,
        input.projectId,
        input.userId,
        input.connectorSlug,
        input.profileId,
        input.profileName,
        input.inputsJson,
        input.status,
        input.createdAt,
        input.createdAt,
      );
    return this.findConnectorJob(input.id)!;
  }

  findConnectorJob(id: string): ConnectorJobRow | undefined {
    return this.db.prepare('SELECT * FROM connector_jobs WHERE id = ?').get(id) as
      | ConnectorJobRow
      | undefined;
  }

  listConnectorJobsByProject(projectId: string, limit = 50): ConnectorJobRow[] {
    return this.db
      .prepare('SELECT * FROM connector_jobs WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(projectId, limit) as unknown as ConnectorJobRow[];
  }

  updateConnectorJob(
    id: string,
    patch: {
      status?: string;
      findingsCount?: number;
      severityJson?: string;
      error?: string;
      reportFile?: string;
      startedAt?: string;
      finishedAt?: string;
      updatedAt?: string;
    },
  ): ConnectorJobRow | undefined {
    const sets: string[] = [];
    const values: Array<string | number> = [];
    const mapping: Array<[keyof typeof patch, string]> = [
      ['status', 'status'],
      ['findingsCount', 'findings_count'],
      ['severityJson', 'severity_json'],
      ['error', 'error'],
      ['reportFile', 'report_file'],
      ['startedAt', 'started_at'],
      ['finishedAt', 'finished_at'],
      ['updatedAt', 'updated_at'],
    ];
    for (const [key, column] of mapping) {
      const value = patch[key];
      if (value !== undefined) {
        sets.push(`${column} = ?`);
        values.push(value);
      }
    }
    if (sets.length === 0) return this.findConnectorJob(id);
    values.push(id);
    this.db.prepare(`UPDATE connector_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.findConnectorJob(id);
  }

  /** Jobs left queued/running by a previous process can never finish. */
  markInterruptedConnectorJobs(at: string, reason: string): number {
    const result = this.db
      .prepare(
        `UPDATE connector_jobs SET status = 'failed', error = ?, finished_at = ?, updated_at = ?
         WHERE status IN ('queued', 'running')`,
      )
      .run(reason, at, at);
    return Number(result.changes) || 0;
  }

  transaction(fn: () => void): void {
    this.db.exec('BEGIN');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
