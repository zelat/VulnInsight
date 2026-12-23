import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  NessusPolicySyncError,
  syncProjectSshCredentials,
  type NessusPolicyConfig,
} from '../src/nessus-policy.js';

interface MockNessusState {
  policy: {
    uuid: string;
    credentials: { edit: Record<string, Record<string, unknown>> };
    settings: Record<string, unknown>;
  };
  requests: Array<{ method: string; url: string; apiKeys: string | undefined; body: unknown }>;
}

async function startMockNessus(initialPolicy: MockNessusState['policy']): Promise<{
  config: NessusPolicyConfig;
  state: MockNessusState;
  close: () => Promise<void>;
}> {
  const state: MockNessusState = {
    policy: structuredClone(initialPolicy),
    requests: [],
  };

  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '';
    const raw = await readBody(req);
    let body: unknown = undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    state.requests.push({
      method: req.method ?? '',
      url,
      apiKeys: req.headers['x-apikeys'] as string | undefined,
      body,
    });

    if (url === '/policies/4' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(state.policy));
      return;
    }
    if (url === '/policies/4' && req.method === 'PUT') {
      const payload = body as {
        uuid?: string;
        credentials?: { edit?: Record<string, Record<string, unknown>> };
      };
      const entry = payload?.credentials?.edit?.['5'];
      if (entry) {
        // Nessus never returns the plaintext password on readback; it masks it.
        state.policy.credentials.edit['5'] = {
          ...state.policy.credentials.edit['5'],
          username: entry.username,
          password: '********',
        };
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({}));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    config: {
      url: `http://127.0.0.1:${port}`,
      accessKey: 'test-access-key',
      secretKey: 'test-secret-key',
      allowSelfSigned: false,
      policyId: 4,
    },
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const basePolicy = () => ({
  uuid: 'policy-uuid-4',
  credentials: {
    edit: {
      '5': {
        username: 'old-user',
        password: '********',
        auth_method: 'password',
        custom_password_prompt: '',
        target_priority_list: '',
        elevate_privileges_with: 'Nothing',
      },
    },
  },
  settings: {
    name: 'ISA62443VA_04',
  },
});

test('syncs project SSH credentials into Nessus policy 4 and verifies readback', async () => {
  const mock = await startMockNessus(basePolicy());
  try {
    const record = await syncProjectSshCredentials(
      { ssh_username: '  deploy-user  ', ssh_password: 'NewPass!23' },
      { config: mock.config, now: () => new Date('2026-12-22T01:02:03.000Z') },
    );

    assert.deepEqual(record, {
      status: 'synced',
      policyId: 4,
      username: 'deploy-user',
      verified: true,
      syncedAt: '2026-12-22T01:02:03.000Z',
      message: '已将 SSH 账号 deploy-user 及密码同步到 Nessus 策略 4，并完成回读校验',
    });
    assert.equal(JSON.stringify(record).includes('NewPass!23'), false);

    const gets = mock.state.requests.filter(r => r.method === 'GET' && r.url === '/policies/4');
    const puts = mock.state.requests.filter(r => r.method === 'PUT' && r.url === '/policies/4');
    assert.equal(gets.length, 2, 'should read policy before update and read back after update');
    assert.equal(puts.length, 1);
    assert.equal(puts[0]!.apiKeys, 'accessKey=test-access-key; secretKey=test-secret-key');

    const putBody = puts[0]!.body as {
      uuid: string;
      credentials: { edit: Record<string, Record<string, unknown>> };
    };
    assert.equal(putBody.uuid, 'policy-uuid-4');
    assert.equal(putBody.credentials.edit['5']!.username, 'deploy-user');
    assert.equal(putBody.credentials.edit['5']!.password, 'NewPass!23');
    assert.equal(putBody.credentials.edit['5']!.auth_method, 'password');
    assert.equal(mock.state.policy.credentials.edit['5']!.username, 'deploy-user');
  } finally {
    await mock.close();
  }
});

test('fails readback verification when policy SSH username was not updated', async () => {
  const mock = await startMockNessus(basePolicy());
  const server = mock;
  // Override PUT behavior by intercepting? Use a dedicated server that ignores PUT.
  await server.close();

  const policy = basePolicy();
  const requests: string[] = [];
  const rejectServer = createServer((req, res) => {
    if (req.url === '/policies/4' && req.method === 'GET') {
      requests.push('GET');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(policy));
      return;
    }
    if (req.url === '/policies/4' && req.method === 'PUT') {
      requests.push('PUT');
      req.resume();
      req.on('end', () => {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({}));
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((resolve) => rejectServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = rejectServer.address() as AddressInfo;
  try {
    await assert.rejects(
      () =>
        syncProjectSshCredentials(
          { ssh_username: 'new-user', ssh_password: 'SecretPassword!1' },
          {
            config: {
              url: `http://127.0.0.1:${port}`,
              accessKey: 'ak',
              secretKey: 'sk',
              allowSelfSigned: false,
              policyId: 4,
            },
          },
        ),
      (error: unknown) => {
        assert.ok(error instanceof NessusPolicySyncError);
        assert.match(error.message, /回读校验失败/);
        assert.equal(error.message.includes('SecretPassword!1'), false);
        return true;
      },
    );
    assert.deepEqual(requests, ['GET', 'PUT', 'GET']);
  } finally {
    await new Promise<void>((resolve) => rejectServer.close(() => resolve()));
  }
});

test('skips sync when project SSH credentials are empty and errors when Nessus is unconfigured', async () => {
  const skipped = await syncProjectSshCredentials(
    { ssh_username: '   ', ssh_password: 'ignored-password' },
    { config: null },
  );
  assert.deepEqual(
    { status: skipped.status, policyId: skipped.policyId, verified: skipped.verified },
    { status: 'skipped', policyId: 4, verified: false },
  );
  assert.match(skipped.message, /未配置 SSH 账号或密码/);
  assert.equal(JSON.stringify(skipped).includes('ignored-password'), false);

  await assert.rejects(
    () =>
      syncProjectSshCredentials(
        { ssh_username: 'deploy-user', ssh_password: 'SecretPassword!2' },
        { config: null },
      ),
    (error: unknown) => {
      assert.ok(error instanceof NessusPolicySyncError);
      assert.match(error.message, /Nessus API 未完成配置/);
      assert.equal(error.message.includes('SecretPassword!2'), false);
      return true;
    },
  );
});
