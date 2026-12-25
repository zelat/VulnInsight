export type LifecycleStatus = 'not_started' | 'in_progress' | 'delayed' | 'completed' | 'terminated';

export type PipelineStage = 'vuln_scan' | 'vuln_report' | 'patch_dev' | 'patch_review' | 'patch_install' | 'vuln_verify' | 'verify_done' | 'release';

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

export interface OwnerProjectDto extends ProjectDto {
  versionNumbers?: string[];
  description: string;
  pipelineStage: PipelineStage;
  stageUpdatedAt: string;
  testEnv: TestEnvDto;
}

export interface UserDto {
  id: number;
  username: string;
  isAdmin: boolean;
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

export interface VersionWorkflowStatusSnapshot {
  workflow: VersionWorkflowRunDto;
  summary?: VersionSummaryDto;
  patchWorkflow?: ProjectDetailDto['patchWorkflow'];
  scans?: ScanRecordDto[];
  artifacts?: ProjectDetailDto['artifacts'];
  remediation?: ProjectDetailDto['remediation'];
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

export interface VersionWorkflowStartResult {
  workflow: VersionWorkflowRunDto;
  prompt: string;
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

export interface ConnectorSchemaProperty {
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  items?: ConnectorSchemaProperty;
  properties?: Record<string, ConnectorSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  format?: string;
  examples?: unknown[];
  'ui:placeholder'?: string;
  'ui:widget'?: string;
  [key: string]: unknown;
}

export interface ConnectorCapabilityDto {
  name: string;
  targetTypes?: string[];
  inputs?: string[];
  produces?: string[];
  inputsSchema?: ConnectorSchemaProperty;
}

export interface ConnectorDto {
  name: string;
  slug: string;
  version: string;
  image: string;
  author?: string;
  pricingTier?: string[];
  shortDescription?: string;
  description?: string;
  homepage?: string;
  repositoryUrl?: string;
  supportUrl?: string;
  capabilities: ConnectorCapabilityDto[];
  agentTool?: boolean;
  configSchema?: ConnectorSchemaProperty;
  resourceDefaults: {
    cpu: string;
    memory: string;
    timeoutSeconds: number;
  };
  logo: string;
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

export type ConnectorJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';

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

export interface AiStatus {
  configured: boolean;
  missing: string[];
  profile: string;
  provider: string;
  model: string;
  dshHomeConfigured: boolean;
  dshBinConfigured: boolean;
  apiKeyProvided: boolean;
  hint?: string;
}
