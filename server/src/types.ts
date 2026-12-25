export type LifecycleStatus = 'not_started' | 'in_progress' | 'delayed' | 'completed' | 'terminated';

export const LIFECYCLE_STATUSES: LifecycleStatus[] = [
  'not_started',
  'in_progress',
  'delayed',
  'completed',
  'terminated',
];

export const LIFECYCLE_LABELS: Record<LifecycleStatus, string> = {
  not_started: '待启动',
  in_progress: '进行中',
  delayed: '已延期',
  completed: '已完成',
  terminated: '已终止',
};

export type PipelineStage = 'vuln_scan' | 'vuln_report' | 'patch_dev' | 'patch_review' | 'patch_install' | 'vuln_verify' | 'verify_done' | 'release';

export const PIPELINE_STAGES: PipelineStage[] = [
  'vuln_scan',
  'vuln_report',
  'patch_dev',
  'patch_review',
  'patch_install',
  'vuln_verify',
  'release',
];

export const PIPELINE_STAGE_LABELS: Record<PipelineStage, string> = {
  vuln_scan: '漏洞扫描',
  vuln_report: '漏洞分析报告',
  patch_dev: '补丁制作',
  patch_review: '补丁覆盖与阻塞报告',
  patch_install: '修复漏洞',
  vuln_verify: '漏洞复扫',
  verify_done: '验证完成',
  release: '发布',
};

const LEGACY_STAGE_MAP: Record<string, PipelineStage> = {
  scan: 'vuln_scan',
  scanning: 'vuln_scan',
  vuln_scan: 'vuln_scan',
  vuln_report: 'vuln_report',
  patch_install: 'patch_install',
  patch: 'patch_dev',
  patching: 'patch_dev',
  patch_dev: 'patch_dev',
  patch_review: 'patch_review',
  coverage: 'patch_review',
  verify: 'vuln_verify',
  verifying: 'vuln_verify',
  vuln_verify: 'vuln_verify',
  verified: 'verify_done',
  verify_done: 'verify_done',
  done: 'verify_done',
  release: 'release',
  released: 'release',
  publish: 'release',
  published: 'release',
};

/** Normalize a stage value, mapping legacy names; returns null when unrecognized. */
export function normalizePipelineStage(value: string): PipelineStage | null {
  const key = value.trim().toLowerCase();
  if (!key) return 'vuln_scan';
  return LEGACY_STAGE_MAP[key] ?? null;
}

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  not_started: '待启动',
  scanning: '扫描中',
  in_progress: '进行中',
  completed: '已修复',
  patch_released: '补丁已发布',
  cancelled: '已终止',
};

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  must_change_password: number;
  is_admin: number;
  created_at: string;
}

export interface UserDto {
  id: number;
  username: string;
  isAdmin: boolean;
}

/** Raw row from portal_projects (includes columns that must never leave the server). */
export interface ProjectRow {
  id: string;
  user_id: number;
  name: string;
  product: string;
  version: string;
  baseline_version: string;
  hardware_model: string;
  status: string;
  team: string;
  owner: string;
  plan_due_at: string;
  blocker_reason: string;
  lifecycle_status: string;
  completed_at: string | null;
  pending_tasks: number;
  last_reminded_at: string | null;
  description: string;
  pipeline_stage: string;
  stage_updated_at: string;
  env_name: string;
  env_remark: string;
  test_env_url: string;
  ssh_username: string;
  ssh_password: string;
  created_at: string;
  updated_at: string;
}

/** Public project shape returned to the dashboard (strict field allow-list). */
export interface ProjectDto {
  id: string;
  name: string;
  product: string;
  version: string;
  baselineVersion?: string;
  hardwareModel?: string;
  status: string;
  team: string;
  owner: string;
  planDueAt: string;
  delayDays: number;
  blockerReason: string;
  lifecycleStatus: LifecycleStatus;
  lastRemindedAt: string;
  pendingTasks: number;
  createdAt: string;
  updatedAt: string;
}

export interface TestEnvDto {
  name: string;
  url: string;
  sshUsername: string;
  sshPassword: string;
  remark: string;
}

