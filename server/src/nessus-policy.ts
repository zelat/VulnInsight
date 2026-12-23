import http from 'node:http';
import https from 'node:https';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PolicyCredentialSyncRecord, ProjectRow } from './types.js';
import { ensureProjectWorkspace } from './workspace.js';

const DEFAULT_POLICY_ID = 4;
const DEFAULT_TIMEOUT_MS = 30_000;
const SSH_CREDENTIAL_KEY = '5';

export interface NessusPolicyConfig {
  url: string;
  accessKey: string;
  secretKey: string;
  allowSelfSigned: boolean;
  policyId: number;
  timeoutMs?: number;
}

interface NessusPolicyResponse {
  uuid?: string;
  credentials?: {
    edit?: Record<string, unknown>;
    [key: string]: unknown;
  };
  settings?: Record<string, unknown>;
  [key: string]: unknown;
}

interface PolicyCredentialEntry extends Record<string, unknown> {
  username?: unknown;
  password?: unknown;
}

export class NessusPolicySyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NessusPolicySyncError';
  }
}

export function readNessusPolicyConfig(env: NodeJS.ProcessEnv = process.env): NessusPolicyConfig | null {
  const url = env.NESSUS_URL?.trim();
  const accessKey = env.NESSUS_ACCESS_KEY?.trim();
  const secretKey = env.NESSUS_SECRET_KEY?.trim();
  if (!url || !accessKey || !secretKey) return null;
  const rawPolicyId = Number(env.NESSUS_POLICY_ID ?? DEFAULT_POLICY_ID);
  const policyId = Number.isInteger(rawPolicyId) && rawPolicyId > 0 ? rawPolicyId : DEFAULT_POLICY_ID;
  return {
    url: url.replace(/\/+$/, ''),
    accessKey,
    secretKey,
    allowSelfSigned: /^(1|true|yes)$/i.test(env.NESSUS_ALLOW_SELF_SIGNED?.trim() ?? ''),
    policyId,
  };
}

interface JsonHttpResponse {
  status: number;
  body: unknown;
  text: string;
}

function requestNessusJson(
  config: NessusPolicyConfig,
  path: string,
  method: 'GET' | 'PUT',
  body?: unknown,
): Promise<JsonHttpResponse> {
  const url = new URL(`${config.url.replace(/\/+$/, '')}${path}`);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers: Record<string, string> = {
    'X-ApiKeys': `accessKey=${config.accessKey}; secretKey=${config.secretKey}`,
    Accept: 'application/json',
  };
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(payload));
  }

  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(
      url,
      {
        method,
        headers,
        timeout: timeoutMs,
        ...(url.protocol === 'https:' ? { rejectUnauthorized: !config.allowSelfSigned } : {}),
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = null;
          if (text) {
            try {
              parsed = JSON.parse(text);
            } catch {
              parsed = text;
            }
          }
          resolve({ status: response.statusCode ?? 0, body: parsed, text });
        });
        response.on('error', reject);
      },
    );

    request.on('timeout', () => {
      request.destroy(new Error(`请求 Nessus 超时（${timeoutMs}ms）`));
    });
    request.on('error', (error) => {
      reject(new NessusPolicySyncError(`无法连接 Nessus API（${url.origin}）：${error.message}`));
    });
    if (payload !== undefined) request.write(payload);
    request.end();
  });
}

function unwrapJson(response: JsonHttpResponse, config: NessusPolicyConfig, method: string, path: string): unknown {
  if (response.status < 200 || response.status >= 300) {
    const detail =
      response.body && typeof response.body === 'object' && 'error' in response.body
        ? String((response.body as Record<string, unknown>).error)
        : response.text.slice(0, 300);
    throw new NessusPolicySyncError(
      `Nessus API ${method} ${path} 失败（HTTP ${response.status}，策略 ${config.policyId}）${detail ? `：${detail}` : ''}`,
    );
  }
  return response.body;
}

