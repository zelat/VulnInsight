import type {
  AiStatus,
  ConnectorDto,
  ConnectorJobDto,
  ConnectorProfileDto,
  DashboardSnapshot,
  OwnerProjectDto,
  PatchLinkDto,
  PipelineStage,
  ProjectDetailDto,
  ProductVersionDto,
  ProjectDto,
  ProjectSessionDto,
  ProjectVersionDto,
  ScanRecordDto,
  SessionMessageDto,
  UserDto,
  VersionSummaryDto,
  VersionWorkflowRunDto,
  VersionWorkflowStartResult,
  VersionWorkflowStatusSnapshot,
} from './types';

export const dshPortal = window.location.pathname.startsWith('/vulninsight/portal/');
const apiBase = dshPortal ? '/vulninsight/portal' : '';

const TOKEN_KEY = 'vulnsight_token';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

function authHeaders(): Record<string, string> {
  if (dshPortal) return {};
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseError(response: Response): Promise<ApiError> {
  let message = `请求失败（${response.status}）`;
  let details: unknown;
  try {
    const data = (await response.json()) as { error?: string; missing?: string[]; hint?: string };
    details = data;
    if (data.error) message = data.error;
    if (Array.isArray(data.missing) && data.missing.length > 0) {
      message += `（缺少：${data.missing.join('、')}）`;
    }
  } catch {
    // keep default message
  }
  return new ApiError(message, response.status, details);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  for (const [key, value] of Object.entries(authHeaders())) {
    headers.set(key, value);
  }
  let response: Response;
  try {
    response = await fetch(apiBase + path, { ...init, headers, credentials: 'same-origin' });
  } catch {
    throw new ApiError('网络异常，无法连接服务器', 0);
  }
  if (!response.ok) throw await parseError(response);
  return (await response.json()) as T;
}

export interface AuthResponse {
  workbenchPort?: number;
  token: string;
  user: UserDto;
}

export async function login(username: string, password: string, workbench = false, newPassword?: string): Promise<AuthResponse> {
  const data = await request<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password, workbench, newPassword }),
  });
  setToken(data.token);
  return data;
}

export async function register(username: string, password: string, workbench = false): Promise<AuthResponse> {
  const data = await request<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password, workbench }),
  });
  setToken(data.token);
  return data;
}

export async function logout(): Promise<void> {
  await request('/api/auth/logout', { method: 'POST' });
  setToken(null);
}

export async function fetchMe(): Promise<UserDto> {
  const data = await request<{ user: UserDto }>('/api/user/me');
  return data.user;
}

export function fetchDashboard(range: 30 | 90): Promise<DashboardSnapshot> {
  return request<DashboardSnapshot>(`/api/admin/projects/dashboard?range=${range}`);
}

export async function remindProject(id: string): Promise<ProjectDto> {
  const data = await request<{ project: ProjectDto }>(
    `/api/admin/projects/remind?id=${encodeURIComponent(id)}`,
    { method: 'POST' },
  );
  return data.project;
}

export async function startVersionWorkflow(projectId: string, versionId: string): Promise<VersionWorkflowStartResult> {
  const data = await request<{ workflow: VersionWorkflowRunDto; prompt: string }>(
    '/api/user/projects/workflow/start',
    {
      method: 'POST',
      body: JSON.stringify({ projectId, versionId }),
    },
  );
  return { workflow: data.workflow, prompt: data.prompt };
}

export async function pauseVersionWorkflow(projectId: string, versionId: string): Promise<VersionWorkflowRunDto> {
  const data = await request<{ workflow: VersionWorkflowRunDto }>('/api/user/projects/workflow/pause', {
    method: 'POST',
    body: JSON.stringify({ projectId, versionId }),
  });
  return data.workflow;
}

export async function resumeVersionWorkflow(projectId: string, versionId: string): Promise<VersionWorkflowStartResult> {
  return request<VersionWorkflowStartResult>('/api/user/projects/workflow/resume', {
    method: 'POST',
    body: JSON.stringify({ projectId, versionId }),
  });
}

export interface PatchReviewResult {
  workflow: VersionWorkflowRunDto;
  patchWorkflow?: ProjectDetailDto['patchWorkflow'];
  summary?: VersionSummaryDto;
  prompt: string;
  action: 'accept' | 'rework';
}