/** Owner-scoped project shape: adds portal fields and the private test environment. */
export interface OwnerProjectDto extends ProjectDto {
  versionNumbers?: string[];
  description: string;
  pipelineStage: PipelineStage;
  stageUpdatedAt: string;
  testEnv: TestEnvDto;
}

/** Internal record adds metadata needed for trend calculation but not exposed publicly. */
export interface ProjectRecord extends ProjectDto {
  completedAt: string | null;
}

export interface Overview {
  total: number;
  inProgress: number;
  todayPending: number;
  dueSoon: number;
}

export interface StatusDistributionItem {
  status: LifecycleStatus;
  label: string;
  count: number;
  ratio: number;
}

export interface TrendPoint {
  date: string;
  newProjects: number;
  completed: number;
  delayed: number;
  completionRate: number;
}

export interface TeamLoadItem {
  team: string;
  total: number;
  inProgress: number;
  pendingTasks: number;
}

export interface DashboardSnapshot {
  generatedAt: string;
  rangeDays: number;
  overview: Overview;
  statusDistribution: StatusDistributionItem[];
  trend: TrendPoint[];
  teamLoad: TeamLoadItem[];
  delayedProjects: ProjectDto[];
  delayedTotal: number;
  projects: ProjectDto[];
}

export interface SeverityCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
}

export interface ScanRecordRow {
  scan_date?: string | null;
  scan_tool?: string | null;
  version_id: string;
  id: string;
  project_id: string;
  user_id: number;
  file_name: string;
  format: string;
  file_size: number;
  severity_critical: number;
  severity_high: number;
  severity_medium: number;
  severity_low: number;
  severity_info: number;
  task_name: string;
  target: string;
  scan_policy: string;
  started_at: string;
  finished_at: string;
  duration: string;
  host_count: number;
  parsed_at: string;
  created_at: string;
}

