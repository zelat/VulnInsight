import { mkdirSync, statSync, statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizePipelineStage } from './types.js';
import type {
  ConnectorJobRow,
  ConnectorProfileRow,
  PatchLinkDto,
  PipelineStage,
  ProjectRow,
  ProjectSessionDto,
  ProductVersionDto,
  ProjectVersionDto,
  ScanRecordRow,
  SessionMessageDto,
  UserRow,
  VersionWorkflowRow,
  VersionWorkflowRunDto,
} from './types.js';

const PROJECT_COLUMNS: Array<[string, string]> = [
  ['product', "TEXT NOT NULL DEFAULT ''"],
  ['version', "TEXT NOT NULL DEFAULT ''"],
  ['baseline_version', "TEXT NOT NULL DEFAULT ''"],
  ['hardware_model', "TEXT NOT NULL DEFAULT ''"],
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
  baselineVersion?: string;
  hardwareModel?: string;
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
  baselineVersion?: string;
  hardwareModel?: string;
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
  versionId: string;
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

  constructor(dbPath: string | DatabaseSync) {
    if (typeof dbPath !== 'string') {
      // The DSH host supplies an existing, read-only portal connection.
      this.db = dbPath;
      return;
    }
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    try {
      this.db = new DatabaseSync(dbPath);
      try {
        this.db.exec('PRAGMA journal_mode = WAL');
      } catch (error) {
        // 某些文件系统/数据卷不支持 WAL 共享内存，回退到兼容的回滚日志模式
        console.warn(`[vulnsight] SQLite WAL 模式不可用，回退为 DELETE 日志模式: ${(error as Error).message}`);
        this.db.exec('PRAGMA journal_mode = DELETE');
      }
      this.db.exec('PRAGMA foreign_keys = ON');
      this.migrate();
    } catch (error) {
      this.logDatabaseDiagnostics(dbPath, error);
      throw error;
    }
  }

  private logDatabaseDiagnostics(dbPath: string, error: unknown): void {
    if (typeof dbPath !== 'string' || dbPath === ':memory:') return;
    const dir = dirname(dbPath);
    try {
      const dirStat = statSync(dir);
      const fs = statfsSync(dir);
      const freeMb = Math.round((Number(fs.bavail) * Number(fs.bsize)) / 1024 / 1024);
      const files = ['', '-wal', '-shm', '-journal']
        .map((suffix) => {
          try {
            const st = statSync(dbPath + suffix);
            return `${dbPath + suffix} mode=${(st.mode & 0o777).toString(8)} uid=${st.uid} gid=${st.gid} size=${st.size}`;
          } catch {
            return `${dbPath + suffix} (missing)`;
          }
        })
        .join('; ');
      const err = error as NodeJS.ErrnoException & { errcode?: number; errstr?: string };
      console.error(
        `[vulnsight] SQLite 初始化失败: path=${dbPath} uid=${process.getuid?.() ?? 'n/a'} gid=${process.getgid?.() ?? 'n/a'} ` +
        `dirMode=${(dirStat.mode & 0o777).toString(8)} dirUid=${dirStat.uid} free=${freeMb}MB errcode=${err?.errcode ?? 'n/a'} errstr=${err?.errstr ?? err?.message}; ${files}`,
      );
    } catch (diagError) {
      console.error(`[vulnsight] SQLite 诊断信息收集失败: ${(diagError as Error).message}`);
    }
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
      CREATE TABLE IF NOT EXISTS portal_sessions (
        token_hash TEXT PRIMARY KEY,
        workbench_hash TEXT UNIQUE,
        user_id INTEGER NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS portal_projects (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL DEFAULT 1,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    if (!this.db.prepare("SELECT 1 FROM pragma_table_info('portal_users') WHERE name = 'must_change_password'").get()) {
      this.db.exec('ALTER TABLE portal_users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
    }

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
        updated_at TEXT NOT NULL,
        version_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'chat'
      );
      CREATE INDEX IF NOT EXISTS idx_project_sessions_project ON project_sessions(project_id);
      CREATE TABLE IF NOT EXISTS version_workflows (
        project_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        session_id TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'idle',
        message TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        revision INTEGER NOT NULL DEFAULT 0,
        policy_sync TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL DEFAULT '',
        paused_at TEXT NOT NULL DEFAULT '',
        completed_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (project_id, version_id)
      );
      CREATE TABLE IF NOT EXISTS session_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_messages_session ON session_messages(session_id);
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
      CREATE TABLE IF NOT EXISTS mcp_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor TEXT NOT NULL,
        server_name TEXT NOT NULL,
        action TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS connector_inventory_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        slug TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('mcp','container')),
        label TEXT NOT NULL,
        owner TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('unknown','online','offline')),
        version TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_connector_history ON connector_inventory_history(user_id, slug, id);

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

    const sessionColumns = new Set(
      (this.db.prepare('PRAGMA table_info(project_sessions)').all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    );
    if (!sessionColumns.has('version_id')) {
      this.db.exec("ALTER TABLE project_sessions ADD COLUMN version_id TEXT NOT NULL DEFAULT ''");
    }
    if (!sessionColumns.has('kind')) {
      this.db.exec("ALTER TABLE project_sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'chat'");
    }
    if (!this.db.prepare("SELECT 1 FROM pragma_table_info('version_workflows') WHERE name = 'policy_sync'").get()) {
      this.db.exec("ALTER TABLE version_workflows ADD COLUMN policy_sync TEXT NOT NULL DEFAULT ''");
    }

    this.migrateProductVersions();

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

  private migrateProductVersions(): void {
    this.transaction(() => {
      const hasColumn = (table: string, name: string) =>
        this.db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, name);
      // The original project directory stays in place. Its version uses the project ID.
      // Rebuild the two old UNIQUE constraints together so duplicate filenames work across versions.
      const oldTables = ['scan_records', 'patch_links'].filter(table =>
        hasColumn(table, 'project_id') && !hasColumn(table, 'version_id'));
      for (const table of oldTables) this.db.exec(`ALTER TABLE ${table} RENAME TO ${table}_legacy`);
      this.db.exec(`
      CREATE TABLE IF NOT EXISTS product_versions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES portal_projects(id) ON DELETE CASCADE,
        number TEXT NOT NULL COLLATE NOCASE,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, number)
      );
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
        version_id TEXT NOT NULL,
        UNIQUE(project_id, version_id, file_name)
      );
      CREATE TABLE IF NOT EXISTS patch_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL,
        patch_file TEXT NOT NULL,
        report_file TEXT NOT NULL,
        created_at TEXT NOT NULL,
        version_id TEXT NOT NULL,
        UNIQUE(project_id, version_id, patch_file, report_file)
      );
      `);
      for (const table of oldTables) {
        this.db.exec(`
          INSERT INTO ${table} SELECT *, project_id FROM ${table}_legacy;
          DROP TABLE ${table}_legacy;
        `);
      }
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS report_labels (
          scan_id TEXT PRIMARY KEY REFERENCES scan_records(id) ON DELETE CASCADE,
          scan_date TEXT NOT NULL,
          scan_tool TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS dsh_version_sessions (
          session_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES portal_projects(id) ON DELETE CASCADE,
          version_id TEXT NOT NULL REFERENCES product_versions(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS dsh_version_lookup ON dsh_version_sessions(project_id, version_id);
        CREATE TABLE IF NOT EXISTS project_ai_versions (
          project_id TEXT PRIMARY KEY REFERENCES portal_projects(id) ON DELETE CASCADE,
          version_id TEXT NOT NULL REFERENCES product_versions(id) ON DELETE CASCADE
        );
      `);
      if (!hasColumn('project_versions', 'product_version_id')) {
        this.db.exec(`
          ALTER TABLE project_versions ADD COLUMN product_version_id TEXT;
          INSERT INTO product_versions (id, project_id, number, created_at, updated_at)
          SELECT id, id, coalesce(nullif(trim(version), ''), '历史未标记'), created_at, updated_at
          FROM portal_projects p
          WHERE trim(version) <> '' OR EXISTS (SELECT 1 FROM scan_records WHERE project_id=p.id)
            OR EXISTS (SELECT 1 FROM patch_links WHERE project_id=p.id);
          UPDATE project_versions SET product_version_id=project_id WHERE action='release'
            AND project_id IN (SELECT id FROM product_versions);
        `);
      }
      if (!hasColumn('product_versions', 'pipeline_stage')) {
        this.db.exec(`
          ALTER TABLE product_versions ADD COLUMN pipeline_stage TEXT NOT NULL DEFAULT 'vuln_scan';
          ALTER TABLE product_versions ADD COLUMN stage_updated_at TEXT NOT NULL DEFAULT '';
          UPDATE product_versions SET stage_updated_at = created_at;

          WITH releases AS (
            SELECT product_version_id, project_id, MAX(created_at) AS released_at
            FROM project_versions WHERE action = 'release' AND product_version_id IS NOT NULL
            GROUP BY project_id, product_version_id
          )
          UPDATE product_versions AS v SET pipeline_stage = 'release', stage_updated_at = r.released_at
          FROM releases r WHERE v.id = r.product_version_id AND v.project_id = r.project_id;

          -- Attribute the former project-wide phase to one version. Explicit
          -- release history identifies its version, otherwise use the latest version.
          UPDATE product_versions AS v SET pipeline_stage = p.pipeline_stage,
            stage_updated_at = coalesce(nullif(p.stage_updated_at, ''), p.updated_at)
          FROM portal_projects p
          WHERE v.project_id = p.id AND v.id = coalesce(
            (SELECT h.product_version_id FROM project_versions h
             WHERE h.project_id = p.id AND h.action IN ('stage', 'release') ORDER BY h.seq DESC LIMIT 1),
            (SELECT latest.id FROM product_versions latest WHERE latest.project_id = p.id
             ORDER BY latest.id = latest.project_id, latest.rowid DESC LIMIT 1)
          );
        `);
      }
    });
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
          (id, user_id, name, product, version, baseline_version, hardware_model, status, team, owner, plan_due_at, blocker_reason,
           lifecycle_status, completed_at, pending_tasks, description, pipeline_stage,
           stage_updated_at, env_name, test_env_url, ssh_username, ssh_password, env_remark,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.userId,
        row.name,
        row.product,
        row.version,
        row.baselineVersion ?? '',
        row.hardwareModel ?? '',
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
    if (row.version.trim()) {
      this.saveProductVersion({ id: row.id, projectId: row.id, number: row.version.trim(),
        description: '', createdAt: row.createdAt, updatedAt: row.updatedAt,
        pipelineStage: normalizePipelineStage(row.pipelineStage ?? '') ?? 'vuln_scan',
        stageUpdatedAt: row.stageUpdatedAt ?? row.updatedAt });
    }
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
      ['baselineVersion', 'baseline_version'],
      ['hardwareModel', 'hardware_model'],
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
    if (sets.length === 0) return this.findProject(id);
    sets.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id);
    const result = this.db
      .prepare(`UPDATE portal_projects SET ${sets.join(', ')} WHERE id = ?`)
      .run(...values);
    if (Number(result.changes) === 0) return undefined;
    return this.findProject(id);
  }

  /** Remove a project and every related row. */
  deleteProject(id: string, userId: number): boolean {
    let removed = false;
    this.transaction(() => {
      const exists = this.findProject(id);
      if (!exists) return;
      this.db.prepare('DELETE FROM session_messages WHERE session_id IN (SELECT id FROM project_sessions WHERE project_id = ?)').run(id);
      this.db.prepare('DELETE FROM project_sessions WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM version_workflows WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM scan_records WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM project_versions WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM patch_links WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM connector_jobs WHERE project_id = ?').run(id);
      const result = this.db
        .prepare('DELETE FROM portal_projects WHERE id = ?')
        .run(id);
      removed = Number(result.changes) > 0;
    });
    return removed;
  }

  listVersionNumbers(userId?: number): Map<string, string[]> {
    const numbers = new Map<string, string[]>();
    const rows = (userId === undefined
      ? this.db.prepare(`
          SELECT v.project_id AS projectId, v.number
          FROM product_versions v ORDER BY v.id=v.project_id, v.rowid DESC
        `).all()
      : this.db.prepare(`
          SELECT v.project_id AS projectId, v.number
          FROM product_versions v JOIN portal_projects p ON p.id=v.project_id
          WHERE p.user_id=? ORDER BY v.id=v.project_id, v.rowid DESC
        `).all(userId)) as Array<{projectId: string; number: string}>;
    for (const { projectId, number } of rows) {
      if (!numbers.has(projectId)) numbers.set(projectId, []);
      numbers.get(projectId)!.push(number);
    }
    return numbers;
  }

  listProductVersions(projectId: string): ProductVersionDto[] {
    const versions = this.db.prepare(`
      SELECT id, project_id AS projectId, number, description, created_at AS createdAt, updated_at AS updatedAt,
        pipeline_stage AS pipelineStage, stage_updated_at AS stageUpdatedAt
      FROM product_versions WHERE project_id = ? ORDER BY id=project_id, rowid DESC
    `).all(projectId) as unknown as ProductVersionDto[];
    return versions.map(version => ({
      ...version, pipelineStage: normalizePipelineStage(version.pipelineStage) ?? 'vuln_scan',
    }));
  }

  saveProductVersion(version: ProductVersionDto) {
    this.db.prepare(`
      INSERT INTO product_versions (id, project_id, number, description, created_at, updated_at, pipeline_stage, stage_updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET number=excluded.number, description=excluded.description,
        updated_at=excluded.updated_at WHERE product_versions.project_id = excluded.project_id
    `).run(version.id, version.projectId, version.number, version.description, version.createdAt, version.updatedAt,
      version.pipelineStage, version.stageUpdatedAt);
    this.refreshLatestVersion(version.projectId, version.updatedAt);
  }

  setProductVersionStage(projectId: string, versionId: string, stage: PipelineStage, now: string) {
    this.db.prepare(`
      UPDATE product_versions SET pipeline_stage=?, stage_updated_at=?, updated_at=?
      WHERE project_id=? AND id=?
    `).run(stage, now, now, projectId, versionId);
  }

  deleteProductVersion(projectId: string, versionId: string, now: string) {
    this.db.prepare('DELETE FROM product_versions WHERE project_id=? AND id=?').run(projectId, versionId);
    this.db.prepare('DELETE FROM version_workflows WHERE project_id=? AND version_id=?').run(projectId, versionId);
    this.db.prepare(`DELETE FROM session_messages WHERE session_id IN (
      SELECT id FROM project_sessions WHERE project_id=? AND version_id=? AND kind='workflow'
    )`).run(projectId, versionId);
    this.db.prepare("DELETE FROM project_sessions WHERE project_id=? AND version_id=? AND kind='workflow'")
      .run(projectId, versionId);
    this.refreshLatestVersion(projectId, now);
  }

  private refreshLatestVersion(projectId: string, now: string) {
    // Retain the most recently created number for legacy project list and dashboard consumers.
    this.db.prepare(`UPDATE portal_projects SET version=coalesce((
      SELECT number FROM product_versions WHERE project_id=? ORDER BY id=project_id, rowid DESC LIMIT 1
    ), ''), updated_at=? WHERE id=?`).run(projectId, now, projectId);
  }

  // ---- project change history ----

  listVersions(projectId: string): ProjectVersionDto[] {
    const rows = this.db
      .prepare('SELECT * FROM project_versions WHERE project_id = ? ORDER BY seq DESC')
      .all(projectId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      projectId: String(row.project_id),
      seq: Number(row.seq),
      flowVersion: String(row.flow_version),
      productVersionId: row.product_version_id ? String(row.product_version_id) : undefined,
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
    input: { productVersionId?: string; action: string; stage: string; status: string; note?: string; createdAt: string },
  ): ProjectVersionDto {
    const last = this.db
      .prepare('SELECT MAX(seq) AS seq FROM project_versions WHERE project_id = ?')
      .get(projectId) as { seq: number | null };
    const seq = Number(last.seq ?? 0) + 1;
    const flowVersion = `v${seq}`;
    const result = this.db
      .prepare(
        `INSERT INTO project_versions (project_id, user_id, seq, flow_version, action, stage, status, note, created_at, product_version_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        input.productVersionId ?? null,
      );
    return {
      id: Number(result.lastInsertRowid),
      projectId,
      productVersionId: input.productVersionId,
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
      ...(row.version_id ? { versionId: String(row.version_id) } : {}),
      ...(row.kind === 'workflow' ? { kind: 'workflow' as const } : {}),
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
      ...(row.version_id ? { versionId: String(row.version_id) } : {}),
      ...(row.kind === 'workflow' ? { kind: 'workflow' as const } : {}),
      userId: Number(row.user_id),
    };
  }

  createSession(
    id: string,
    projectId: string,
    userId: number,
    title: string,
    at: string,
    options: { versionId?: string; kind?: 'chat' | 'workflow' } = {},
  ): ProjectSessionDto {
    this.db
      .prepare(
        `INSERT INTO project_sessions (id, project_id, user_id, title, created_at, updated_at, version_id, kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, projectId, userId, title, at, at, options.versionId ?? '', options.kind ?? 'chat');
    return {
      id,
      projectId,
      title,
      createdAt: at,
      updatedAt: at,
      messageCount: 0,
      ...(options.versionId ? { versionId: options.versionId } : {}),
      ...(options.kind === 'workflow' ? { kind: 'workflow' as const } : {}),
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

  updateMessageContent(id: number, content: string): void {
    this.db.prepare('UPDATE session_messages SET content = ? WHERE id = ?').run(content, id);
  }

  // ---- version workflow runs ----

  getWorkflowRow(projectId: string, versionId: string): VersionWorkflowRow | undefined {
    return this.db
      .prepare('SELECT * FROM version_workflows WHERE project_id = ? AND version_id = ?')
      .get(projectId, versionId) as unknown as VersionWorkflowRow | undefined;
  }

  getWorkflow(projectId: string, versionId: string): VersionWorkflowRunDto {
    const row = this.getWorkflowRow(projectId, versionId);
    if (!row) {
      return {
        projectId, versionId, status: 'idle', message: '尚未启动', error: '', revision: 0, updatedAt: '',
      };
    }
    return this.workflowDto(row);
  }

  private workflowDto(row: VersionWorkflowRow): VersionWorkflowRunDto {
    let policySync: VersionWorkflowRunDto['policySync'];
    if (row.policy_sync) {
      try {
        policySync = JSON.parse(row.policy_sync) as VersionWorkflowRunDto['policySync'];
      } catch {
        policySync = undefined;
      }
    }
    return {
      projectId: row.project_id,
      versionId: row.version_id,
      status: row.status,
      ...(row.session_id ? { sessionId: row.session_id } : {}),
      ...(row.session_id ? { title: this.findSession(row.session_id)?.title } : {}),
      message: row.message,
      error: row.error,
      revision: Number(row.revision),
      ...(policySync ? { policySync } : {}),
      ...(row.started_at ? { startedAt: row.started_at } : {}),
      ...(row.paused_at ? { pausedAt: row.paused_at } : {}),
      ...(row.completed_at ? { completedAt: row.completed_at } : {}),
      updatedAt: row.updated_at,
    };
  }

  startWorkflow(input: {
    projectId: string;
    versionId: string;
    userId: number;
    at: string;
    message: string;
    policySync?: VersionWorkflowRunDto['policySync'];
  }): { started: boolean; workflow: VersionWorkflowRunDto } {
    let started = false;
    const policySyncJson = input.policySync ? JSON.stringify(input.policySync) : '';
    this.transaction(() => {
      const existing = this.getWorkflowRow(input.projectId, input.versionId);
      if (existing && (existing.status === 'running' || existing.status === 'paused')) {
        return;
      }
      const revision = existing ? Number(existing.revision) + 1 : 1;
      this.db.prepare(`
        INSERT INTO version_workflows
          (project_id, version_id, user_id, session_id, status, message, error, revision,
           policy_sync, started_at, paused_at, completed_at, updated_at)
        VALUES (?, ?, ?, '', 'running', ?, '', ?, ?, ?, '', '', ?)
        ON CONFLICT(project_id, version_id) DO UPDATE SET
          user_id=excluded.user_id, session_id='', status='running',
          message=excluded.message, error='', revision=excluded.revision,
          policy_sync=excluded.policy_sync,
          started_at=excluded.started_at, paused_at='', completed_at='', updated_at=excluded.updated_at
      `).run(
        input.projectId,
        input.versionId,
        input.userId,
        input.message,
        revision,
        policySyncJson,
        input.at,
        input.at,
      );
      started = true;
    });
    return { started, workflow: this.getWorkflow(input.projectId, input.versionId) };
  }

  pauseWorkflow(projectId: string, versionId: string, at: string, message: string): VersionWorkflowRunDto | undefined {
    const result = this.db.prepare(`
      UPDATE version_workflows
      SET status='paused', paused_at=?, message=?, updated_at=?, revision=revision+1
      WHERE project_id=? AND version_id=? AND status='running'
    `).run(at, message, at, projectId, versionId);
    return Number(result.changes) > 0 ? this.getWorkflow(projectId, versionId) : undefined;
  }

  resumeWorkflow(projectId: string, versionId: string, at: string, message: string): VersionWorkflowRunDto | undefined {
    const result = this.db.prepare(`
      UPDATE version_workflows
      SET status='running', paused_at='', error='', message=?, updated_at=?, revision=revision+1
      WHERE project_id=? AND version_id=? AND status='paused'
    `).run(message, at, projectId, versionId);
    return Number(result.changes) > 0 ? this.getWorkflow(projectId, versionId) : undefined;
  }

  setWorkflowMessage(projectId: string, versionId: string, message: string, at: string): VersionWorkflowRunDto | undefined {
    const result = this.db.prepare(`
      UPDATE version_workflows
      SET message=?, updated_at=?, revision=revision+1
      WHERE project_id=? AND version_id=? AND status='running'
    `).run(message, at, projectId, versionId);
    return Number(result.changes) > 0 ? this.getWorkflow(projectId, versionId) : undefined;
  }

  finishWorkflow(
    projectId: string,
    versionId: string,
    status: 'completed' | 'failed',
    message: string,
    error: string,
    at: string,
  ): VersionWorkflowRunDto | undefined {
    const result = this.db.prepare(`
      UPDATE version_workflows
      SET status=?, message=?, error=?, paused_at='', completed_at=?, updated_at=?, revision=revision+1
      WHERE project_id=? AND version_id=? AND status IN ('running', 'paused')
    `).run(status, message, error, at, at, projectId, versionId);
    return Number(result.changes) > 0 ? this.getWorkflow(projectId, versionId) : undefined;
  }

  markInterruptedWorkflows(at: string, message: string): number {
    const result = this.db.prepare(`
      UPDATE version_workflows
      SET status='paused', paused_at=?, message=?, updated_at=?, revision=revision+1
      WHERE status='running'
    `).run(at, message, at);
    return Number(result.changes);
  }

  // ---- scans ----

  listScans(projectId: string, versionId = projectId): ScanRecordRow[] {
    return this.db
      .prepare(`SELECT r.*, l.scan_date, l.scan_tool FROM scan_records r
        LEFT JOIN report_labels l ON l.scan_id = r.id
        WHERE r.project_id = ? AND r.version_id = ? ORDER BY r.parsed_at DESC, r.file_name ASC`)
      .all(projectId, versionId) as unknown as ScanRecordRow[];
  }

  setReportLabels(scanId: string, date: string, tool: string): void {
    this.db.prepare(`INSERT INTO report_labels (scan_id, scan_date, scan_tool) VALUES (?, ?, ?)
      ON CONFLICT(scan_id) DO UPDATE SET scan_date=excluded.scan_date, scan_tool=excluded.scan_tool`)
      .run(scanId, date, tool);
  }

  findScan(id: string): ScanRecordRow | undefined {
    return this.db.prepare('SELECT * FROM scan_records WHERE id = ?').get(id) as
      | ScanRecordRow
      | undefined;
  }

  upsertScan(input: ScanUpsertInput): ScanRecordRow {
    const existing = this.db
      .prepare('SELECT id, created_at FROM scan_records WHERE project_id = ? AND version_id = ? AND file_name = ?')
      .get(input.projectId, input.versionId, input.fileName) as { id: string; created_at: string } | undefined;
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
           started_at, finished_at, duration, host_count, parsed_at, created_at, version_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        input.versionId,
      );
    return this.findScan(input.id)!;
  }

  deleteScan(id: string, projectId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM scan_records WHERE id = ? AND project_id = ?')
      .run(id, projectId);
    return Number(result.changes) > 0;
  }

  deleteScanByFile(projectId: string, fileName: string, versionId: string): void {
    this.db
      .prepare('DELETE FROM scan_records WHERE project_id = ? AND version_id = ? AND file_name = ?')
      .run(projectId, versionId, fileName);
  }

  // ---- patch links ----

  listPatchLinks(projectId: string, versionId = projectId): PatchLinkDto[] {
    const rows = this.db
      .prepare('SELECT * FROM patch_links WHERE project_id = ? AND version_id = ? ORDER BY id ASC')
      .all(projectId, versionId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      projectId: String(row.project_id),
      versionId,
      patchFile: String(row.patch_file),
      reportFile: String(row.report_file),
      createdAt: String(row.created_at),
    }));
  }

  addPatchLink(projectId: string, patchFile: string, reportFile: string, at: string, versionId = projectId): PatchLinkDto {
    const existing = this.db
      .prepare('SELECT * FROM patch_links WHERE project_id = ? AND version_id = ? AND patch_file = ? AND report_file = ?')
      .get(projectId, versionId, patchFile, reportFile) as Record<string, unknown> | undefined;
    if (existing) {
      return {
        id: Number(existing.id),
        projectId: String(existing.project_id),
        versionId,
        patchFile: String(existing.patch_file),
        reportFile: String(existing.report_file),
        createdAt: String(existing.created_at),
      };
    }
    const result = this.db
      .prepare('INSERT INTO patch_links (project_id, version_id, patch_file, report_file, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(projectId, versionId, patchFile, reportFile, at);
    return {
      id: Number(result.lastInsertRowid),
      projectId,
      versionId,
      patchFile,
      reportFile,
      createdAt: at,
    };
  }

  removePatchLink(id: number, projectId: string, versionId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM patch_links WHERE id = ? AND project_id = ? AND version_id = ?')
      .run(id, projectId, versionId);
    return Number(result.changes) > 0;
  }

  removePatchLinksByFile(projectId: string, fileName: string, versionId: string, kind: 'report' | 'patch'): void {
    this.db
      .prepare(`DELETE FROM patch_links WHERE project_id = ? AND version_id = ? AND ${kind === 'report' ? 'report_file' : 'patch_file'} = ?`)
      .run(projectId, versionId, fileName);
  }

  recordMcpChange(actor: string, name: string, action: string, at: string) {
    this.db.prepare('INSERT INTO mcp_changes(actor, server_name, action, recorded_at) VALUES (?, ?, ?, ?)')
      .run(actor, name, action, at);
  }

  recentMcpChanges() {
    return this.db.prepare(`
      SELECT id, actor, server_name AS name, action, recorded_at AS recordedAt
      FROM mcp_changes ORDER BY id DESC LIMIT 30
    `).all();
  }

  inventoryHistory(userId: number, slug: string) {
    return this.db.prepare(`
      SELECT id, kind, label, owner, status, version, recorded_at AS recordedAt
      FROM connector_inventory_history WHERE user_id = ? AND slug = ?
      ORDER BY id DESC LIMIT 20
    `).all(userId, slug);
  }

  recordInventory(userId: number, slug: string, item: {
    kind: string; label: string; owner: string; status: string; version: string;
  }, recordedAt: string) {
    this.db.prepare(`
      INSERT INTO connector_inventory_history(user_id, slug, kind, label, owner, status, version, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, slug, item.kind, item.label, item.owner, item.status, item.version, recordedAt);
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

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
