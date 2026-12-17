import assert from 'node:assert/strict';
import test from 'node:test';
import { createNessusReports } from './nessus-reports.mjs';

const config = {
  NESSUS_URL: 'https://nessus.example.invalid:8834',
  NESSUS_ACCESS_KEY: 'fixture-ak',
  NESSUS_SECRET_KEY: 'fixture-sk',
};

test('requires the full configuration and an HTTPS origin', () => {
  assert.equal(createNessusReports({}), null);
  assert.throws(() => createNessusReports({ NESSUS_URL: config.NESSUS_URL }), /同时配置/);
  for (const NESSUS_URL of [
    'http://nessus.example.invalid', 'https://user:pass@nessus.example.invalid',
    'https://nessus.example.invalid/other', 'https://nessus.example.invalid/?token=other',
  ]) {
    assert.throws(() => createNessusReports({ ...config, NESSUS_URL }), /HTTPS 服务地址/);
  }
});

test('queries only existing scans and returns an aggregate without target or plugin details', async () => {
  const paths = [];
  const reports = createNessusReports(config, async (url, options) => {
    assert.equal(url.origin, config.NESSUS_URL);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['X-ApiKeys'], 'accessKey=fixture-ak; secretKey=fixture-sk');
    paths.push(url.pathname);
    return Response.json(url.pathname === '/scans'
      ? { scans: [{ id: 17, status: 'completed', name: 'private-scan-name' }, { id: 'bad' }] }
      : {
          info: { status: 'completed', targets: 'internal-target' },
          vulnerabilities: [{ severity: 3, plugin_name: 'private-plugin' }, { severity: 0 }, { severity: 3 }],
        });
  });
  assert.deepEqual(await reports.list(), {
    scans: [{ id: '17', status: 'completed' }], truncated: false, simulated: false,
  });
  assert.deepEqual(await reports.summary('17'), {
    scan_id: '17', status: 'completed',
    plugins_by_severity: { info: 1, low: 0, medium: 0, high: 2, critical: 0 },
    simulated: false,
  });
  for (const id of ['../18', '17/hosts', '17?foo=bar', '0', '9999999999999999']) {
    await assert.rejects(reports.summary(id), /数字 ID/);
  }
  assert.deepEqual(paths, ['/scans', '/scans/17']);
});

test('upstream errors do not return the upstream response body', async () => {
  const reports = createNessusReports(config, async () => new Response('fixture-sk', { status: 403 }));
  await assert.rejects(reports.list(), error =>
    error.message.includes('拒绝访问') && !error.message.includes('fixture-sk'));
});