export async function reviewPatchWorkflow(
  projectId: string,
  versionId: string,
  action: 'accept' | 'rework',
  feedback = '',
): Promise<PatchReviewResult> {
  return request<PatchReviewResult>('/api/user/projects/workflow/patch-review', {
    method: 'POST',
    body: JSON.stringify({ projectId, versionId, action, feedback }),
  });
}

export async function fetchVersionWorkflowStatus(
  projectId: string,
  versionId: string,
): Promise<VersionWorkflowStatusSnapshot> {
  return request<VersionWorkflowStatusSnapshot>(
    `/api/user/projects/workflow/status?projectId=${encodeURIComponent(projectId)}&versionId=${encodeURIComponent(versionId)}`,
    { cache: 'no-store' },
  );
}

export function fetchAiStatus(): Promise<AiStatus> {
  return request<AiStatus>('/api/ai/status');
}

export function fetchUserAiStatus(): Promise<AiStatus> {
  return request<AiStatus>('/api/user/ai/status');
}

// ---- user portal projects ----

export interface ProjectWritePayload {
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
  pendingTasks?: number;
  description?: string;
  pipelineStage?: string;
  envName?: string;
  envUrl?: string;
  sshUsername?: string;
  sshPassword?: string;
  envRemark?: string;
  note?: string;
}

export async function fetchProjects(): Promise<OwnerProjectDto[]> {
  const data = await request<{ projects: OwnerProjectDto[] }>('/api/user/projects');
  return data.projects;
}

