import { createInventoryReader } from './connectors/inventory.js';
import { SettingsError } from './harness-settings.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { AiService } from './ai.js';
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  createToken,
  hashPassword,
  parseCookies,
  toUserDto,
  verifyPassword,
  verifyToken,
} from './auth.js';
import { serverDir } from './config.js';
import {
  ConnectorRegistry,
  schemaSecretKeys,
  type ConnectorCapability,
  type ConnectorDefinition,
} from './connectors/registry.js';
import { buildConnectorReport, emptySeverityCounts } from './connectors/report.js';
import { ConnectorRunError, ConnectorRuntime } from './connectors/runtime.js';
import { Store as DatabaseStore, type ProjectWriteInput, type Store } from './db.js';
import {
  buildAiContext,
  computeSnapshot,
  isYmd,
  toProjectRecord,
  toPublicProject,
  toUtcDate,
} from './metrics.js';
import { patchWorkflow, resolvePatchReview, verifyRelease, workflowReportNames } from './patch-workflow.js';
import { buildRemediation } from './remediation.js';
import { WorkflowError, WorkflowService, type PolicyCredentialSync } from './workflow-service.js';
import { buildProjectContext } from './project-context.js';
import { projectVersions, resolveVersion, syncLegacyVersionNumber, writeProductVersion } from './product-versions.js';
import { seedInitialAdmin } from './seed.js';
import {
  LIFECYCLE_STATUSES,
  LIFECYCLE_LABELS,
  PIPELINE_STAGE_LABELS,
  normalizePipelineStage,
  type ArtifactFileDto,
  type ConnectorJobDto,
  type ConnectorJobRow,
  type ConnectorJobStatus,
  type ConnectorProfileDto,
  type ConnectorProfileRow,
  type LifecycleStatus,
  type OwnerProjectDto,
  type PipelineStage,
  type ProductVersionDto,
  type ProjectDetailDto,
  type ProjectRow,
  type ReportPhase,
  type VersionSummaryDto,
  type SeverityCounts,
  type UserDto,
} from './types.js';
import {
  WorkspaceError,
  artifactPath,
  deleteArtifact,
  deleteWorkspace,
  ensureProjectWorkspace,
  isPatchCoverageReportFile,
  isScanReportFile,
  listArtifacts,
  projectWorkspaceDir,
  sanitizeFileName,
  saveArtifact,
  syncScanRecords,
  type ArtifactKind,
} from './workspace.js';

const here = dirname(fileURLToPath(import.meta.url));
const webDist = resolve(here, '../../web/dist');

const PROJECT_STATUSES = new Set([
  'not_started',
  'scanning',
  'in_progress',
  'completed',
  'patch_released',
  'cancelled',
]);

const PROJECT_AI_SYSTEM_PROMPT = [
  '你是 VulnInsight 项目协作助手。请使用简体中文，根据本轮项目资料和当前项目工作区回答。',
  '处理漏洞流程时请读取并遵循 vuln-patch-mg skill（workspace.patchSkillDir/SKILL.md），按当前版本目标执行漏洞扫描、报告分析、补丁制作、补丁覆盖与阻塞报告确认、补丁安装与复扫验证，不得跳过补丁覆盖与阻塞报告和用户确认环节。',
  '以 currentVersion 为当前版本，相关文件位置见 workspace。资料不足时明确说明，保护账号凭据。',
].join('\n');

export interface AppOptions {
  isDshOwner?: (req: Request) => boolean;
  resolveDshUser?: (req: Request) => { id: number; username: string; is_admin: number } | undefined;
  dbPath?: string;
  seed?: boolean;
  workspaceRoot?: string;
  aiService?: AiService;
  connectorRegistry?: ConnectorRegistry;
  connectorRuntime?: ConnectorRuntime;
  now?: () => Date;
  syncPolicyCredentials?: PolicyCredentialSync;
}

export interface AppContext {
  app: express.Express;
  store: Store;
  ai: AiService;
  workspaceRoot: string;
  connectors: ConnectorRegistry;
  connectorRuntime: ConnectorRuntime;
  close: () => Promise<void>;
}

interface AuthInfo {
  user: UserDto;
  viaBearer: boolean;
}

function bearerOf(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1]!.trim() : null;
}

function projectDto(row: ProjectRow, today: string) {
  return toPublicProject(toProjectRecord(row, today));
}

