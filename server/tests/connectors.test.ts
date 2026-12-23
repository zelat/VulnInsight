import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp, type AppContext } from '../src/app.js';
import { ConnectorRegistry } from '../src/connectors/registry.js';
import { ConnectorRuntime } from '../src/connectors/runtime.js';
import type {
  ConnectorJobDto,
  ConnectorProfileDto,
  ProjectDetailDto,
} from '../src/types.js';

const FIXED_NOW = new Date('2026-12-15T08:00:00.000Z');
const here = dirname(fileURLToPath(import.meta.url));
const fakeDocker = resolve(here, 'fixtures/fake-docker.mjs');
chmodSync(fakeDocker, 0o755);

interface Harness {
  ctx: AppContext;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startHarness(): Promise<Harness> {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'vulnsight-connectors-'));
  const ctx = createApp({
    dbPath: ':memory:',
    seed: true,
    workspaceRoot,
    now: () => FIXED_NOW,
    connectorRuntime: new ConnectorRuntime({
      dockerBin: fakeDocker,
      grpcAdvertiseHost: '127.0.0.1',
      now: () => FIXED_NOW,
    }),
  });
  const server = ctx.app.listen(0);
  await new Promise<void>((resolveListen) => server.once('listening', () => resolveListen()));
  const { port } = server.address() as AddressInfo;
  return {
    ctx,
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      await ctx.close();
      rmSync(workspaceRoot, { recursive: true, force: true });
    },
  };
}

async function login(baseUrl: string, username: string, password: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = (await response.json()) as { token?: string };
  return data.token!;
}

async function register(baseUrl: string, username: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'pass1234' }),
  });
  const data = (await response.json()) as { token?: string };
  return data.token!;
}

function authHeaders(token: string, json = false): Record<string, string> {
  return json
    ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
    : { Authorization: `Bearer ${token}` };
}

async function waitForJob(
  baseUrl: string,
  token: string,
  projectId: string,
  jobId: string,
  timeoutMs = 8000,
): Promise<ConnectorJobDto> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(`${baseUrl}/api/user/connectors/jobs?projectId=${projectId}`, {
      headers: authHeaders(token),
    });
    const body = (await response.json()) as { jobs: ConnectorJobDto[] };
    const job = body.jobs.find((item) => item.id === jobId);
    if (job && ['succeeded', 'failed', 'canceled'].includes(job.status)) return job;
    await new Promise((done) => setTimeout(done, 30));
  }
  throw new Error(`job ${jobId} did not finish in time`);
}