export async function createProject(payload: ProjectWritePayload): Promise<OwnerProjectDto> {
  const data = await request<{ project: OwnerProjectDto }>('/api/user/projects/create', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.project;
}

export async function updateProject(
  id: string,
  payload: ProjectWritePayload,
): Promise<OwnerProjectDto> {
  const data = await request<{ project: OwnerProjectDto }>('/api/user/projects/update', {
    method: 'POST',
    body: JSON.stringify({ id, ...payload }),
  });
  return data.project;
}

export async function deleteProject(id: string): Promise<void> {
  await request('/api/user/projects/delete', {
    method: 'POST',
    body: JSON.stringify({ id }),
  });
}

export function fetchProjectDetail(id: string, versionId?: string): Promise<ProjectDetailDto> {
  const query = new URLSearchParams({ id });
  if (versionId) query.set('versionId', versionId);
  return request<ProjectDetailDto>(`/api/user/projects/detail?${query}`);
}

export async function saveProductVersion(projectId: string, number: string, description: string, versionId?: string) {
  const action = versionId ? 'update' : 'create';
  const result = await request<{ version: ProductVersionDto }>(`/api/user/projects/versions/${action}`, {
    method: 'POST', body: JSON.stringify({ projectId, versionId, number, description }),
  });
  return result.version;
}

export async function deleteProductVersion(projectId: string, versionId: string) {
  await request('/api/user/projects/versions/delete', {
    method: 'POST', body: JSON.stringify({ projectId, versionId }),
  });
}

export async function updateProductVersionStage(projectId: string, versionId: string, pipelineStage: PipelineStage) {
  await request('/api/user/projects/versions/stage', {
    method: 'POST',
    body: JSON.stringify({ projectId, versionId, pipelineStage }),
  });
}

export async function saveReportLabels(scan: ScanRecordDto, scanDate: string, scanTool: string) {
  await request('/api/user/projects/scans/labels', {
    method: 'POST',
    body: JSON.stringify({ projectId: scan.projectId, versionId: scan.versionId, scanId: scan.id, scanDate, scanTool }),
  });
}

export async function deleteArtifact(
  projectId: string,
  versionId: string,
  kind: 'report' | 'patch',
  name: string,
): Promise<void> {
  await request('/api/user/projects/artifacts/delete', {
    method: 'POST',
    body: JSON.stringify({ projectId, versionId, kind, name }),
  });
}

export async function addPatchLink(
  projectId: string,
  versionId: string,
  patchFile: string,
  reportFile: string,
): Promise<PatchLinkDto> {
  const data = await request<{ link: PatchLinkDto }>('/api/user/projects/patch-links/add', {
    method: 'POST',
    body: JSON.stringify({ projectId, versionId, patchFile, reportFile }),
  });
  return data.link;
}

export async function removePatchLink(projectId: string, versionId: string, linkId: number): Promise<void> {
  await request('/api/user/projects/patch-links/remove', {
    method: 'POST',
    body: JSON.stringify({ projectId, versionId, linkId }),
  });
}

export async function releaseProject(
  projectId: string,
  versionId: string,
  payload: { patchFile?: string; reportFile?: string; note?: string },
): Promise<{ project: OwnerProjectDto; version: ProjectVersionDto }> {
  return request<{ project: OwnerProjectDto; version: ProjectVersionDto }>(
    '/api/user/projects/release',
    {
      method: 'POST',
      body: JSON.stringify({ projectId, versionId, ...payload }),
    },
  );
}

export async function fetchSessionMessages(
  sessionId: string,
): Promise<{ session: ProjectSessionDto; messages: SessionMessageDto[] }> {
  return request<{ session: ProjectSessionDto; messages: SessionMessageDto[] }>(
    `/api/user/sessions/messages?sessionId=${encodeURIComponent(sessionId)}`,
  );
}

export async function fetchProjectSessions(projectId: string, versionId?: string): Promise<ProjectSessionDto[]> {
  const query = new URLSearchParams({ id: projectId });
  if (versionId) query.set('versionId', versionId);
  const data = await request<{ sessions: ProjectSessionDto[] }>(
    `/api/user/projects/sessions?${query.toString()}`,
  );
  return data.sessions;
}

export function artifactInlineUrl(
  projectId: string,
  versionId: string,
  kind: 'report' | 'patch',
  name: string,
): string {
  const query = new URLSearchParams({ id: projectId, versionId, kind, name, inline: '1' });
  return apiBase + `/api/user/projects/artifacts/download?${query.toString()}`;
}

export async function fetchArtifactBlob(
  projectId: string,
  versionId: string,
  kind: 'report' | 'patch',
  name: string,
  inline = false,
): Promise<{ blob: Blob; contentType: string }> {
  const query = new URLSearchParams({ id: projectId, versionId, kind, name });
  if (inline) query.set('inline', '1');
  let response: Response;
  try {
    response = await fetch(apiBase + `/api/user/projects/artifacts/download?${query.toString()}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: authHeaders(),
    });
  } catch {
    throw new ApiError('网络异常，无法连接服务器', 0);
  }
  if (!response.ok) throw await parseError(response);
  const blob = await response.blob();
  return { blob, contentType: response.headers.get('content-type') || blob.type };
}

// ---- oasm connectors ----

export async function fetchConnectors(): Promise<{
  connectors: ConnectorDto[];
  warnings: string[];
}> {
  return request<{ connectors: ConnectorDto[]; warnings: string[] }>('/api/user/connectors');
}

export async function fetchConnectorProfiles(slug?: string): Promise<ConnectorProfileDto[]> {
  const query = slug ? `?slug=${encodeURIComponent(slug)}` : '';
  const data = await request<{ profiles: ConnectorProfileDto[] }>(
    `/api/user/connectors/profiles${query}`,
  );
  return data.profiles;
}

export async function startConnectorJob(payload: {
  projectId: string;
  connectorSlug: string;
  profileId: number;
  inputs: Record<string, unknown>;
}): Promise<ConnectorJobDto> {
  const data = await request<{ job: ConnectorJobDto }>('/api/user/connectors/jobs', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.job;
}

export async function fetchConnectorJobs(projectId: string): Promise<ConnectorJobDto[]> {
  const data = await request<{ jobs: ConnectorJobDto[] }>(
    `/api/user/connectors/jobs?projectId=${encodeURIComponent(projectId)}`,
  );
  return data.jobs;
}

export async function cancelConnectorJob(jobId: string): Promise<ConnectorJobDto> {
  const data = await request<{ job: ConnectorJobDto }>('/api/user/connectors/jobs/cancel', {
    method: 'POST',
    body: JSON.stringify({ jobId }),
  });
  return data.job;
}

// ---- AI streaming ----

export interface ChatStreamResult {
  sessionId: string;
  reply: string;
  finishReason: string | null;
}

async function streamSseChat(
  path: string,
  body: Record<string, unknown>,
  sessionId: string | null,
  onDelta: (text: string) => void,
): Promise<ChatStreamResult> {
  let response: Response;
  try {
    response = await fetch(apiBase + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        ...authHeaders(),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError('网络异常，无法连接服务器', 0);
  }
  if (!response.ok) throw await parseError(response);
  if (!response.body) throw new ApiError('当前浏览器不支持流式响应', 0);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamed = '';
  const resultHolder: { final: ChatStreamResult | null; error: ApiError | null } = {
    final: null,
    error: null,
  };

  const handleBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    } catch {
      return;
    }
    if (event === 'delta' && typeof payload.text === 'string') {
      streamed += payload.text;
      onDelta(payload.text);
    } else if (event === 'done') {
      resultHolder.final = {
        sessionId: typeof payload.sessionId === 'string' ? payload.sessionId : (sessionId ?? ''),
        reply: typeof payload.reply === 'string' ? payload.reply : streamed,
        finishReason: typeof payload.finishReason === 'string' ? payload.finishReason : null,
      };
    } else if (event === 'error') {
      resultHolder.error = new ApiError(
        typeof payload.error === 'string' ? payload.error : 'DSH 调用失败',
        502,
      );
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.search(/\r?\n\r?\n/);
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      const match = /\r?\n\r?\n/.exec(buffer.slice(boundary));
      buffer = buffer.slice(boundary + (match ? match[0].length : 2));
      handleBlock(block);
      boundary = buffer.search(/\r?\n\r?\n/);
    }
  }
  if (buffer.trim()) handleBlock(buffer);
  if (resultHolder.error) throw resultHolder.error;
  if (resultHolder.final) {
    return {
      ...resultHolder.final,
      reply: resultHolder.final.reply || streamed,
    };
  }
  return { sessionId: sessionId ?? '', reply: streamed, finishReason: null };
}

export function streamChat(
  message: string,
  sessionId: string | null,
  onDelta: (text: string) => void,
): Promise<ChatStreamResult> {
  return streamSseChat(
    '/api/ai/chat',
    { message, sessionId: sessionId ?? undefined },
    sessionId,
    onDelta,
  );
}

export function versionSessions(projectId: string, versionId: string, sessionId: string | undefined, signal: AbortSignal) {
  return request<{ ids: string[] }>('/api/user/projects/version-sessions', {
    method: 'POST', signal, body: JSON.stringify({ projectId, versionId, sessionId }),
  });
}

export function selectProjectAiVersion(projectId: string, versionId: string, signal: AbortSignal) {
  return request('/api/user/projects/ai-version', {
    method: 'POST', signal, body: JSON.stringify({ projectId, versionId: versionId || undefined }),
  });
}

export function streamProjectChat(
  projectId: string,
  message: string,
  sessionId: string | null,
  onDelta: (text: string) => void,
  versionId?: string,
): Promise<ChatStreamResult> {
  return streamSseChat(
    '/api/user/ai/chat',
    { projectId, versionId: versionId || undefined, message, sessionId: sessionId ?? undefined },
    sessionId,
    onDelta,
  );
}

export interface HarnessEntry {
  features?: string[];
  name: string;
  enabled?: boolean;
  external?: boolean;
  url?: string;
  description?: string;
  body?: string;
}

export interface HarnessSettings {
  changes: { id: number; actor: string; name: string; action: string; recordedAt: string }[];
  profile: string;
  provider: string;
  model: string;
  revision: string;
  mcp: HarnessEntry[];
  skills: HarnessEntry[];
  plugins: HarnessEntry[];
}

export function fetchHarnessSettings() {
  return request<HarnessSettings>('/api/admin/harness');
}

export function updateHarnessSettings(change: HarnessEntry & {
  kind: 'mcp' | 'skills' | 'plugins';
  revision: string;
  remove?: boolean;
}) {
  return request<HarnessSettings>('/api/admin/harness', {
    method: 'POST', body: JSON.stringify(change),
  });
}