function ownerProjectDto(row: ProjectRow, today: string): OwnerProjectDto {
  const record = toProjectRecord(row, today);
  const pub = toPublicProject(record);
  return {
    ...pub,
    description: row.description || '',
    pipelineStage: normalizePipelineStage(row.pipeline_stage || 'vuln_scan') ?? 'vuln_scan',
    stageUpdatedAt: row.stage_updated_at || row.updated_at,
    testEnv: {
      name: row.env_name || '',
      url: row.test_env_url || '',
      sshUsername: row.ssh_username || '',
      sshPassword: row.ssh_password || '',
      remark: row.env_remark || '',
    },
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isValidSessionId(value: string): boolean {
  return value.length >= 1 && value.length <= 128 && !/[\\/\x00-\x1f\x7f]/.test(value);
}

function versionSessionId(store: Store, versionNumber: string): string {
  const base = versionNumber.trim().replace(/[\\/\x00-\x1f\x7f]/g, '-').slice(0, 100) || 'version';
  let candidate = base;
  for (let suffix = 2; store.findSession(candidate); suffix += 1) {
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}

function readProjectFields(
  body: Record<string, unknown>,
  requireName: boolean,
): { input: ProjectWriteInput; error?: string } {
  const input: ProjectWriteInput = {};
  const nestedEnv =
    body.testEnv && typeof body.testEnv === 'object' && !Array.isArray(body.testEnv)
      ? (body.testEnv as Record<string, unknown>)
      : {};
  const pickString = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = body[key];
      if (typeof value === 'string') return value;
    }
    return undefined;
  };
  const pickEnv = (topKeys: string[], nestedKeys: string[]): string | undefined => {
    for (const key of topKeys) {
      const value = body[key];
      if (typeof value === 'string') return value;
    }
    for (const key of nestedKeys) {
      const value = nestedEnv[key];
      if (typeof value === 'string') return value;
    }
    return undefined;
  };

  const name = pickString('name');
  if (name !== undefined) {
    const trimmed = name.trim();
    if (!trimmed) return { input, error: '项目名称不能为空' };
    input.name = trimmed.slice(0, 200);
  } else if (requireName) {
    return { input, error: '缺少项目名称' };
  }

  const product = pickString('product');
  if (product !== undefined) input.product = product.trim().slice(0, 100);
  const version = pickString('version');
  if (version !== undefined) input.version = version.trim().slice(0, 50);
  const baselineVersion = pickString('baselineVersion');
  if (baselineVersion !== undefined) input.baselineVersion = baselineVersion.trim().slice(0, 100);
  const hardwareModel = pickString('hardwareModel');
  if (hardwareModel !== undefined) input.hardwareModel = hardwareModel.trim().slice(0, 100);

  const status = pickString('status');
  if (status !== undefined) {
    const trimmed = status.trim() || 'in_progress';
    if (!PROJECT_STATUSES.has(trimmed)) return { input, error: '无效的项目状态' };
    input.status = trimmed;
  }

  const team = pickString('team');
  if (team !== undefined) input.team = team.trim().slice(0, 100);
  const owner = pickString('owner');
  if (owner !== undefined) input.owner = owner.trim().slice(0, 100);

  const planDueAt = pickString('planDueAt', 'plan_due', 'plan_due_at');
  if (planDueAt !== undefined) {
    const trimmed = planDueAt.trim();
    if (trimmed && !isYmd(trimmed)) return { input, error: '计划完成日期格式应为 YYYY-MM-DD' };
    input.planDueAt = trimmed;
  }

  const blockerReason = pickString('blockerReason', 'blocker_reason');
  if (blockerReason !== undefined) input.blockerReason = blockerReason.trim().slice(0, 2000);

  const lifecycleStatus = pickString('lifecycleStatus', 'lifecycle_status');
  if (lifecycleStatus !== undefined) {
    if (!LIFECYCLE_STATUSES.includes(lifecycleStatus as LifecycleStatus)) {
      return { input, error: '无效的生命周期状态' };
    }
    input.lifecycleStatus = lifecycleStatus;
  }

  const pendingRaw = body.pendingTasks ?? body.pending_tasks;
  if (pendingRaw !== undefined) {
    const pending = Number(pendingRaw);
    if (!Number.isFinite(pending)) return { input, error: '待处理任务量必须是数字' };
    input.pendingTasks = Math.min(100_000, Math.max(0, Math.round(pending)));
  }

  const description = pickString('description');
  if (description !== undefined) input.description = description.trim().slice(0, 2000);

  const stageRaw = pickString('pipelineStage', 'pipeline_stage', 'stage');
  if (stageRaw !== undefined) {
    const normalized = normalizePipelineStage(stageRaw);
    if (!normalized) return { input, error: '无效的流程阶段' };
    input.pipelineStage = normalized;
  }

  const envName = pickEnv(['envName', 'env_name'], ['name']);
  if (envName !== undefined) input.envName = envName.trim().slice(0, 100);

  const envUrl = pickEnv(['envUrl', 'env_url', 'testEnvUrl', 'test_env_url'], ['url']);
  if (envUrl !== undefined) {
    const trimmed = envUrl.trim();
    if (trimmed.length > 500) return { input, error: '环境地址过长（最多 500 字符）' };
    input.envUrl = trimmed;
  }

  const sshUsername = pickEnv(['sshUsername', 'ssh_username'], ['sshUsername', 'username']);
  if (sshUsername !== undefined) input.sshUsername = sshUsername.trim().slice(0, 100);

  const sshPassword = pickEnv(['sshPassword', 'ssh_password'], ['sshPassword', 'password']);
  if (sshPassword !== undefined) input.sshPassword = sshPassword.slice(0, 500);

  const envRemark = pickEnv(['envRemark', 'env_remark'], ['remark']);
  if (envRemark !== undefined) input.envRemark = envRemark.trim().slice(0, 1000);

  return { input };
}

function parseKind(raw: unknown): ArtifactKind | null {
  return raw === 'report' || raw === 'patch' ? raw : null;
}

function normalizeJobStatus(raw: string): ConnectorJobStatus {
  if (
    raw === 'queued' ||
    raw === 'running' ||
    raw === 'succeeded' ||
    raw === 'failed' ||
    raw === 'canceled'
  ) {
    return raw;
  }
  return 'failed';
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

function mimeFor(fileName: string): string {
  const ext = extname(fileName).toLowerCase();
  const map: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.pdf': 'application/pdf',
    '.md': 'text/markdown; charset=utf-8',
    '.markdown': 'text/markdown; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.diff': 'text/plain; charset=utf-8',
    '.patch': 'text/plain; charset=utf-8',
  };
  return map[ext] ?? 'application/octet-stream';
}

export function createApp(options: AppOptions = {}): AppContext {
  const store = new DatabaseStore(options.dbPath ?? ':memory:');
  const workspaceRoot =
    options.workspaceRoot ??
    resolve(serverDir, process.env.WORKSPACE_ROOT?.trim() || 'data/workspaces');
  const nowFn = options.now ?? (() => new Date());
  const isDshOwner = options.isDshOwner;
  if (isDshOwner) {
    if (store.countUsers() === 0) {
      store.createUser('admin', hashPassword(randomBytes(32).toString('hex')), true, nowFn().toISOString());
    }
  } else if (options.seed !== false) {
    seedInitialAdmin(store, nowFn());
  }

  const ai = options.aiService ?? new AiService();
  const connectors = options.connectorRegistry ?? new ConnectorRegistry();
  const connectorRuntime =
    options.connectorRuntime ?? new ConnectorRuntime({ now: nowFn });
  for (const warning of connectors.warnings) {
    console.warn('[connectors]', warning);
  }
  store.markInterruptedConnectorJobs(nowFn().toISOString(), '服务重启，任务已中断');
  const workflowService = new WorkflowService({
    store,
    workspaceRoot,
    ai,
    nativeChat: !!isDshOwner,
    now: nowFn,
    syncPolicyCredentials: options.syncPolicyCredentials,
  });
  workflowService.markInterrupted();
  const app = express();

  app.disable('x-powered-by');
  if (isDshOwner) {
    app.use((req, res, next) => {
      if (!isDshOwner(req)) return res.sendStatus(403);
      next();
    });
    app.use('/api/auth', (_req, res) => res.sendStatus(404));
  }
  app.use(express.json({ limit: '30mb' }));

  // ---- auth helpers ----

  const digest = (value: string) => createHash('sha256').update(value).digest('hex');
  const active = store.db.prepare('SELECT 1 FROM portal_sessions WHERE token_hash = ? AND expires_at > ?');
  function verified(token: string) {
    return active.get(digest(token), Date.now()) ? verifyToken(token) : null;
  }

  const resolveAuth = (req: Request): AuthInfo | null => {
    if (isDshOwner) {
      if (options.resolveDshUser) {
        const resolved = options.resolveDshUser(req);
        if (!resolved) return null;
        return {
          user: { id: resolved.id, username: resolved.username, isAdmin: Boolean(resolved.is_admin) },
          viaBearer: false,
        };
      }
      const owner = store.findUserByUsername('admin');
      if (!owner?.is_admin) return null;
      return { user: { ...toUserDto(owner), username: 'DSH' }, viaBearer: false };
    }
    const bearer = bearerOf(req);
    const cookies = parseCookies(req.headers.cookie);
    const cookie = cookies[SESSION_COOKIE];

    let payload = bearer ? verified(bearer) : null;
    let viaBearer = Boolean(payload);
    if (!payload && cookie) {
      payload = verified(cookie);
    }
    if (!payload) return null;
    const row = store.findUserById(payload.uid);
    if (!row) return null;
    return { user: toUserDto(row), viaBearer };
  };

  const requireAuth: RequestHandler = (req, res, next) => {
    const auth = resolveAuth(req);
    if (!auth) {
      res.status(401).json({ error: '未登录或登录已过期' });
      return;
    }
    res.locals.auth = auth;
    next();
  };

  const requireAdmin: RequestHandler = (req, res, next) => {
    const auth = resolveAuth(req);
    if (!auth) {
      res.status(401).json({ error: '未登录或登录已过期' });
      return;
    }
    if (!auth.user.isAdmin) {
      res.status(403).json({ error: '需要管理员权限' });
      return;
    }
    res.locals.auth = auth;
    next();
  };

  const requireAuthBearer: RequestHandler = (req, res, next) => {
    const bearer = bearerOf(req);
    if (!bearer) {
      res.status(401).json({ error: '该操作仅支持 Bearer 鉴权' });
      return;
    }
    const payload = verified(bearer);
    if (!payload) {
      res.status(401).json({ error: '未登录或登录已过期' });
      return;
    }
    const row = store.findUserById(payload.uid);
    if (!row) {
      res.status(401).json({ error: '未登录或登录已过期' });
      return;
    }
    res.locals.auth = { user: toUserDto(row), viaBearer: true } satisfies AuthInfo;
    next();
  };

  const requireAdminBearer: RequestHandler = (req, res, next) => {
    const bearer = bearerOf(req);
    if (!bearer) {
      res.status(401).json({ error: '该操作仅支持 Bearer 鉴权' });
      return;
    }
    const payload = verified(bearer);
    if (!payload) {
      res.status(401).json({ error: '未登录或登录已过期' });
      return;
    }
    const row = store.findUserById(payload.uid);
    if (!row) {
      res.status(401).json({ error: '未登录或登录已过期' });
      return;
    }
    const user = toUserDto(row);
    if (!user.isAdmin) {
      res.status(403).json({ error: '需要管理员权限' });
      return;
    }
    res.locals.auth = { user, viaBearer: true } satisfies AuthInfo;
    next();
  };

  function revoke(req: Request, res: Response) {
    const cookies = parseCookies(req.headers.cookie);
    const remove = store.db.prepare('DELETE FROM portal_sessions WHERE token_hash = ?');
    for (const token of [cookies[SESSION_COOKIE], bearerOf(req)]) {
      if (token) remove.run(digest(token));
    }
    if (cookies.vi_workbench) store.db.prepare('DELETE FROM portal_sessions WHERE workbench_hash = ?').run(digest(cookies.vi_workbench));
    res.clearCookie('vi_workbench', { path: '/' });
  }

  function workbenchAccessAllowed(req: Request): boolean {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) return false;
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      const parsed = new URL(origin);
      if (req.headers.host && parsed.host === req.headers.host) return true;
      const configured = process.env.VI_PORTAL_ORIGIN?.trim();
      return Boolean(configured && parsed.origin === new URL(configured).origin);
    } catch {
      return false;
    }
  }

  const issueSession = (req: Request, res: Response, row: { id: number; username: string }, workbench = false): string => {
    revoke(req, res);
    const token = createToken(row);
    const handle = workbench ? randomBytes(32).toString('hex') : null;
    store.db.prepare('DELETE FROM portal_sessions WHERE expires_at <= ?').run(Date.now());
    store.db.prepare('INSERT INTO portal_sessions(token_hash, workbench_hash, user_id, expires_at) VALUES (?, ?, ?, ?)')
      .run(digest(token), handle ? digest(handle) : null, row.id, Date.now() + SESSION_TTL_MS);
    if (handle) res.cookie('vi_workbench', handle, {
      httpOnly: true, sameSite: 'strict', path: '/', maxAge: SESSION_TTL_MS,
    });
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_TTL_MS,
    });
    return token;
  };

  const profileDto = (row: ConnectorProfileRow): ConnectorProfileDto => {
    const schema = connectors.get(row.connector_slug)?.configSchema;
    const config = parseJsonObject(row.config_json);
    const masked: Record<string, unknown> = { ...config };
    const configuredSecrets: string[] = [];
    for (const key of schemaSecretKeys(schema)) {
      const value = config[key];
      if (typeof value === 'string' && value.length > 0) configuredSecrets.push(key);
      masked[key] = '';
    }
    return {
      id: row.id,
      connectorSlug: row.connector_slug,
      name: row.name,
      config: masked,
      configuredSecrets,
      isDefault: row.is_default === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  };

  const jobDto = (row: ConnectorJobRow): ConnectorJobDto => {
    const inputSecretKeys = new Set(
      (connectors.get(row.connector_slug)?.capabilities ?? []).flatMap((capability) =>
        schemaSecretKeys(capability.inputsSchema),
      ),
    );
    const inputs: Record<string, string> = {};
    for (const [key, value] of Object.entries(parseJsonObject(row.inputs_json))) {
      if (inputSecretKeys.has(key)) {
        inputs[key] = '';
        continue;
      }
      inputs[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }
    const rawSeverity = parseJsonObject(row.severity_json);
    const severity: SeverityCounts = { ...emptySeverityCounts() };
    for (const key of ['critical', 'high', 'medium', 'low', 'info'] as const) {
      const value = Number(rawSeverity[key]);
      if (Number.isFinite(value) && value > 0) severity[key] = value;
    }
    return {
      id: row.id,
      projectId: row.project_id,
      connectorSlug: row.connector_slug,
      profileId: row.profile_id,
      profileName: row.profile_name,
      inputs,
      status: normalizeJobStatus(row.status),
      findingsCount: Number(row.findings_count) || 0,
      severity,
      error: row.error || '',
      reportFile: row.report_file || '',
      startedAt: row.started_at || '',
      finishedAt: row.finished_at || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  };

  const connectorDto = (connector: ConnectorDefinition) => {
    const { logo, resourceDefaults: _rawDefaults, ...rest } = connector;
    const normalizedLogo = logo
      ? logo.startsWith('data:')
        ? logo
        : `data:image/png;base64,${logo}`
      : '';
    return {
      ...rest,
      logo: normalizedLogo,
      resourceDefaults: connectors.getResourceDefaults(connector.slug),
    };
  };

  const versionFor = (row: ProjectRow, requested: unknown) =>
    resolveVersion(projectVersions(store, workspaceRoot, row), requested)!;

  const reportPhase = (
    name: string,
    workflowNames: Partial<Record<'baseline' | 'first' | 'second', string>>,
  ): ReportPhase => {
    if (workflowNames.baseline === name) return 'baseline';
    if (workflowNames.first === name) return 'first';
    if (workflowNames.second === name) return 'second';
    if (/恢复重装后复扫|二次复扫|second/i.test(name)) return 'second';
    if (/首次复扫|漏洞复扫|复扫|first/i.test(name)) return 'first';
    if (/初扫|baseline/i.test(name)) return 'baseline';
    return 'other';
  };

  const summarizeVersion = (
    row: ProjectRow,
    version: ProductVersionDto,
    now: Date,
    cached?: {
      scans?: ReturnType<typeof syncScanRecords>;
      flow?: ReturnType<typeof patchWorkflow>;
      artifacts?: ReturnType<typeof listArtifacts>;
    },
  ) => {
    const scans = cached?.scans ?? syncScanRecords(store, workspaceRoot, row, now, version.id);
    const flow = cached && Object.hasOwn(cached, 'flow')
      ? cached.flow
      : patchWorkflow(workspaceRoot, row, version.id, scans);
    if (flow && version.pipelineStage !== 'release') version.pipelineStage = flow.stage;
    const artifacts = cached?.artifacts ?? listArtifacts(workspaceRoot, row.id, version.id);
    const workflowNames = workflowReportNames(workspaceRoot, row, version.id);
    const scanByFile = new Map(scans.map(scan => [scan.fileName, scan]));
    const flowCoverage = flow && 'coverageReport' in flow
      ? (flow as { coverageReport?: { name?: string } }).coverageReport
      : undefined;
    const coverageFile = flow
      ? artifacts.reports.find(file => file.name === flowCoverage?.name)
      : artifacts.reports.find(file => isPatchCoverageReportFile(file.name));
    const reports = artifacts.reports.filter(file =>
      file !== coverageFile && !isPatchCoverageReportFile(file.name));
    const linkedPatches = new Set(store.listPatchLinks(row.id, version.id).map(link => link.patchFile));
    const summary: VersionSummaryDto = {
      versionId: version.id,
      pipelineStage: version.pipelineStage,
      workflowMessage: flow?.message,
      reports: reports.map(file => ({
        file,
        phase: reportPhase(file.name, workflowNames),
        scan: scanByFile.get(file.name),
      })),
      patches: [...artifacts.patches].sort((a, b) =>
        Number(linkedPatches.has(b.name)) - Number(linkedPatches.has(a.name)) ||
        b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name)),
      ...(coverageFile ? { coverageReport: coverageFile } : {}),
    };
    return { summary, flow, scans, artifacts };
  };

  const projectSessions = (projectId: string, versionId?: string) =>
    store.listSessions(projectId).filter(session =>
      session.kind !== 'workflow' &&
      (!versionId || !session.versionId || session.versionId === versionId));

  const buildDetail = (row: ProjectRow, now: Date, requested: unknown): ProjectDetailDto => {
    const productVersions = projectVersions(store, workspaceRoot, row);
    const selectedVersionId = resolveVersion(productVersions, requested, false);
    const selected = productVersions.find(version => version.id === selectedVersionId);
    const scans = selectedVersionId ? syncScanRecords(store, workspaceRoot, row, now, selectedVersionId) : [];
    const flow = selectedVersionId ? patchWorkflow(workspaceRoot, row, selectedVersionId, scans) : undefined;
    const artifacts = selectedVersionId
      ? listArtifacts(workspaceRoot, row.id, selectedVersionId) : { reports: [], patches: [] };
    const selectedSummary = selected
      ? summarizeVersion(row, selected, now, { scans, flow, artifacts })
      : undefined;
    const versionSummaries: VersionSummaryDto[] = productVersions.map((version) =>
      version.id === selectedVersionId && selectedSummary
        ? selectedSummary.summary
        : summarizeVersion(row, version, now).summary);
    if (selected) {
      workflowService.syncProgress(
        row.id,
        selected.id,
        flow?.message,
        selected.pipelineStage === 'release',
      );
    }
    return {
      project: ownerProjectDto(row, toUtcDate(now)),
      productVersions,
      selectedVersionId,
      patchWorkflow: flow,
      scans,
      artifacts,
      patchLinks: selectedVersionId ? store.listPatchLinks(row.id, selectedVersionId) : [],
      versionSummaries,
      ...(selectedVersionId ? { remediation: buildRemediation(workspaceRoot, row.id, selectedVersionId) } : {}),
      versions: store.listVersions(row.id),
      sessions: projectSessions(row.id, selectedVersionId || undefined),
      ...(selectedVersionId ? { workflow: workflowService.state(row.id, selectedVersionId) } : {}),
      connectorJobs: store.listConnectorJobsByProject(row.id).map(jobDto),
    };
  };

  const runConnectorJob = (
    jobId: string,
    projectId: string,
    userId: number,
    connector: ConnectorDefinition,
    capability: ConnectorCapability,
    profileName: string,
    config: Record<string, unknown>,
    inputs: Record<string, unknown>,
  ): void => {
    const current = store.findConnectorJob(jobId);
    if (!current || normalizeJobStatus(current.status) !== 'queued') return;
    const startedIso = nowFn().toISOString();
    store.updateConnectorJob(jobId, { status: 'running', startedAt: startedIso, updatedAt: startedIso });
    const { promise } = connectorRuntime.runJob({
      jobId,
      connector,
      capability,
      config,
      inputs,
      profileName,
    });
    const secretInputKeys = new Set(schemaSecretKeys(capability.inputsSchema));
    const reportInputs: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(inputs)) {
      if (!secretInputKeys.has(key)) reportInputs[key] = value;
    }
    void promise
      .then((result) => {
        if (!store.findConnectorJob(jobId)) return;
        const freshProject = store.findProject(projectId);
        if (!freshProject) return;
        try {
          const report = buildConnectorReport(jobId, {
            connector,
            capability,
            profileName,
            inputs: reportInputs,
            findings: result.findings,
            startedAt: result.startedAt,
            finishedAt: result.finishedAt,
          });
          saveArtifact(workspaceRoot, projectId, 'report', report.fileName, report.buffer);
          syncScanRecords(store, workspaceRoot, freshProject, nowFn());
          const finishedIso = nowFn().toISOString();
          store.updateConnectorJob(jobId, {
            status: 'succeeded',
            findingsCount: report.totalFindings,
            severityJson: JSON.stringify(report.severity),
            reportFile: report.fileName,
            error: '',
            startedAt: result.startedAt,
            finishedAt: result.finishedAt,
            updatedAt: finishedIso,
          });
          const stage = normalizePipelineStage(freshProject.pipeline_stage || 'vuln_scan') ?? 'vuln_scan';
          store.addVersion(projectId, userId, {
            action: 'scan',
            stage,
            status: freshProject.status,
            note: `${connector.name} 扫描完成：发现 ${report.totalFindings} 项风险（严重 ${report.severity.critical} / 高危 ${report.severity.high} / 中危 ${report.severity.medium} / 低危 ${report.severity.low} / 信息 ${report.severity.info}）`,
            createdAt: finishedIso,
          });
        } catch (error) {
          const finishedIso = nowFn().toISOString();
          store.updateConnectorJob(jobId, {
            status: 'failed',
            error: `生成扫描报告失败：${errorMessage(error)}`,
            finishedAt: finishedIso,
            updatedAt: finishedIso,
          });
        }
      })
      .catch((error: unknown) => {
        if (!store.findConnectorJob(jobId)) return;
        const finishedIso = nowFn().toISOString();
        const canceled = error instanceof ConnectorRunError && error.code === 'canceled';
        store.updateConnectorJob(jobId, {
          status: canceled ? 'canceled' : 'failed',
          error: errorMessage(error),
          finishedAt: finishedIso,
          updatedAt: finishedIso,
        });
      });
  };

  // ---- health ----

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: nowFn().toISOString() });
  });

  // ---- auth ----

  app.post('/api/auth/register', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: '用户名需为 3-32 位字母、数字、下划线、点或短横线' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: '密码长度至少 6 位' });
      return;
    }
    if (store.findUserByUsername(username)) {
      res.status(409).json({ error: '用户名已存在' });
      return;
    }
    if (body.workbench === true && !workbenchAccessAllowed(req)) {
      res.status(403).json({ error: '工作台仅限本机访问' });
      return;
    }
    const isAdmin = store.countUsers() === 0;
    const workbench = body.workbench === true || !isAdmin;
    const row = store.createUser(username, hashPassword(password), isAdmin, nowFn().toISOString());
    const token = issueSession(req, res, row, workbench);
    res.status(201).json({
      token,
      user: toUserDto(row),
      workbenchPort: workbench ? Number(process.env.DSH_WEB_PORT || 3080) : undefined,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const row = username ? store.findUserByUsername(username) : undefined;
    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: '用户名或密码错误' });
      return;
    }
    if (body.workbench === true && !workbenchAccessAllowed(req)) {
      res.status(403).json({ error: '工作台仅限本机访问' });
      return;
    }
    // Any authenticated project account may enter the shared DSH workbench;
    // ordinary accounts enter it by default so AI collaboration is native DSH.
    const workbench = body.workbench === true || !row.is_admin;
    if (row.must_change_password || (workbench && password === 'Admin@12345')) {
      const replacement = body.newPassword;
      if (typeof replacement !== 'string' || replacement.trim().length < 12 || replacement === password) {
        res.status(428).json({ error: '请设置至少 12 位的新密码，且不能与当前密码相同。' });
        return;
      }
      store.transaction(() => {
        store.db.prepare('UPDATE portal_users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(replacement), row.id);
        store.db.prepare('DELETE FROM portal_sessions WHERE user_id = ?').run(row.id);
      });
    }
    const token = issueSession(req, res, row, workbench);
    res.json({ token, user: toUserDto(row), workbenchPort: workbench ? Number(process.env.DSH_WEB_PORT || 3080) : undefined });
  });

  app.post('/api/auth/logout', (req, res) => {
    revoke(req, res);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/user/me', requireAuth, (_req, res) => {
    const auth = res.locals.auth as AuthInfo;
    res.json({ user: auth.user });
  });

  // ---- user projects ----

  app.get('/api/user/projects', requireAuth, (_req, res) => {
    const today = toUtcDate(nowFn());
    const versionNumbers = store.listVersionNumbers();
    const projects = store
      .listAllProjects()
      .map(row => ({ ...ownerProjectDto(row, today), versionNumbers: versionNumbers.get(row.id) ?? [] }));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ projects });
  });

  app.post('/api/user/projects/create', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const { input, error } = readProjectFields((req.body ?? {}) as Record<string, unknown>, true);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    const now = nowFn();
    const nowIso = now.toISOString();
    const lifecycleStatus = input.lifecycleStatus || 'in_progress';
    const status = input.status || 'in_progress';
    const stage = (input.pipelineStage as PipelineStage | undefined) || 'vuln_scan';
    const completed =
      lifecycleStatus === 'completed' || status === 'patch_released' ? nowIso : null;
    const id = randomUUID();
    mkdirSync(workspaceRoot, { recursive: true });
    mkdirSync(projectWorkspaceDir(workspaceRoot, id), { mode: 0o700 });
    try {
      store.transaction(() => {
        const row = store.insertProject({
          id,
          userId: auth.user.id,
          name: input.name!,
          product: input.product || '',
          version: input.version || '',
          baselineVersion: input.baselineVersion || '',
          hardwareModel: input.hardwareModel || '',
          status,
          team: input.team || '',
          owner: input.owner ?? auth.user.username,
          planDueAt: input.planDueAt || '',
          blockerReason: input.blockerReason || '',
          lifecycleStatus,
          completedAt: completed,
          pendingTasks: input.pendingTasks ?? 0,
          description: input.description || '',
          pipelineStage: stage,
          stageUpdatedAt: nowIso,
          envName: input.envName || '',
          envUrl: input.envUrl || '',
          sshUsername: input.sshUsername || '',
          sshPassword: input.sshPassword || '',
          envRemark: input.envRemark || '',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        ensureProjectWorkspace(workspaceRoot, row.id);
        store.addVersion(row.id, auth.user.id, {
          action: 'create',
          stage,
          status,
          note: '创建项目',
          createdAt: nowIso,
        });
      });
    } catch (error) {
      deleteWorkspace(workspaceRoot, id);
      throw error;
    }
    const row = store.findProject(id)!;
    res.status(201).json({ project: ownerProjectDto(row, toUtcDate(now)) });
  });

  app.post('/api/user/projects/update', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim() : typeof body.projectId === 'string' ? body.projectId.trim() : '';
    if (!id) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const existing = store.findProject(id);
    if (!existing) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const { input, error } = readProjectFields(body, false);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    const now = nowFn();
    const nowIso = now.toISOString();
    const previousStage = normalizePipelineStage(existing.pipeline_stage || 'vuln_scan') ?? 'vuln_scan';
    const cardStage = input.pipelineStage as PipelineStage | undefined;
    const stageChanged = cardStage !== undefined && cardStage !== previousStage;
    if (stageChanged) {
      input.stageUpdatedAt = nowIso;
    }
    const becomesCompleted =
      input.lifecycleStatus === 'completed' || input.status === 'patch_released';
    if (becomesCompleted && !existing.completed_at) {
      input.completedAt = nowIso;
    }
    if (input.version !== undefined && input.version !== (existing.version || '')) {
      syncLegacyVersionNumber(store, workspaceRoot, existing, input.version, nowIso);
    }
    const row = store.updateProject(id, auth.user.id, input);
    if (!row) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const stage = normalizePipelineStage(row.pipeline_stage || 'vuln_scan') ?? 'vuln_scan';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    store.addVersion(row.id, auth.user.id, {
      action: stageChanged ? 'stage' : 'update',
      stage,
      status: row.status,
      note:
        note ||
        (stageChanged
          ? `流程阶段更新为「${PIPELINE_STAGE_LABELS[stage]}」`
          : '更新项目信息'),
      createdAt: nowIso,
    });
    res.json({ project: ownerProjectDto(row, toUtcDate(now)) });
  });

  const deleteProjectHandler: RequestHandler = (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id =
      typeof req.params.id === 'string'
        ? req.params.id
        : typeof body.id === 'string'
          ? body.id
          : typeof body.projectId === 'string'
            ? body.projectId
            : typeof req.query.id === 'string'
              ? req.query.id
              : '';
    if (!id) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const removed = store.deleteProject(id, auth.user.id);
    if (!removed) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    deleteWorkspace(workspaceRoot, id);
    res.json({ ok: true });
  };

  app.post('/api/user/projects/delete', requireAuth, deleteProjectHandler);
  app.delete('/api/user/projects/:id', requireAuth, deleteProjectHandler);

  app.get('/api/user/projects/detail', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!id) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const row = store.findProject(id);
    if (!row) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildDetail(row, nowFn(), req.query.versionId));
  });

  for (const action of ['create', 'update', 'delete'] as const) {
    app.post(`/api/user/projects/versions/${action}`, requireAuth, (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const projectId = typeof body.projectId === 'string' ? body.projectId : '';
      const project = store.findProject(projectId);
      if (!project) {
        res.status(404).json({ error: '项目不存在' });
        return;
      }
      const result = writeProductVersion(store, workspaceRoot, project, action, body, nowFn().toISOString());
      res.status(action === 'create' ? 201 : 200).json(result);
    });
  }

  app.post('/api/user/projects/versions/stage', requireAuth, (req, res) => {
    const body = req.body ?? {};
    const user = (res.locals.auth as AuthInfo).user;
    const project = store.findProject(String(body.projectId ?? ''));
    if (!project) throw new WorkspaceError('项目不存在', 404);
    if (typeof body.versionId !== 'string' || !body.versionId) throw new WorkspaceError('请指定项目版本');
    const stage = typeof body.pipelineStage === 'string' ? normalizePipelineStage(body.pipelineStage) : null;
    if (!stage) throw new WorkspaceError('无效的流程阶段');
    const current = projectVersions(store, workspaceRoot, project).find(version => version.id === body.versionId);
    if (!current) throw new WorkspaceError('该项目下不存在此版本', 404);
    if (stage === 'release' && patchWorkflow(workspaceRoot, project, current.id)) {
      throw new WorkspaceError('请通过发布版本操作校验复扫记录', 409);
    }
    if (current.pipelineStage !== stage) {
      const now = nowFn().toISOString();
      store.transaction(() => {
        store.setProductVersionStage(project.id, current.id, stage, now);
        if (stage === 'release') {
          workflowService.complete(project.id, current.id, '漏洞处理流程已完成并发布', now);
        }
        store.addVersion(project.id, user.id, {
          action: 'stage', productVersionId: current.id, stage, status: project.status,
          note: `流程阶段更新为「${PIPELINE_STAGE_LABELS[stage]}」`, createdAt: now,
        });
      });
    }
    res.json({ ok: true });
  });

  // ---- scans & artifacts ----

  app.get('/api/user/projects/scans', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!id) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const row = store.findProject(id);
    if (!row) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const versionId = resolveVersion(projectVersions(store, workspaceRoot, row), req.query.versionId, false);
    const scans = versionId ? syncScanRecords(store, workspaceRoot, row, nowFn(), versionId) : [];
    res.setHeader('Cache-Control', 'no-store');
    res.json({ scans, versionId });
  });

  app.post('/api/user/projects/scans/labels', requireAuth, (req, res) => {
    const body = req.body ?? {};
    const project = store.findProject(String(body.projectId ?? ''));
    if (!project) throw new WorkspaceError('项目不存在', 404);
    const versionId = versionFor(project, body.versionId);
    const scan = store.findScan(String(body.scanId ?? ''));
    if (!scan || scan.project_id !== project.id || scan.version_id !== versionId) {
      throw new WorkspaceError('当前版本下不存在该记录', 404);
    }
    const { scanDate, scanTool } = body;
    if (typeof scanDate !== 'string' || (scanDate && (!isYmd(scanDate) || !Number.isFinite(Date.parse(scanDate))
        || new Date(scanDate).toISOString().slice(0, 10) !== scanDate))) {
      throw new WorkspaceError('请填写有效的扫描日期');
    }
    if (typeof scanTool !== 'string' || scanTool.trim().length > 80) {
      throw new WorkspaceError('扫描工具名称不能超过 80 个字符');
    }
    store.setReportLabels(scan.id, scanDate, scanTool.trim());
    res.json({ ok: true });
  });

  app.post('/api/user/projects/scans/delete', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId =
      typeof body.projectId === 'string'
        ? body.projectId
        : typeof body.id === 'string'
          ? body.id
          : '';
    const scanId = typeof body.scanId === 'string' ? body.scanId : '';
    if (!projectId || !scanId) {
      res.status(400).json({ error: '缺少项目或扫描记录 id' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const versionId = versionFor(project, body.versionId);
    const scan = store.findScan(scanId);
    if (!scan || scan.project_id !== project.id || scan.version_id !== versionId) {
      res.status(404).json({ error: '扫描记录不存在' });
      return;
    }
    deleteArtifact(workspaceRoot, project.id, 'report', scan.file_name, versionId);
    store.deleteScan(scan.id, project.id);
    store.removePatchLinksByFile(project.id, scan.file_name, versionId, 'report');
    res.json({ ok: true });
  });

  app.post('/api/user/projects/artifacts/upload', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId =
      typeof body.projectId === 'string'
        ? body.projectId
        : typeof body.id === 'string'
          ? body.id
          : typeof req.query.id === 'string'
            ? req.query.id
            : '';
    const kind = parseKind(body.kind ?? req.query.kind);
    const fileName = typeof body.fileName === 'string' ? body.fileName : '';
    if (!projectId) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    if (!kind) {
      res.status(400).json({ error: 'type 需为 report 或 patch' });
      return;
    }
    if (!fileName.trim()) {
      res.status(400).json({ error: '缺少文件名' });
      return;
    }
    const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : '';
    if (!contentBase64) {
      res.status(400).json({ error: '缺少文件内容' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const data = Buffer.from(contentBase64, 'base64');
    if (data.length === 0) {
      res.status(400).json({ error: '文件内容为空' });
      return;
    }
    const versionId = versionFor(project, body.versionId);
    const artifact = saveArtifact(workspaceRoot, project.id, kind, fileName, data, versionId);
    if (kind === 'report' && isScanReportFile(artifact.name)) {
      const scans = syncScanRecords(store, workspaceRoot, project, nowFn(), versionId);
      res.status(201).json({ artifact, scans });
      return;
    }
    res.status(201).json({ artifact });
  });

  app.get('/api/user/projects/artifacts/download', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const projectId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const kind = parseKind(req.query.kind);
    const fileName = typeof req.query.name === 'string' ? req.query.name : '';
    if (!projectId || !kind || !fileName.trim()) {
      res.status(400).json({ error: '缺少文件参数' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const versionId = versionFor(project, req.query.versionId);
    const target = artifactPath(workspaceRoot, project.id, kind, fileName, versionId);
    if (!existsSync(target)) {
      res.status(404).json({ error: '文件不存在' });
      return;
    }
    const data = readFileSync(target);
    const safeName = sanitizeFileName(fileName);
    if (isDshOwner) res.setHeader('Content-Security-Policy', 'sandbox');
    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', mimeFor(safeName));
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.send(data);
  });

  app.post('/api/user/projects/artifacts/delete', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId =
      typeof body.projectId === 'string'
        ? body.projectId
        : typeof body.id === 'string'
          ? body.id
          : '';
    const kind = parseKind(body.kind);
    const fileName = typeof body.name === 'string' ? body.name : typeof body.fileName === 'string' ? body.fileName : '';
    if (!projectId || !kind || !fileName.trim()) {
      res.status(400).json({ error: '缺少文件参数' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const safeName = sanitizeFileName(fileName);
    const versionId = versionFor(project, body.versionId);
    const removed = deleteArtifact(workspaceRoot, project.id, kind, safeName, versionId);
    if (!removed) {
      res.status(404).json({ error: '文件不存在' });
      return;
    }
    if (kind === 'report') store.deleteScanByFile(project.id, safeName, versionId);
    store.removePatchLinksByFile(project.id, safeName, versionId, kind);
    res.json({ ok: true });
  });

  app.post('/api/user/projects/patch-links/add', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId = typeof body.projectId === 'string' ? body.projectId : typeof body.id === 'string' ? body.id : '';
    const patchFile = typeof body.patchFile === 'string' ? body.patchFile : '';
    const reportFile = typeof body.reportFile === 'string' ? body.reportFile : '';
    if (!projectId || !patchFile.trim() || !reportFile.trim()) {
      res.status(400).json({ error: '缺少补丁或报告文件' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const versionId = versionFor(project, body.versionId);
    const artifacts = listArtifacts(workspaceRoot, project.id, versionId);
    const safePatch = sanitizeFileName(patchFile);
    const safeReport = sanitizeFileName(reportFile);
    if (!artifacts.patches.some((item) => item.name === safePatch)) {
      res.status(400).json({ error: '补丁文件不存在' });
      return;
    }
    if (!artifacts.reports.some((item) => item.name === safeReport)) {
      res.status(400).json({ error: '报告文件不存在' });
      return;
    }
    const link = store.addPatchLink(project.id, safePatch, safeReport, nowFn().toISOString(), versionId);
    res.status(201).json({ link });
  });

  app.post('/api/user/projects/patch-links/remove', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId = typeof body.projectId === 'string' ? body.projectId : typeof body.id === 'string' ? body.id : '';
    const linkId = Number(body.linkId ?? body.id);
    if (!projectId || !Number.isFinite(linkId)) {
      res.status(400).json({ error: '缺少关联记录参数' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const removed = store.removePatchLink(linkId, project.id, versionFor(project, body.versionId));
    if (!removed) {
      res.status(404).json({ error: '关联记录不存在' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/user/projects/release', requireAuth, async (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId = typeof body.projectId === 'string' ? body.projectId : typeof body.id === 'string' ? body.id : '';
    if (!projectId) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const versionId = versionFor(project, body.versionId);
    const artifacts = listArtifacts(workspaceRoot, project.id, versionId);
    let safePatch = '';
    let safeReport = '';
    if (typeof body.patchFile === 'string' && body.patchFile.trim()) {
      safePatch = sanitizeFileName(body.patchFile);
      if (!artifacts.patches.some((item) => item.name === safePatch)) {
        res.status(400).json({ error: '补丁文件不存在' });
        return;
      }
    }
    if (typeof body.reportFile === 'string' && body.reportFile.trim()) {
      safeReport = sanitizeFileName(body.reportFile);
      if (!artifacts.reports.some((item) => item.name === safeReport)) {
        res.status(400).json({ error: '报告文件不存在' });
        return;
      }
    }
    await verifyRelease(workspaceRoot, project, versionId, safePatch, safeReport);
    const now = nowFn();
    const nowIso = now.toISOString();
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 500)
        : safePatch
          ? `发布项目并关联补丁 ${safePatch}`
          : '发布项目（补丁已发布）';
    const result = store.transaction(() => {
      if (safePatch && safeReport) {
        store.addPatchLink(project.id, safePatch, safeReport, nowIso, versionId);
      }
      store.setProductVersionStage(project.id, versionId, 'release', nowIso);
      workflowService.complete(project.id, versionId, '漏洞处理流程已完成并发布', nowIso);
      // Preserve the project-level completion used by the dashboard and older API clients.
      const updated = store.updateProject(project.id, auth.user.id, {
        status: 'patch_released',
        lifecycleStatus: 'completed',
        pipelineStage: 'release',
        stageUpdatedAt: nowIso,
        completedAt: project.completed_at || nowIso,
      });
      if (!updated) throw new WorkspaceError('项目不存在', 404);
      const version = store.addVersion(project.id, auth.user.id, {
        action: 'release', productVersionId: versionId, stage: 'release', status: 'patch_released',
        note, createdAt: nowIso,
      });
      return { project: ownerProjectDto(updated, toUtcDate(now)), version };
    });
    res.json(result);
  });

  // ---- versions & sessions ----

  app.get('/api/user/projects/versions', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!id) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const project = store.findProject(id);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    res.json({ productVersions: projectVersions(store, workspaceRoot, project), versions: store.listVersions(project.id) });
  });

  app.get('/api/user/projects/sessions', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const versionId = typeof req.query.versionId === 'string' ? req.query.versionId.trim() : '';
    if (!id) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const project = store.findProject(id);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    res.json({ sessions: projectSessions(project.id, versionId || undefined) });
  });

  app.get('/api/user/sessions/messages', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';
    if (!sessionId) {
      res.status(400).json({ error: '缺少会话 id' });
      return;
    }
    const session = store.findSession(sessionId);
    if (!session) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      session: {
        id: session.id,
        projectId: session.projectId,
        title: session.title,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        messageCount: session.messageCount,
        ...(session.versionId ? { versionId: session.versionId } : {}),
        ...(session.kind ? { kind: session.kind } : {}),
      },
      messages: store.listMessages(sessionId),
    });
  });

  // ---- connectors (oasm-connectors: nessus / trivy) ----

  // The bundled catalog is read-only. It does not register additional runtime connectors.
  const catalog = new ConnectorRegistry(resolve(serverDir, 'resources/connectors/manifest.json'));
  const readInventory = createInventoryReader();
  app.post('/api/user/connectors/inventory', requireAuth, (req, res) => {
    const { user } = res.locals.auth as AuthInfo;
    const { slug, kind, label, owner, status, version, revision } = req.body ?? {};
    if (typeof slug !== 'string' || !(catalog.get(slug) || connectors.get(slug)) ||
        !['mcp', 'container'].includes(kind) || !['unknown', 'online', 'offline'].includes(status) ||
        typeof label !== 'string' || !label.trim() || label.length > 80 ||
        typeof owner !== 'string' || owner.length > 64 ||
        typeof version !== 'string' || version.length > 40) {
      res.status(400).json({ error: '请检查档案名称、类型和状态' });
      return;
    }
    const latest = store.inventoryHistory(user.id, slug)[0];
    if (revision !== (latest?.id ?? 0)) {
      res.status(409).json({ error: '档案已更新，请刷新后重试' });
      return;
    }
    store.recordInventory(user.id, slug, {
      kind, label: label.trim(), owner: owner.trim(),
      status: kind === 'mcp' ? status : 'unknown',
      version: kind === 'mcp' ? version.trim() : '',
    }, nowFn().toISOString());
    res.setHeader('Cache-Control', 'no-store');
    res.json({ history: store.inventoryHistory(user.id, slug) });
  });

  app.get('/api/user/connectors/catalog', requireAuth, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const entries = new Map([...catalog.list(), ...connectors.list()].map(item => [item.slug, item]));
    const images = await readInventory();
    res.json({
      inventoryKnown: images !== null,
      entries: Array.from(entries.values(), entry => {
        const { slug, name, version, author, shortDescription, description, logo } = connectorDto(entry);
        return {
          slug, name, version, author, shortDescription, description, logo,
          defaultKind: slug === 'nessus' ? 'mcp' : 'container',
          history: store.inventoryHistory((res.locals.auth as AuthInfo).user.id, slug),
          registered: !!connectors.get(slug),
          installed: images?.has(entry.image) ?? null,
        };
      }),
    });
  });

  app.get('/api/user/connectors', requireAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      connectors: connectors.list().map(connectorDto),
      warnings: connectors.warnings,
    });
  });

  app.get('/api/user/connectors/profiles', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const slug = typeof req.query.slug === 'string' ? req.query.slug.trim() : '';
    if (slug && !connectors.get(slug)) {
      res.status(404).json({ error: '连接器不存在' });
      return;
    }
    const profiles = store
      .listConnectorProfiles(auth.user.id, slug || undefined)
      .map(profileDto);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ profiles });
  });

  app.post('/api/user/connectors/profiles/create', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const slug = typeof body.connectorSlug === 'string' ? body.connectorSlug.trim() : '';
    const connector = connectors.get(slug);
    if (!connector) {
      res.status(400).json({ error: '连接器不存在' });
      return;
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80) {
      res.status(400).json({ error: '配置名称需为 1-80 个字符' });
      return;
    }
    if (store.findConnectorProfileByName(auth.user.id, slug, name)) {
      res.status(409).json({ error: '同名配置档案已存在' });
      return;
    }
    const rawConfig = body.config && typeof body.config === 'object' && !Array.isArray(body.config)
      ? (body.config as Record<string, unknown>)
      : {};
    const validation = connectors.validateConfig(slug, rawConfig);
    if (!validation.ok) {
      res.status(400).json({ error: validation.errors.join('；'), errors: validation.errors });
      return;
    }
    const existing = store.listConnectorProfiles(auth.user.id, slug);
    const wantDefault = body.isDefault === true || existing.length === 0;
    const row = store.createConnectorProfile({
      userId: auth.user.id,
      connectorSlug: slug,
      name,
      configJson: JSON.stringify(validation.value),
      isDefault: wantDefault,
      at: nowFn().toISOString(),
    });
    res.status(201).json({ profile: profileDto(row) });
  });

  app.post('/api/user/connectors/profiles/update', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: '缺少配置档案 id' });
      return;
    }
    const existing = store.findConnectorProfile(id, auth.user.id);
    if (!existing) {
      res.status(404).json({ error: '配置档案不存在' });
      return;
    }
    const slug = existing.connector_slug;
    const connector = connectors.get(slug);
    if (!connector) {
      res.status(400).json({ error: '连接器不存在' });
      return;
    }
    let nextName: string | undefined;
    if (body.name !== undefined) {
      nextName = typeof body.name === 'string' ? body.name.trim() : '';
      if (!nextName || nextName.length > 80) {
        res.status(400).json({ error: '配置名称需为 1-80 个字符' });
        return;
      }
      const duplicate = store.findConnectorProfileByName(auth.user.id, slug, nextName);
      if (duplicate && duplicate.id !== id) {
        res.status(409).json({ error: '同名配置档案已存在' });
        return;
      }
    }
    let nextConfigJson: string | undefined;
    if (body.config !== undefined) {
      if (!body.config || typeof body.config !== 'object' || Array.isArray(body.config)) {
        res.status(400).json({ error: '配置内容格式无效' });
        return;
      }
      const incoming = { ...(body.config as Record<string, unknown>) };
      const previous = parseJsonObject(existing.config_json);
      for (const key of schemaSecretKeys(connector.configSchema)) {
        const incomingValue = incoming[key];
        if (
          (incomingValue === undefined || incomingValue === '') &&
          typeof previous[key] === 'string' &&
          (previous[key] as string).length > 0
        ) {
          incoming[key] = previous[key];
        }
      }
      const validation = connectors.validateConfig(slug, incoming);
      if (!validation.ok) {
        res.status(400).json({ error: validation.errors.join('；'), errors: validation.errors });
        return;
      }
      nextConfigJson = JSON.stringify(validation.value);
    }
    const isDefault = typeof body.isDefault === 'boolean' ? body.isDefault : undefined;
    const updated = store.updateConnectorProfile(id, auth.user.id, {
      name: nextName,
      configJson: nextConfigJson,
      isDefault,
      at: nowFn().toISOString(),
    });
    if (!updated) {
      res.status(404).json({ error: '配置档案不存在' });
      return;
    }
    res.json({ profile: profileDto(updated) });
  });

  app.post('/api/user/connectors/profiles/delete', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: '缺少配置档案 id' });
      return;
    }
    const removed = store.deleteConnectorProfile(id, auth.user.id);
    if (!removed) {
      res.status(404).json({ error: '配置档案不存在' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/user/connectors/jobs', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId =
      typeof body.projectId === 'string'
        ? body.projectId.trim()
        : typeof body.id === 'string'
          ? body.id.trim()
          : '';
    if (!projectId) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const slug = typeof body.connectorSlug === 'string' ? body.connectorSlug.trim() : '';
    const connector = connectors.get(slug);
    if (!connector) {
      res.status(400).json({ error: '连接器不存在' });
      return;
    }
    const capabilityName =
      typeof body.capability === 'string' && body.capability.trim()
        ? body.capability.trim()
        : undefined;
    const capability = connectors.getCapability(slug, capabilityName);
    if (!capability) {
      res.status(400).json({ error: '连接器能力不存在' });
      return;
    }
    const profileId = Number(body.profileId);
    if (!Number.isInteger(profileId) || profileId <= 0) {
      res.status(400).json({ error: '请选择配置档案' });
      return;
    }
    const profile = store.findConnectorProfile(profileId, auth.user.id);
    if (!profile) {
      res.status(404).json({ error: '配置档案不存在' });
      return;
    }
    if (profile.connector_slug !== slug) {
      res.status(400).json({ error: '配置档案与连接器不匹配' });
      return;
    }
    const rawInputs =
      body.inputs && typeof body.inputs === 'object' && !Array.isArray(body.inputs)
        ? (body.inputs as Record<string, unknown>)
        : {};
    const validation = connectors.validateInputs(slug, capability.name, rawInputs);
    if (!validation.ok) {
      res.status(400).json({ error: validation.errors.join('；'), errors: validation.errors });
      return;
    }
    const jobId = randomUUID().replaceAll('-', '');
    const at = nowFn().toISOString();
    const storedInputs: Record<string, unknown> = { ...validation.value };
    for (const key of schemaSecretKeys(capability.inputsSchema)) {
      if (storedInputs[key] !== undefined) storedInputs[key] = '';
    }
    const row = store.insertConnectorJob({
      id: jobId,
      projectId: project.id,
      userId: auth.user.id,
      connectorSlug: slug,
      profileId: profile.id,
      profileName: profile.name,
      inputsJson: JSON.stringify(storedInputs),
      status: 'queued',
      createdAt: at,
    });
    res.status(202).json({ job: jobDto(row) });
    const fullConfig = parseJsonObject(profile.config_json);
    setImmediate(() => {
      runConnectorJob(
        jobId,
        project.id,
        auth.user.id,
        connector,
        capability,
        profile.name,
        fullConfig,
        validation.value,
      );
    });
  });

  app.get('/api/user/connectors/jobs', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const projectId =
      typeof req.query.projectId === 'string'
        ? req.query.projectId.trim()
        : typeof req.query.id === 'string'
          ? req.query.id.trim()
          : '';
    if (!projectId) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ jobs: store.listConnectorJobsByProject(project.id).map(jobDto) });
  });

  app.post('/api/user/connectors/jobs/cancel', requireAuth, (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : '';
    if (!jobId) {
      res.status(400).json({ error: '缺少任务 id' });
      return;
    }
    const row = store.findConnectorJob(jobId);
    if (!row || row.user_id !== auth.user.id) {
      res.status(404).json({ error: '任务不存在' });
      return;
    }
    const project = store.findProjectByUser(row.project_id, auth.user.id);
    if (!project) {
      res.status(404).json({ error: '任务不存在' });
      return;
    }
    const status = normalizeJobStatus(row.status);
    if (status !== 'queued' && status !== 'running') {
      res.status(409).json({ error: '任务已结束', job: jobDto(row) });
      return;
    }
    connectorRuntime.cancel(jobId);
    const at = nowFn().toISOString();
    store.updateConnectorJob(jobId, {
      status: 'canceled',
      error: '任务已取消',
      finishedAt: at,
      updatedAt: at,
    });
    const updated = store.findConnectorJob(jobId)!;
    res.json({ job: jobDto(updated) });
  });

  // ---- admin dashboard ----

  app.get('/api/admin/projects/dashboard', requireAuth, (req, res) => {
    const rangeRaw = req.query.range;
    const rangeDays = rangeRaw === '90' ? 90 : 30;
    const now = nowFn();
    const today = toUtcDate(now);
    const records = store.listAllProjects().map((row) => toProjectRecord(row, today));
    const snapshot = computeSnapshot(records, rangeDays, now);
    res.setHeader('Cache-Control', 'no-store');
    res.json(snapshot);
  });

  const remindHandler: RequestHandler = (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id =
      typeof req.query.id === 'string'
        ? req.query.id
        : typeof body.id === 'string'
          ? body.id
          : '';
    if (!id) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    const now = nowFn();
    const nowIso = now.toISOString();
    const row = store.updateRemind(id, nowIso);
    if (!row) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    res.json({ project: projectDto(row, toUtcDate(now)) });
  };

  app.get('/api/admin/projects/remind', isDshOwner ? requireAdmin : requireAuthBearer, remindHandler);
  app.post('/api/admin/projects/remind', isDshOwner ? requireAdmin : requireAuthBearer, remindHandler);

  const settingsHandler: RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const before = ai.settings();
      const writing = req.method === 'POST';
      const settings = writing ? await ai.updateSettings(req.body ?? null) : before;
      if (writing && req.body.kind === 'mcp' && before.revision !== settings.revision) {
        const { user } = res.locals.auth as AuthInfo;
        const name = req.body.name;
        const previous = before.mcp?.find(item => item.name === name);
        const current = settings.mcp?.find(item => item.name === name);
        const action = !current ? '删除' : !previous ? '添加' : previous.url !== current.url
          ? '编辑' : previous.enabled !== current.enabled ? (current.enabled ? '启用' : '停用') : '编辑';
        store.recordMcpChange(user.username, name, action, nowFn().toISOString());
      }
      res.json({ ...settings, changes: store.recentMcpChanges() });
    } catch (error) {
      if (error instanceof SettingsError) res.status(400).json({ error: error.message });
      else res.status(500).json({ error: '无法读写 Harness 配置，请检查文件格式及目录权限' });
    }
  };
  app.get('/api/admin/harness', requireAdminBearer, settingsHandler);
  app.post('/api/admin/harness', requireAdminBearer, settingsHandler);

  // ---- AI assistant (DeepSeek Harness SDK) ----

  app.get('/api/ai/status', requireAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(ai.status());
  });

  app.get('/api/user/ai/status', requireAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(ai.status());
  });

  app.post('/api/ai/chat', requireAdmin, async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: '消息不能为空' });
      return;
    }
    if (message.length > 8000) {
      res.status(400).json({ error: '消息过长（最多 8000 字符）' });
      return;
    }
    const rawSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    if (rawSessionId && !isValidSessionId(rawSessionId)) {
      res.status(400).json({ error: 'sessionId 格式无效' });
      return;
    }

    const config = ai.status();
    if (!config.configured) {
      res.status(503).json({
        error: 'DSH 运行时尚未配置',
        missing: config.missing,
        hint: config.hint,
      });
      return;
    }

    let context: string | undefined;
    if (!rawSessionId) {
      const now = nowFn();
      const today = toUtcDate(now);
      const records = store.listAllProjects().map((row) => toProjectRecord(row, today));
      context = buildAiContext(computeSnapshot(records, 30, now));
    }

    const sessionId = rawSessionId || undefined;
    const wantsStream = String(req.headers.accept || '').includes('text/event-stream');
    if (!wantsStream) {
      try {
        const result = await ai.chat({ message, sessionId, context });
        res.json(result);
      } catch (error) {
        res.status(502).json({ error: `DSH 调用失败：${errorMessage(error)}` });
      }
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const send = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await ai.chat({
        message,
        sessionId,
        context,
        onDelta: (text) => send('delta', { text }),
      });
      send('done', result);
    } catch (error) {
      send('error', { error: `DSH 调用失败：${errorMessage(error)}` });
    } finally {
      res.end();
    }
  });

  const listSessions = store.db.prepare(`
    SELECT session_id FROM dsh_version_sessions WHERE project_id=? AND version_id=? ORDER BY rowid
  `);
  app.post('/api/user/projects/version-sessions', requireAuth, (req, res) => {
    const { projectId, versionId, sessionId } = req.body ?? {};
    const user = (res.locals.auth as AuthInfo).user;
    const project = typeof projectId === 'string' && store.findProject(projectId);
    if (!project || !store.listProductVersions(project.id).some(v => v.id === versionId)) {
      return res.status(404).json({ error: '版本不存在' });
    }
    if (sessionId !== undefined) {
      if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 128) return res.sendStatus(400);
      store.db.prepare(`INSERT INTO dsh_version_sessions(session_id, project_id, version_id)
        VALUES (?, ?, ?) ON CONFLICT(session_id) DO NOTHING`).run(sessionId, projectId, versionId);
    }
    const ids = listSessions.all(projectId, versionId).map(row => row.session_id);
    if (sessionId && !ids.includes(sessionId)) return res.status(409).json({ error: '会话已属于其他版本' });
    res.json({ ids });
  });

  app.post('/api/user/projects/ai-version', requireAuth, (req, res) => {
    const { projectId, versionId } = req.body ?? {};
    const user = (res.locals.auth as AuthInfo).user;
    const project = typeof projectId === 'string' && store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const selected = resolveVersion(projectVersions(store, workspaceRoot, project), versionId, false);
    if (selected) {
      store.db.prepare(`INSERT INTO project_ai_versions(project_id, version_id) VALUES (?, ?)
        ON CONFLICT(project_id) DO UPDATE SET version_id=excluded.version_id`).run(project.id, selected);
    }
    res.json({ versionId: selected });
  });

  const workflowError = (res: Response, error: unknown) => {
    if (error instanceof WorkflowError) {
      res.status(error.status).json({ error: error.message, ...error.extra });
      return;
    }
    if (error instanceof WorkspaceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: `漏洞处理流程操作失败：${errorMessage(error)}` });
  };

  const workflowScope = (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const query = req.query as Record<string, unknown>;
    const rawProjectId = body.projectId ?? query.projectId ?? body.id ?? query.id;
    const rawVersionId = body.versionId ?? query.versionId;
    const projectId = typeof rawProjectId === 'string' ? rawProjectId.trim() : '';
    if (!projectId) {
      res.status(400).json({ error: '缺少项目 id' });
      return null;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return null;
    }
    const versions = projectVersions(store, workspaceRoot, project);
    const versionId = resolveVersion(versions, typeof rawVersionId === 'string' && rawVersionId.trim() || undefined, false);
    if (!versionId) {
      res.status(400).json({ error: '请先新建项目版本' });
      return null;
    }
    const version = versions.find(item => item.id === versionId)!;
    return { project, version, userId: auth.user.id };
  };

  app.get('/api/user/projects/workflow/status', requireAuth, (req, res) => {
    try {
      const scope = workflowScope(req, res);
      if (!scope) return;
      res.setHeader('Cache-Control', 'no-store');
      const progress = summarizeVersion(scope.project, scope.version, nowFn());
      const workflow = workflowService.syncProgress(
        scope.project.id,
        scope.version.id,
        progress.flow?.message,
        scope.version.pipelineStage === 'release',
      );
      res.json({
        workflow,
        summary: progress.summary,
        patchWorkflow: progress.flow,
        scans: progress.scans,
        artifacts: progress.artifacts,
        remediation: buildRemediation(workspaceRoot, scope.project.id, scope.version.id),
      });
    } catch (error) {
      workflowError(res, error);
    }
  });

  app.post('/api/user/projects/workflow/patch-review', requireAuth, (req, res) => {
    try {
      const scope = workflowScope(req, res);
      if (!scope) return;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const action = body.action === 'accept' || body.action === 'rework' ? body.action : null;
      if (!action) throw new WorkspaceError('请选择确认接收当前补丁或指出补丁不足', 400);
      const feedback = typeof body.feedback === 'string' ? body.feedback : '';
      const now = nowFn();
      const resolved = resolvePatchReview(
        workspaceRoot,
        scope.project,
        scope.version.id,
        action,
        feedback,
        now.toISOString(),
      );
      const progress = summarizeVersion(scope.project, scope.version, now);
      const workflow = workflowService.syncProgress(
        scope.project.id,
        scope.version.id,
        progress.flow?.message,
        false,
      );
      const prompt = workflowService.reviewPrompt(
        scope.project,
        scope.version,
        action,
        feedback,
        resolved.state.patchReview?.patch ?? '',
        now,
      );
      res.json({
        workflow,
        patchWorkflow: progress.flow,
        summary: progress.summary,
        prompt,
        action,
      });
    } catch (error) {
      workflowError(res, error);
    }
  });

  app.post('/api/user/projects/workflow/start', requireAuth, async (req, res) => {
    try {
      const scope = workflowScope(req, res);
      if (!scope) return;
      const result = await workflowService.start(scope.project, scope.version, scope.userId);
      res.json(result);
    } catch (error) {
      workflowError(res, error);
    }
  });

  app.post('/api/user/projects/workflow/pause', requireAuth, async (req, res) => {
    try {
      const scope = workflowScope(req, res);
      if (!scope) return;
      const workflow = await workflowService.pause(scope.project.id, scope.version.id);
      res.json({ workflow });
    } catch (error) {
      workflowError(res, error);
    }
  });

  app.post('/api/user/projects/workflow/resume', requireAuth, async (req, res) => {
    try {
      const scope = workflowScope(req, res);
      if (!scope) return;
      const prompt = workflowService.prompt(scope.project, scope.version);
      const workflow = await workflowService.resume(scope.project.id, scope.version.id);
      res.json({ workflow, prompt });
    } catch (error) {
      workflowError(res, error);
    }
  });

  app.post('/api/user/ai/chat', requireAuth, async (req, res) => {
    const auth = res.locals.auth as AuthInfo;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId =
      typeof body.projectId === 'string'
        ? body.projectId.trim()
        : typeof body.id === 'string'
          ? body.id.trim()
          : '';
    const message = typeof body.message === 'string' ? body.message : '';
    const rawSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!projectId) {
      res.status(400).json({ error: '缺少项目 id' });
      return;
    }
    if (!message.trim()) {
      res.status(400).json({ error: '消息不能为空' });
      return;
    }
    if (message.length > 200000) {
      res.status(400).json({ error: '消息过长（最多 200000 字符）' });
      return;
    }
    if (rawSessionId && !isValidSessionId(rawSessionId)) {
      res.status(400).json({ error: 'sessionId 格式无效' });
      return;
    }
    const project = store.findProject(projectId);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    let session = rawSessionId ? store.findSession(rawSessionId) : undefined;
    if (rawSessionId && (!session || session.projectId !== project.id)) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    const config = ai.status();
    if (!config.configured) {
      res.status(503).json({
        error: 'DSH 运行时尚未配置',
        missing: config.missing,
        hint: config.hint,
      });
      return;
    }
    const versions = projectVersions(store, workspaceRoot, project);
    const selected = resolveVersion(versions, body.versionId, false);
    const selectedVersion = selected ? versions.find(version => version.id === selected) : undefined;
    const startedAt = nowFn();
    if (!session && selected) syncScanRecords(store, workspaceRoot, project, startedAt, selected);
    const context = buildProjectContext(store, workspaceRoot, project, selected ?? undefined, startedAt);
    const startedIso = startedAt.toISOString();
    if (!session) {
      const newId = selectedVersion
        ? versionSessionId(store, selectedVersion.number)
        : `proj-${randomUUID().replaceAll('-', '')}`;
      const title = message.replace(/\s+/g, ' ').trim().slice(0, 30) || '新对话';
      const created = store.createSession(
        newId,
        project.id,
        auth.user.id,
        title,
        startedIso,
        selected ? { versionId: selected } : {},
      );
      session = { ...created, userId: auth.user.id };
    }
    const sessionId = session.id;
    store.addMessage(sessionId, 'user', message, startedIso);
    const workspace = ensureProjectWorkspace(workspaceRoot, project.id);
    const wantsStream = String(req.headers.accept || '').includes('text/event-stream');

    const runTurn = async (onDelta?: (text: string) => void) => {
      const result = await ai.chat({
        message,
        sessionId,
        context,
        systemPrompt: PROJECT_AI_SYSTEM_PROMPT,
        workspace,
        onDelta,
      });
      const finishedIso = nowFn().toISOString();
      store.addMessage(sessionId, 'assistant', result.reply || '', finishedIso);
      store.touchSession(sessionId, finishedIso);
      return result;
    };

    if (!wantsStream) {
      try {
        const result = await runTurn();
        res.json(result);
      } catch (error) {
        res.status(502).json({ error: `DSH 调用失败：${errorMessage(error)}` });
      }
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const send = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await runTurn((text) => send('delta', { text }));
      send('done', result);
    } catch (error) {
      send('error', { error: `DSH 调用失败：${errorMessage(error)}` });
    } finally {
      res.end();
    }
  });

  // ---- static frontend (production build) ----

  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(resolve(webDist, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof WorkspaceError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
        ? err.status
        : 500;
    if (status >= 500) console.error('[server] unhandled error:', err);
    res.status(status).json({ error: status === 400 ? '请求格式无效' : '服务器内部错误' });
  });

  return {
    app,
    store,
    ai,
    workspaceRoot,
    connectors,
    connectorRuntime,
    close: async () => {
      await connectorRuntime.close();
      await ai.close();
      store.close();
    },
  };
}

export type { ArtifactFileDto };