test('connector registry loads nessus and trivy manifests with schema validation', () => {
  const registry = new ConnectorRegistry();
  assert.deepEqual(
    registry.list()
      .map((item) => item.slug)
      .sort(),
    ['nessus', 'trivy'],
  );
  const nessus = registry.get('nessus')!;
  assert.equal(nessus.image, 'ghcr.io/oasm-platform/connector-nessus:0.2.0');
  assert.equal(registry.getResourceDefaults('nessus').timeoutSeconds, 600);
  const trivy = registry.get('trivy')!;
  assert.equal(trivy.image, 'ghcr.io/oasm-platform/connector-trivy:0.77.0');
  assert.equal(trivy.resourceDefaults?.memory, '2048Mi');
  assert.equal(registry.getResourceDefaults('trivy').timeoutSeconds, 1800);

  const invalid = registry.validateConfig('nessus', { url: 'not-a-url', accessKey: 'ak' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.errors.some((item) => item.includes('secretKey')), true);
  assert.equal(invalid.errors.some((item) => item.includes('url')), true);

  const validNessus = registry.validateConfig('nessus', {
    url: 'https://nessus.example.com:8834',
    accessKey: 'ak',
    secretKey: 'sk',
  });
  assert.equal(validNessus.ok, true);
  assert.equal(validNessus.value.url, 'https://nessus.example.com:8834');

  const validTrivy = registry.validateConfig('trivy', {});
  assert.equal(validTrivy.ok, true);
  assert.deepEqual(validTrivy.value.scanners, ['vuln', 'misconfig']);
  assert.deepEqual(validTrivy.value.severity, ['info', 'low', 'medium', 'high', 'critical']);
  assert.equal(validTrivy.value.ignoreUnfixed, false);

  const missingInput = registry.validateInputs('nessus', undefined, {});
  assert.equal(missingInput.ok, false);
  const validInput = registry.validateInputs('nessus', undefined, { target: 'https://example.com' });
  assert.equal(validInput.ok, true);
  const trivyInput = registry.validateInputs('trivy', 'vulnerabilities', {
    repository: 'https://github.com/acme/web',
    ref: 'main',
  });
  assert.equal(trivyInput.ok, true);
  assert.deepEqual(registry.secretKeys('nessus'), ['secretKey']);
});

test('connector profiles: schema validation, secret masking and per-user isolation', async () => {
  const harness = await startHarness();
  try {
    const token = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const otherToken = await register(harness.baseUrl, 'connector-user');

    const listRes = await fetch(`${harness.baseUrl}/api/user/connectors`, {
      headers: authHeaders(token),
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      connectors: Array<{ slug: string; logo: string; configSchema: { required: string[] }; resourceDefaults: { memory: string } }>;
    };
    assert.deepEqual(listBody.connectors.map((item) => item.slug).sort(), ['nessus', 'trivy']);
    const nessusDef = listBody.connectors.find((item) => item.slug === 'nessus')!;
    assert.equal(nessusDef.logo.startsWith('data:image/png;base64,'), true);
    assert.deepEqual(nessusDef.configSchema.required, ['url', 'accessKey', 'secretKey']);
    const trivyDef = listBody.connectors.find((item) => item.slug === 'trivy')!;
    assert.equal(trivyDef.resourceDefaults.memory, '2048Mi');

    const badCreate = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/create`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        connectorSlug: 'nessus',
        name: '缺少凭据',
        config: { url: 'https://nessus.example.com:8834', accessKey: 'ak' },
      }),
    });
    assert.equal(badCreate.status, 400);
    const badBody = (await badCreate.json()) as { errors: string[] };
    assert.equal(badBody.errors.some((item) => item.includes('secretKey')), true);

    const createRes = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/create`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        connectorSlug: 'nessus',
        name: '生产 Nessus',
        config: {
          url: 'https://nessus.example.com:8834',
          accessKey: 'access-key',
          secretKey: 'super-secret-key',
          disableTlsChecks: true,
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { profile: ConnectorProfileDto };
    assert.equal(created.profile.isDefault, true);
    assert.equal(created.profile.config.url, 'https://nessus.example.com:8834');
    assert.equal(created.profile.config.secretKey, '');
    assert.deepEqual(created.profile.configuredSecrets, ['secretKey']);
    assert.equal(JSON.stringify(created.profile).includes('super-secret-key'), false);

    const duplicate = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/create`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        connectorSlug: 'nessus',
        name: '生产 Nessus',
        config: {
          url: 'https://nessus.example.com:8834',
          accessKey: 'ak',
          secretKey: 'sk',
        },
      }),
    });
    assert.equal(duplicate.status, 409);

    const updateRes = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/update`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        id: created.profile.id,
        name: '预发 Nessus',
        config: {
          url: 'https://nessus-staging.example.com:8834',
          accessKey: 'new-access-key',
          secretKey: '',
        },
      }),
    });
    assert.equal(updateRes.status, 200);
    const updated = (await updateRes.json()) as { profile: ConnectorProfileDto };
    assert.equal(updated.profile.name, '预发 Nessus');
    assert.equal(updated.profile.config.secretKey, '');
    // Secret from the previous revision is kept when the form leaves it blank.
    assert.deepEqual(updated.profile.configuredSecrets, ['secretKey']);
    const stored = harness.ctx.store.findConnectorProfile(created.profile.id, 1)!;
    assert.equal(JSON.parse(stored.config_json).secretKey, 'super-secret-key');

    const trivyProfile = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/create`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({ connectorSlug: 'trivy', name: '默认 Trivy', config: {} }),
    });
    assert.equal(trivyProfile.status, 201);
    const trivyBody = (await trivyProfile.json()) as { profile: ConnectorProfileDto };
    assert.deepEqual(trivyBody.profile.config.scanners, ['vuln', 'misconfig']);
    assert.equal(trivyBody.profile.isDefault, true);

    // Other users cannot see or modify someone else's profiles.
    const otherList = await fetch(`${harness.baseUrl}/api/user/connectors/profiles`, {
      headers: authHeaders(otherToken),
    });
    const otherBody = (await otherList.json()) as { profiles: ConnectorProfileDto[] };
    assert.equal(otherBody.profiles.length, 0);
    const otherUpdate = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/update`, {
      method: 'POST',
      headers: authHeaders(otherToken, true),
      body: JSON.stringify({ id: created.profile.id, name: 'hijack' }),
    });
    assert.equal(otherUpdate.status, 404);
    const otherDelete = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/delete`, {
      method: 'POST',
      headers: authHeaders(otherToken, true),
      body: JSON.stringify({ id: created.profile.id }),
    });
    assert.equal(otherDelete.status, 404);
  } finally {
    await harness.close();
  }
});

test('connector jobs run through gRPC worker, save parsed reports and stay isolated', async () => {
  const harness = await startHarness();
  try {
    const token = await login(harness.baseUrl, 'admin', 'Admin@12345');
    const otherToken = await register(harness.baseUrl, 'job-outsider');

    const projectRes = await fetch(`${harness.baseUrl}/api/user/projects/create`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        name: '连接器扫描项目',
        product: 'VulnSight',
        version: 'v1.0',
        status: 'in_progress',
        lifecycleStatus: 'in_progress',
        planDueAt: '2026-12-20',
      }),
    });
    assert.equal(projectRes.status, 201);
    const project = ((await projectRes.json()) as { project: { id: string } }).project;

    const nessusCreate = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/create`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        connectorSlug: 'nessus',
        name: 'Nessus',
        config: {
          url: 'https://nessus.example.com:8834',
          accessKey: 'ak',
          secretKey: 'sk-secret',
          disableTlsChecks: false,
        },
      }),
    });
    const nessusProfile = ((await nessusCreate.json()) as { profile: ConnectorProfileDto }).profile;

    const trivyCreate = await fetch(`${harness.baseUrl}/api/user/connectors/profiles/create`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({ connectorSlug: 'trivy', name: 'Trivy', config: {} }),
    });
    const trivyProfile = ((await trivyCreate.json()) as { profile: ConnectorProfileDto }).profile;

    // Input validation
    const missingInput = await fetch(`${harness.baseUrl}/api/user/connectors/jobs`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        projectId: project.id,
        connectorSlug: 'nessus',
        profileId: nessusProfile.id,
        inputs: {},
      }),
    });
    assert.equal(missingInput.status, 400);
    const invalidInput = await fetch(`${harness.baseUrl}/api/user/connectors/jobs`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        projectId: project.id,
        connectorSlug: 'nessus',
        profileId: nessusProfile.id,
        inputs: { target: 'not a url' },
      }),
    });
    assert.equal(invalidInput.status, 400);

    // Mismatched profile
    const mismatch = await fetch(`${harness.baseUrl}/api/user/connectors/jobs`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        projectId: project.id,
        connectorSlug: 'nessus',
        profileId: trivyProfile.id,
        inputs: { target: 'https://demo.internal' },
      }),
    });
    assert.equal(mismatch.status, 400);

    // Other users cannot use this project or profile.
    const outsiderJob = await fetch(`${harness.baseUrl}/api/user/connectors/jobs`, {
      method: 'POST',
      headers: authHeaders(otherToken, true),
      body: JSON.stringify({
        projectId: project.id,
        connectorSlug: 'nessus',
        profileId: nessusProfile.id,
        inputs: { target: 'https://demo.internal' },
      }),
    });
    assert.equal(outsiderJob.status, 404);

    const startRes = await fetch(`${harness.baseUrl}/api/user/connectors/jobs`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        projectId: project.id,
        connectorSlug: 'nessus',
        profileId: nessusProfile.id,
        inputs: { target: 'https://demo.internal' },
      }),
    });
    assert.equal(startRes.status, 202);
    const started = ((await startRes.json()) as { job: ConnectorJobDto }).job;
    assert.equal(started.status, 'queued');

    const finished = await waitForJob(harness.baseUrl, token, project.id, started.id);
    assert.equal(finished.status, 'succeeded', finished.error);
    assert.equal(finished.findingsCount, 5);
    assert.deepEqual(finished.severity, { critical: 1, high: 1, medium: 1, low: 1, info: 1 });
    assert.match(finished.reportFile, /^nessus-scan-[a-f0-9]+\.json$/);

    const detailRes = await fetch(
      `${harness.baseUrl}/api/user/projects/detail?id=${project.id}`,
      { headers: authHeaders(token) },
    );
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as ProjectDetailDto;
    assert.equal(detail.scans.length, 1);
    assert.deepEqual(detail.scans[0]!.severity, {
      critical: 1,
      high: 1,
      medium: 1,
      low: 1,
      info: 1,
    });
    assert.equal(detail.scans[0]!.taskName, 'Nessus 扫描 · Nessus');
    assert.equal(detail.artifacts.reports.some((item) => item.name === finished.reportFile), true);
    assert.equal((detail.connectorJobs ?? []).some((job) => job.id === finished.id), true);
    assert.equal(detail.versions.some((ver) => ver.action === 'scan' && ver.note.includes('Nessus')), true);

    // Trivy run with a private repository token: token is not echoed back or stored in the report.
    const trivyRes = await fetch(`${harness.baseUrl}/api/user/connectors/jobs`, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({
        projectId: project.id,
        connectorSlug: 'trivy',
        profileId: trivyProfile.id,
        inputs: {
          repository: 'https://github.com/acme/web',
          token: 'private-token',
        },
      }),
    });
    assert.equal(trivyRes.status, 202);
    const trivyJob = ((await trivyRes.json()) as { job: ConnectorJobDto }).job;
    assert.equal(trivyJob.inputs.token, '');
    const trivyFinished = await waitForJob(harness.baseUrl, token, project.id, trivyJob.id);
    assert.equal(trivyFinished.status, 'succeeded', trivyFinished.error);
    const trivyStored = harness.ctx.store.findConnectorJob(trivyJob.id)!;
    assert.equal(trivyStored.inputs_json.includes('private-token'), false);

    // Connector error reporting
    process.env.FAKE_CONNECTOR_MODE = 'error';
    try {
      const failRes = await fetch(`${harness.baseUrl}/api/user/connectors/jobs`, {
        method: 'POST',
        headers: authHeaders(token, true),
        body: JSON.stringify({
          projectId: project.id,
          connectorSlug: 'nessus',
          profileId: nessusProfile.id,
          inputs: { target: 'https://fail.internal' },
        }),
      });
      const failStarted = ((await failRes.json()) as { job: ConnectorJobDto }).job;
      const failed = await waitForJob(harness.baseUrl, token, project.id, failStarted.id);
      assert.equal(failed.status, 'failed');
      assert.match(failed.error, /模拟连接器错误/);
    } finally {
      delete process.env.FAKE_CONNECTOR_MODE;
    }

    // Cancel a running job
    process.env.FAKE_DOCKER_SLEEP = '1';
    try {
      const cancelRes = await fetch(`${harness.baseUrl}/api/user/connectors/jobs`, {
        method: 'POST',
        headers: authHeaders(token, true),
        body: JSON.stringify({
          projectId: project.id,
          connectorSlug: 'nessus',
          profileId: nessusProfile.id,
          inputs: { target: 'https://slow.internal' },
        }),
      });
      const slowJob = ((await cancelRes.json()) as { job: ConnectorJobDto }).job;
      const cancel = await fetch(`${harness.baseUrl}/api/user/connectors/jobs/cancel`, {
        method: 'POST',
        headers: authHeaders(token, true),
        body: JSON.stringify({ jobId: slowJob.id }),
      });
      assert.equal(cancel.status, 200);
      const canceled = ((await cancel.json()) as { job: ConnectorJobDto }).job;
      assert.equal(canceled.status, 'canceled');
      const after = await waitForJob(harness.baseUrl, token, project.id, slowJob.id);
      assert.equal(after.status, 'canceled');
    } finally {
      delete process.env.FAKE_DOCKER_SLEEP;
    }

    // Project jobs are visible to all authenticated users on shared projects.
    const outsiderJobs = await fetch(
      `${harness.baseUrl}/api/user/connectors/jobs?projectId=${project.id}`,
      { headers: authHeaders(otherToken) },
    );
    assert.equal(outsiderJobs.status, 200);
  } finally {
    await harness.close();
  }
});
