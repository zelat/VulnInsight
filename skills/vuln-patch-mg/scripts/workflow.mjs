import { createHash, randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, unlinkSync, createReadStream, existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { basename, join, resolve } from 'node:path';
import { render } from './report.mjs';

const [dir, action, arg, digest] = process.argv.slice(2);
if (!dir || !action) throw Error('需要当前版本目录和操作');
const root = resolve(dir);
const file = join(root, '.vuln-patch-mg.json');
const lock = file + '.lock';
if (action !== 'status') {
  closeSync(openSync(lock, 'wx', 0o600));
  process.on('exit', () => unlinkSync(lock));
}
const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
const state = before ? JSON.parse(before) : {};
const phases = { baseline: '初扫', first: '首次复扫', second: '恢复重装后复扫' };
const rawDirName = '.vuln-patch-mg-raw';
const now = () => new Date().toISOString();
const day = time => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(time));

function check(valid, reason) {
  if (!valid) throw Error(reason);
}

async function verifyPackage(name, expected) {
  check(name && basename(name) === name && name.endsWith('.tar.gz'), '请指定当前版本的离线包文件名');
  const path = join(root, 'patches', name);
  check(lstatSync(path).isFile(), '补丁必须为普通文件');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  check(hash.digest('hex') === expected, '补丁校验失败');
}

function recordReport() {
  const rawBytes = readFileSync(arg);
  const { policy, result, credentialEvidence } = JSON.parse(rawBytes.toString('utf8'));
  const scanId = String(result.scan_id);
  check(state.scanId === scanId && /^\d+$/.test(scanId) && !Object.values(state.reports).some(r => r.id === scanId), '缺少独立的扫描 ID');
  check(result.simulated === false && (result.policy_id == null || Number(result.policy_id) === 4) && result.status === 'completed' && result.target === state.target, '需要对应目标的已完成真实扫描');
  const started = Date.parse(result.start_time);
  const ended = Date.parse(result.end_time);
  check(started >= Math.floor(Date.parse(state.since) / 1000) * 1000 && ended >= started && ended <= Date.now(), '扫描时间与当前步骤不符');
  const cutoff = day(started);
  check(policy.policy_id === 4 && policy.verified === true && policy.published_through === cutoff &&
    policy.modified_through === cutoff, '未核实策略 4 的两个当日截止日期');
  const findings = result.vulnerabilities;
  check(Array.isArray(findings), '缺少漏洞明细');
  const host = result.hosts?.[0];
  const credentialed = [true, 1, 'yes', 'true'].includes(host?.credentialed) ||
    (host?.credentialed == null && /Credentialed checks\s*:\s*yes\b/i.test(credentialEvidence ?? ''));
  const valid = result.complete === true && !result.evidence_missing?.length && credentialed && result.hosts?.length === 1 &&
    host.host === state.target && result.summary?.total_hosts === 1 && findings.length > 0 &&
    result.summary?.total_vulnerabilities === findings.length && !findings.some(v => Number(v.plugin_id) === 21745);
  const meta = { hostCount: result.hosts?.length ?? 0, phase: phases[action], scanId, target: state.target, day: cutoff,
    startedAt: result.start_time, finishedAt: result.end_time, coverage: valid ? '凭据及范围检查通过' : '覆盖未核实，禁止发布' };
  const raw = rawDirName + '/' + action + '-' + scanId + '.json';
  const rawPath = join(root, raw);
  if (existsSync(rawPath)) {
    check(lstatSync(rawPath).isFile() && readFileSync(rawPath).equals(rawBytes), '已有原始扫描结果且内容不同');
  } else {
    mkdirSync(join(root, rawDirName), { recursive: true, mode: 0o700 });
    const staging = join(root, '.raw-' + randomUUID());
    writeFileSync(staging, rawBytes, { flag: 'wx', mode: 0o600 });
    renameSync(staging, rawPath);
  }
  const { html, blocking } = render(meta, findings);
  const name = 'Nessus-' + phases[action] + '-' + cutoff + '-' + scanId + '.html';
  const path = join(root, 'reports', name);
  if (existsSync(path)) {
    check(lstatSync(path).isFile() && readFileSync(path, 'utf8') === html, '已有同名报告且内容不同');
  } else {
    const staging = join(root, '.report-' + randomUUID());
    writeFileSync(staging, html, { flag: 'wx', mode: 0o600 });
    renameSync(staging, path);
  }
  state.reports[action] = { id: scanId, name, valid, blocking, started, ended,
    hash: createHash('sha256').update(html).digest('hex'),
    raw, rawHash: createHash('sha256').update(rawBytes).digest('hex') };
  delete state.scanId;
  if (!valid) return action;
  if (action === 'baseline') return 'report';
  if (blocking > 0) return 'package';
  return action === 'first' ? 'restore' : 'ready';
}

