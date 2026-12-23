import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const script = join(import.meta.dirname, '../../skills/vuln-patch-mg/scripts/workflow.mjs');

function shanghaiDay(time: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(time);
}

function previousDay(value: string): string {
  const date = new Date(value + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function baselineWithPolicy(
  policy: Record<string, unknown>,
  options: { scanId?: number; startTime?: Date; endTime?: Date } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'vi-workflow-cutoff-'));
  try {
    mkdirSync(join(dir, 'reports'), { recursive: true });
    mkdirSync(join(dir, 'patches'), { recursive: true });
    const target = '192.0.2.10';
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [script, dir, ...args], { encoding: 'utf8' });
    const scanId = options.scanId ?? 10;
    assert.equal(run('begin', target).status, 0);
    assert.equal(run('started', '10').status, 0);
    const now = new Date();
    const started = options.startTime ?? now;
    const ended = options.endTime ?? now;
    const rawPath = join(dir, 'result.json');
    writeFileSync(
      rawPath,
      JSON.stringify({
        policy,
        result: {
          target,
          scan_id: scanId,
          simulated: false,
          complete: true,
          status: 'completed',
          start_time: started.toISOString(),
          end_time: ended.toISOString(),
          hosts: [{ host: target, credentialed: true }],
          summary: { total_hosts: 1, total_vulnerabilities: 1 },
          vulnerabilities: [
            {
              plugin_id: 10,
              name: 'demo vulnerability',
              count: 1,
              severity: 'high',
              plugin_output: 'Path : /opt/demo.jar',
            },
          ],
        },
      }),
    );
    return run('baseline', rawPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('workflow accepts policy 4 with only a publication-date cutoff', () => {
  const cutoff = previousDay(shanghaiDay(new Date()));
  const result = baselineWithPolicy({
    verified: true,
    policy_id: 4,
    published_through: cutoff,
    modified_through: null,
  });
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout) as {
    next: string;
    reports: { baseline: { valid: boolean } };
  };
  assert.equal(parsed.reports.baseline.valid, true);
  assert.equal(parsed.next, 'report');
});

test('workflow still rejects policy 4 when both cutoffs are missing or stale', () => {
  const cutoff = previousDay(shanghaiDay(new Date()));
  const missingBoth = baselineWithPolicy({
    verified: true,
    policy_id: 4,
    published_through: null,
    modified_through: null,
  });
  assert.notEqual(missingBoth.status, 0);
  assert.match(missingBoth.stderr, /未核实策略 4 的前一日截止日期/);

  const stalePublished = baselineWithPolicy({
    verified: true,
    policy_id: 4,
    published_through: cutoff + 'T00:00:00',
    modified_through: null,
  });
  assert.notEqual(stalePublished.status, 0);
  assert.match(stalePublished.stderr, /未核实策略 4 的前一日截止日期/);
});

test('workflow validates bound Nessus scan id without comparing scan start time to step time', () => {
  const startTime = new Date(Date.now() - 5 * 60 * 1000);
  const cutoff = previousDay(shanghaiDay(startTime));
  const policy = {
    verified: true,
    policy_id: 4,
    published_through: cutoff,
    modified_through: null,
  };
  const early = baselineWithPolicy(policy, { startTime, endTime: startTime });
  assert.equal(early.status, 0, early.stderr);
  assert.equal(JSON.parse(early.stdout).next, 'report');

  const mismatch = baselineWithPolicy(policy, { scanId: 11, startTime, endTime: startTime });
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /缺少独立的扫描 ID/);
});

test('workflow verifies modification-date cutoff when policy configures both', () => {
  const cutoff = previousDay(shanghaiDay(new Date()));
  const bothOk = baselineWithPolicy({
    verified: true,
    policy_id: 4,
    published_through: cutoff,
    modified_through: cutoff,
  });
  assert.equal(bothOk.status, 0, bothOk.stderr);
  assert.equal(JSON.parse(bothOk.stdout).next, 'report');

  const modifiedStale = baselineWithPolicy({
    verified: true,
    policy_id: 4,
    published_through: cutoff,
    modified_through: cutoff + 'T00:00:00',
  });
  assert.notEqual(modifiedStale.status, 0);
  assert.match(modifiedStale.stderr, /未核实策略 4 的前一日截止日期/);
});