function locateSshCredential(credentials: unknown): {
  credentials: Record<string, unknown>;
  edit: Record<string, unknown>;
  key: string;
  entry: PolicyCredentialEntry;
} {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    throw new NessusPolicySyncError('Nessus 策略响应缺少凭据配置，无法定位 SSH 凭据');
  }
  const credentialObject = credentials as Record<string, unknown>;
  const edit = credentialObject.edit;
  if (!edit || typeof edit !== 'object' || Array.isArray(edit)) {
    throw new NessusPolicySyncError('Nessus 策略缺少 credentials.edit 结构，无法写入 SSH 凭据');
  }
  const editObject = edit as Record<string, unknown>;
  const candidates = Object.entries(editObject).filter(([, value]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const entry = value as PolicyCredentialEntry;
    return 'username' in entry || 'password' in entry;
  });
  const selected =
    candidates.find(([key]) => key === SSH_CREDENTIAL_KEY) ??
    candidates.find(([, value]) => (value as PolicyCredentialEntry).auth_method === 'password') ??
    candidates[0];
  if (!selected) {
    throw new NessusPolicySyncError('Nessus 策略中未找到可更新的 SSH 凭据节点');
  }
  return {
    credentials: credentialObject,
    edit: editObject,
    key: selected[0],
    entry: selected[1] as PolicyCredentialEntry,
  };
}

async function fetchPolicy(config: NessusPolicyConfig): Promise<NessusPolicyResponse> {
  const path = `/policies/${config.policyId}`;
  const response = await requestNessusJson(config, path, 'GET');
  const body = unwrapJson(response, config, 'GET', path);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new NessusPolicySyncError(`Nessus 策略 ${config.policyId} 响应格式无效`);
  }
  return body as NessusPolicyResponse;
}

export async function syncProjectSshCredentials(
  project: Pick<ProjectRow, 'ssh_username' | 'ssh_password'>,
  options: { config?: NessusPolicyConfig | null; now?: () => Date } = {},
): Promise<PolicyCredentialSyncRecord> {
  const now = options.now ?? (() => new Date());
  const syncedAt = now().toISOString();
  const policyId = (options.config ?? readNessusPolicyConfig())?.policyId ?? DEFAULT_POLICY_ID;
  const username = project.ssh_username.trim();
  const password = project.ssh_password;

  if (!username || !password) {
    return {
      status: 'skipped',
      policyId,
      verified: false,
      syncedAt,
      message: `当前项目未配置 SSH 账号或密码，跳过同步 Nessus 策略 ${policyId} 凭据`,
    };
  }

  const config = options.config === undefined ? readNessusPolicyConfig() : options.config;
  if (!config) {
    throw new NessusPolicySyncError(
      `Nessus API 未完成配置，无法同步 SSH 凭据到策略 ${policyId}；请配置 NESSUS_URL、NESSUS_ACCESS_KEY 和 NESSUS_SECRET_KEY`,
    );
  }

  const policy = await fetchPolicy(config);
  const located = locateSshCredential(policy.credentials);
  const updatedEntry: PolicyCredentialEntry = {
    ...located.entry,
    username,
    password,
  };
  const updatePayload = {
    uuid: policy.uuid,
    credentials: {
      ...located.credentials,
      edit: {
        ...located.edit,
        [located.key]: updatedEntry,
      },
    },
  };

  const putPath = `/policies/${config.policyId}`;
  const putResponse = await requestNessusJson(config, putPath, 'PUT', updatePayload);
  unwrapJson(putResponse, config, 'PUT', putPath);

  const readback = await fetchPolicy(config);
  const verifiedEntry = locateSshCredential(readback.credentials).entry;
  const readbackUsername = typeof verifiedEntry.username === 'string' ? verifiedEntry.username.trim() : '';
  const readbackPassword = typeof verifiedEntry.password === 'string' ? verifiedEntry.password : '';
  if (readbackUsername !== username) {
    throw new NessusPolicySyncError(
      `Nessus 策略 ${config.policyId} 回读校验失败：SSH 用户名未被更新为当前项目配置`,
    );
  }
  if (!readbackPassword) {
    throw new NessusPolicySyncError(`Nessus 策略 ${config.policyId} 回读校验失败：SSH 密码未写入`);
  }
  const passwordMasked = /^[*•]+$/.test(readbackPassword);
  if (!passwordMasked && readbackPassword !== password) {
    throw new NessusPolicySyncError(`Nessus 策略 ${config.policyId} 回读校验失败：SSH 密码与当前项目配置不一致`);
  }

  return {
    status: 'synced',
    policyId: config.policyId,
    username,
    verified: true,
    syncedAt,
    message: `已将 SSH 账号 ${username} 及密码同步到 Nessus 策略 ${config.policyId}，并完成回读校验`,
  };
}

export function writePolicySyncAudit(
  workspaceRoot: string,
  projectId: string,
  versionId: string,
  record: PolicyCredentialSyncRecord,
): void {
  const dir = ensureProjectWorkspace(workspaceRoot, projectId, versionId);
  writeFileSync(
    join(dir, '.vuln-patch-mg-policy-sync.json'),
    JSON.stringify(record, null, 2),
    { mode: 0o600 },
  );
}