export interface ScanRecordDto {
  scanDate?: string;
  scanTool?: string;
  versionId: string;
  id: string;
  projectId: string;
  fileName: string;
  format: string;
  fileSize: number;
  severity: SeverityCounts;
  totalFindings: number;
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

export interface ArtifactFileDto {
  versionId: string;
  name: string;
  kind: 'report' | 'patch';
  size: number;
  updatedAt: string;
  sha256?: string;
}

export interface PatchLinkDto {
  versionId: string;
  id: number;
  projectId: string;
  patchFile: string;
  reportFile: string;
  createdAt: string;
}

export interface ProductVersionDto {
  id: string;
  projectId: string;
  number: string;
  description: string;
  pipelineStage: PipelineStage;
  stageUpdatedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectVersionDto {
  productVersionId?: string;
  id: number;
  projectId: string;
  seq: number;
  flowVersion: string;
  action: string;
  stage: string;
  status: string;
  note: string;
  createdAt: string;
}

export interface ProjectSessionDto {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  versionId?: string;
  kind?: 'chat' | 'workflow';
}

export type VersionWorkflowStatus = 'idle' | 'running' | 'paused' | 'completed' | 'failed';

export interface PolicyCredentialSyncRecord {
  status: 'synced' | 'skipped' | 'failed';
  policyId: number;
  username?: string;
  verified: boolean;
  syncedAt: string;
  message: string;
}

export interface VersionWorkflowRunDto {
  projectId: string;
  versionId: string;
  status: VersionWorkflowStatus;
  sessionId?: string;
  title?: string;
  message: string;
  error: string;
  revision: number;
  policySync?: PolicyCredentialSyncRecord;
  startedAt?: string;
  pausedAt?: string;
  completedAt?: string;
  updatedAt: string;
}

export interface VersionWorkflowRow {
  project_id: string;
  version_id: string;
  user_id: number;
  session_id: string;
  status: VersionWorkflowStatus;
  message: string;
  error: string;
  revision: number;
  policy_sync: string;
  started_at: string;
  paused_at: string;
  completed_at: string;
  updated_at: string;
}

export interface SessionMessageDto {
  id: number;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export type ReportPhase = 'baseline' | 'first' | 'second' | 'other';

export interface VersionSummaryReportDto {
  file: ArtifactFileDto;
  phase: ReportPhase;
  scan?: ScanRecordDto;
}

export interface VersionSummaryDto {
  versionId: string;
  pipelineStage: PipelineStage;
  workflowMessage?: string;
  reports: VersionSummaryReportDto[];
  patches: ArtifactFileDto[];
  coverageReport?: ArtifactFileDto;
}

export type RemediationSeverityKey = keyof SeverityCounts;

export interface RemediationVulnerabilityDto {
  id: string;
  pluginId: string;
  name: string;
  severity: RemediationSeverityKey;
  cvssScore: number | null;
  count: number;
  pluginFamily: string;
  affectedSystems: string[];
  affectedAsset: string;
  paths: string[];
  pluginOutput: string;
  description: string;
  remediation: string;
  references: string[];
}

export interface RemediationScanDto {
  phase: 'baseline' | 'first' | 'second';
  phaseLabel: string;
  scanId: string;
  fileName: string;
  target: string;
  startedAt: string;
  finishedAt: string;
  valid: boolean;
  total: number;
  severity: SeverityCounts;
  vulnerabilities: RemediationVulnerabilityDto[];
}

export interface RemediationChartCategoryDto {
  key: RemediationSeverityKey;
  label: string;
  initial: number;
  rescan: number;
}

export interface RemediationCoverageDto {
  fixed: number;
  unfixed: number;
  total: number;
  ratio: number;
  patchName?: string;
}

export interface RemediationUnfixedVulnerabilityDto extends RemediationVulnerabilityDto {
  reason: string;
  phase: 'baseline' | 'first' | 'second';
  baselineCount: number;
}

export interface RemediationSnapshotDto {
  versionId: string;
  available: boolean;
  message?: string;
  baseline: RemediationScanDto | null;
  rescans: RemediationScanDto[];
  latestRescan: RemediationScanDto | null;
  chart: RemediationChartCategoryDto[];
  coverage: RemediationCoverageDto;
  unfixed: RemediationUnfixedVulnerabilityDto[];
}

export interface PatchReviewDto {
  status: 'pending' | 'accepted' | 'rework';
  patch: string;
  feedback: string;
  at: string;
}

export interface PatchWorkflowDto {
  ready: boolean;
  message: string;
  stage: PipelineStage;
  patch?: { name: string; hash?: string };
  report?: string;
  coverageReport?: { name: string; hash: string };
  review?: PatchReviewDto;
}

export interface ProjectDetailDto {
  patchWorkflow?: PatchWorkflowDto;
  productVersions: ProductVersionDto[];
  selectedVersionId: string | null;
  project: OwnerProjectDto;
  scans: ScanRecordDto[];
  artifacts: {
    reports: ArtifactFileDto[];
    patches: ArtifactFileDto[];
  };
  patchLinks: PatchLinkDto[];
  versionSummaries?: VersionSummaryDto[];
  remediation?: RemediationSnapshotDto;
  versions: ProjectVersionDto[];
  sessions: ProjectSessionDto[];
  workflow?: VersionWorkflowRunDto;
  connectorJobs?: ConnectorJobDto[];
}

export type ConnectorJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';

export interface ConnectorProfileRow {
  id: number;
  user_id: number;
  connector_slug: string;
  name: string;
  config_json: string;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface ConnectorProfileDto {
  id: number;
  connectorSlug: string;
  name: string;
  config: Record<string, unknown>;
  configuredSecrets: string[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorJobRow {
  id: string;
  project_id: string;
  user_id: number;
  connector_slug: string;
  profile_id: number | null;
  profile_name: string;
  inputs_json: string;
  status: string;
  findings_count: number;
  severity_json: string;
  error: string;
  report_file: string;
  started_at: string;
  finished_at: string;
  created_at: string;
  updated_at: string;
}

export interface ConnectorJobDto {
  id: string;
  projectId: string;
  connectorSlug: string;
  profileId: number | null;
  profileName: string;
  inputs: Record<string, string>;
  status: ConnectorJobStatus;
  findingsCount: number;
  severity: SeverityCounts;
  error: string;
  reportFile: string;
  startedAt: string;
  finishedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserQuestionAnswer {
  id: string;
  selected: string[];
  custom?: string;
}