async function advance() {
  if (action === 'begin') {
    check(isIP(arg) && !before, '需要单个测试 IP，已有流程请使用 status 续办');
    Object.assign(state, { versionId: basename(root), target: arg, reports: {} });
    return 'baseline';
  }
  check(before && state.versionId === basename(root), '请先绑定当前版本');
  if (action === 'started') {
    check(Object.hasOwn(phases, state.next) && !state.scanId && /^\d+$/.test(arg), '当前步骤已有任务或扫描 ID 无效');
    state.scanId = arg;
    return state.next;
  }
  if (action === 'failed') {
    check(state.scanId && state.scanId === arg, '失败任务 ID 与当前任务不符');
    delete state.scanId;
    return state.next;
  }
  check(state.next === action, '步骤不符，请查看 status');
  if (Object.hasOwn(phases, action)) return recordReport();
  if (action === 'report') {
    const baseline = state.reports?.baseline;
    check(baseline?.valid && /^\.vuln-patch-mg-raw\/baseline-\d+\.json$/.test(baseline.raw ?? '') &&
      /^[a-f0-9]{64}$/.test(baseline.rawHash ?? ''), '缺少完整的初扫原始扫描结果');
    const rawPath = join(root, baseline.raw);
    check(lstatSync(rawPath, { throwIfNoEntry: false })?.isFile() &&
      createHash('sha256').update(readFileSync(rawPath)).digest('hex') === baseline.rawHash,
      '初扫原始扫描结果已变更或缺失');
    const reportPath = join(root, 'reports', baseline.name);
    check(lstatSync(reportPath, { throwIfNoEntry: false })?.isFile() &&
      createHash('sha256').update(readFileSync(reportPath)).digest('hex') === baseline.hash,
      '缺少完整的漏洞分析报告');
    return 'package';
  }
  if (action === 'package') {
    await verifyPackage(arg, digest);
    state.patch = { name: arg, hash: digest };
    delete state.reports.first;
    delete state.reports.second;
    delete state.restoration;
    delete state.reinstalled;
    delete state.installed;
    return 'install';
  }
  if (action === 'install' || action === 'reinstall') {
    check(arg === state.patch.hash, '目标安装包的 SHA-256 与制包记录不符');
    await verifyPackage(state.patch.name, arg);
    state[action === 'install' ? 'installed' : 'reinstalled'] = { at: now(), hash: arg };
    return action === 'install' ? 'first' : 'second';
  }
  if (action === 'restore') {
    check(arg?.trim(), '需要运维恢复确认记录编号');
    state.restoration = { reference: arg.trim(), at: now() };
    return 'reinstall';
  }
  throw Error('当前流程已完成或操作无效');
}

if (action !== 'status') {
  state.next = await advance();
  if (action !== 'started') state.since = now();
  const temporary = file + '.' + randomUUID();
  writeFileSync(temporary, JSON.stringify(state, null, 2), { flag: 'wx', mode: 0o600 });
  renameSync(temporary, file);
}
console.log(JSON.stringify(state, null, 2));
