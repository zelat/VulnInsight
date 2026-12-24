import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  artifactPath,
  isPatchCoverageReportFile,
  parseReportFile,
  sanitizeFileName,
  versionDir,
  WorkspaceError,
} from './workspace.js';
import { environmentAddress } from './project-context.js';
import type { PatchReviewDto, PipelineStage, ProjectRow, ScanRecordDto } from './types.js';

const steps: Record<string, [PipelineStage, string]> = {
  baseline: ['vuln_scan', '等待初扫和分析报告'],
  report: ['vuln_report', '初扫完成，等待核对漏洞分析报告'],
  package: ['patch_dev', '等待制作离线补丁包'],
  coverage: ['patch_review', '补丁制作完成，请确认补丁覆盖与阻塞报告'],
  install: ['patch_install', '等待在测试环境安装补丁'],
  first: ['vuln_verify', '等待首次复扫'],
  restore: ['vuln_verify', '首次复扫通过，等待运维确认恢复初始环境'],
  reinstall: ['vuln_verify', '等待在恢复后的环境重新安装同一补丁包'],
  second: ['vuln_verify', '等待第二次复扫'],
  ready: ['vuln_verify', '两次复扫均无中危及以上漏洞，可以发布'],
};

type Scan = {
  id: string;
  name: string;
  hash: string;
  valid: boolean;
  blocking: number;
  started: number;
  ended: number;
  raw?: string;
  rawHash?: string;
};
type Installation = { hash: string; at: string };
interface CoverageReportRecord { name: string; hash: string; at?: string }
interface PatchReviewRecord { status: 'pending' | 'accepted' | 'rework'; patch: string; feedback?: string; at?: string }
interface State {
  next: string;
  scanId?: string;
  versionId: string;
  target: string;
  reports: { baseline: Scan; first: Scan; second: Scan };
  patch?: { name: string; hash: string };
  coverageReport?: CoverageReportRecord;
  patchReview?: PatchReviewRecord;
  installed: Installation;
  restoration: { at: string; reference: string };
  reinstalled: Installation;
}

const COVERAGE_REPORT_MARKER = '<!-- vuln-patch-mg:coverage-report-template:v1.0 -->';

function hasCoverageReportSections(text: string): boolean {
  const content = text.trim();
  return content.startsWith(COVERAGE_REPORT_MARKER) &&
    /\{\{[^}]+\}\}/.test(content) === false &&
    /^#\s+\S/m.test(content) &&
    /^##\s+基本信息\s*$/m.test(content) &&
    /^##\s+补丁覆盖范围\s*$/m.test(content) &&
    /^###\s+一、覆盖总体\s*$/m.test(content) &&
    /^###\s+二、已修复软件包清单（目标版本 → 补丁版本）\s*$/m.test(content) &&
    /^###\s+三、覆盖的 USN 安全公告清单\s*$/m.test(content) &&
    /^###\s+四、覆盖的组件\/路径\s*$/m.test(content) &&
    /^##\s+阻塞点说明\s*$/m.test(content) &&
    /^###\s+一、内核（未覆盖）\s*$/m.test(content) &&
    /^###\s+二、系统安全更新缺口/m.test(content) &&
    /^###\s+三、应用自带组件/m.test(content) &&
    /^###\s+四、其他发现/m.test(content) &&
    /^##\s+风险评估\s*$/m.test(content) &&
    /^###\s+一、残留风险等级\s*$/m.test(content) &&
    /^###\s+二、影响范围\s*$/m.test(content) &&
    /^###\s+三、结论\s*$/m.test(content);
}

function validateCoverageState(root: string, project: ProjectRow, versionId: string, state: State) {
  const record = state.coverageReport;
  if (!record?.name || !record.hash ||
      sanitizeFileName(record.name) !== record.name || !isPatchCoverageReportFile(record.name) ||
      !/^[a-f0-9]{64}$/.test(record.hash)) return { valid: false };
  const report = join(versionDir(root, project.id, versionId), 'reports', record.name);
  if (!lstatSync(report, { throwIfNoEntry: false })?.isFile()) return { valid: false };
  try {
    const data = readFileSync(report);
    if (createHash('sha256').update(data).digest('hex') !== record.hash) return { valid: false };
    if (!hasCoverageReportSections(data.toString('utf8'))) return { valid: false };
    return { valid: true };
  } catch {
    return { valid: false };
  }
}

function reviewOf(state: State): PatchReviewDto | undefined {
  const review = state.patchReview;
  if (!review || !['pending', 'accepted', 'rework'].includes(review.status)) return undefined;
  return {
    status: review.status,
    patch: typeof review.patch === 'string' ? review.patch : '',
    feedback: typeof review.feedback === 'string' ? review.feedback : '',
    at: typeof review.at === 'string' ? review.at : '',
  };
}

export function workflowCoverageReportName(root: string, project: ProjectRow, versionId: string) {
  const path = join(versionDir(root, project.id, versionId), '.vuln-patch-mg.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return undefined;
  try {
    const state = JSON.parse(readFileSync(path, 'utf8')) as { coverageReport?: { name?: unknown } };
    const name = state.coverageReport?.name;
    return typeof name === 'string' && name && sanitizeFileName(name) === name && isPatchCoverageReportFile(name)
      ? name
      : undefined;
  } catch {
    return undefined;
  }
}

export function workflowReportNames(root: string, project: ProjectRow, versionId: string) {
  const names: Partial<Record<'baseline' | 'first' | 'second', string>> = {};
  const path = join(versionDir(root, project.id, versionId), '.vuln-patch-mg.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return names;
  try {
    const state = JSON.parse(readFileSync(path, 'utf8')) as { reports?: Record<string, { name?: unknown }> };
    for (const key of ['baseline', 'first', 'second'] as const) {
      const name = state.reports?.[key]?.name;
      if (typeof name === 'string' && name) names[key] = name;
    }
  } catch {
    // Ignore malformed workflow state for the overview list.
  }
  return names;
}

function ingestedScanReady(
  root: string,
  project: ProjectRow,
  versionId: string,
  scan: Scan | undefined,
  records?: ScanRecordDto[],
) {
  if (!scan?.valid || !scan.id || !scan.name || !scan.raw || !scan.rawHash) return false;
  if (!/^\.vuln-patch-mg-raw\/(baseline|first|second)-\d+\.json$/.test(scan.raw)) return false;
  if (!/^[a-f0-9]{64}$/.test(scan.rawHash) || !/^[a-f0-9]{64}$/.test(scan.hash)) return false;
  const versionRoot = versionDir(root, project.id, versionId);
  const rawPath = join(versionRoot, scan.raw);
  const rawStat = lstatSync(rawPath, { throwIfNoEntry: false });
  if (!rawStat?.isFile()) return false;
  try {
    const rawData = readFileSync(rawPath);
    if (createHash('sha256').update(rawData).digest('hex') !== scan.rawHash) return false;
    const parsed = JSON.parse(rawData.toString('utf8')) as { result?: { status?: unknown; complete?: unknown } };
    if (parsed.result?.status !== 'completed' || parsed.result?.complete !== true) return false;
  } catch {
    return false;
  }
  if (sanitizeFileName(scan.name) !== scan.name) return false;
  const report = artifactPath(root, project.id, 'report', scan.name, versionId);
  const reportStat = lstatSync(report, { throwIfNoEntry: false });
  if (!reportStat?.isFile()) return false;
  try {
    if (createHash('sha256').update(readFileSync(report)).digest('hex') !== scan.hash) return false;
  } catch {
    return false;
  }
  if (records && !records.some(record => record.fileName === scan.name)) return false;
  return true;
}

export function patchWorkflow(
  root: string,
  project: ProjectRow,
  versionId: string,
  ingestedScans?: ScanRecordDto[],
) {
  const path = join(versionDir(root, project.id, versionId), '.vuln-patch-mg.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  const blocked = (message: string, stage: PipelineStage = 'vuln_verify') => ({ ready: false, message, stage });
  try {
    if (!stat.isFile()) return blocked('流程文件无效');
    const state: State = JSON.parse(readFileSync(path, 'utf8'));
    if (state.versionId !== versionId || state.target !== environmentAddress(project.test_env_url).ip || !state.target) {
      return blocked('测试环境或版本与扫描记录不符');
    }
    const step = steps[state.next];
    if (!step) return blocked('流程步骤无效，请核实后继续');
    const [stage, message] = step;
    const { baseline, first, second } = state.reports;
    const review = reviewOf(state);
    const coverage = validateCoverageState(root, project, versionId, state);
    const extras = {
      ...(review ? { review } : {}),
      ...(state.coverageReport && coverage.valid
        ? { coverageReport: { name: state.coverageReport.name, hash: state.coverageReport.hash } }
        : {}),
    };
    if (state.next === 'baseline') {
      if (state.scanId) {
        return { ready: false, stage: 'vuln_scan' as const, message: '漏洞扫描中，等待扫描任务完成' };
      }
      if (baseline && ingestedScanReady(root, project, versionId, baseline, ingestedScans)) {
        return { ready: false, stage: 'vuln_report' as const, message: steps.report![1] };
      }
      if (baseline && !baseline.valid) {
        return { ready: false, stage: 'vuln_scan' as const, message: '扫描覆盖未核实，请重新扫描' };
      }
      return { ready: false, stage: 'vuln_scan' as const, message };
    }
    if (state.next === 'report') {
      if (!ingestedScanReady(root, project, versionId, baseline, ingestedScans)) {
        return { ready: false, stage: 'vuln_scan' as const, message: '等待初扫扫描任务完成且原始扫描结果完整入库' };
      }
      return { ready: false, stage, message };
    }
    if (state.next === 'coverage') {
      if (!state.patch?.name || !state.patch?.hash) {
        return { ready: false, stage: 'patch_review' as const, message: '缺少当前补丁记录，请重新制作补丁', ...extras };
      }
      if (!coverage.valid) {
        return {
          ready: false,
          stage: 'patch_review' as const,
          message: '补丁覆盖与阻塞报告缺失、格式不符或已变更，请重新生成并执行 package',
          ...extras,
        };
      }
      if (state.patchReview?.status !== 'pending') {
        return { ready: false, stage: 'patch_review' as const, message: '等待确认当前补丁', ...extras };
      }
      return { ready: false, stage: 'patch_review' as const, message: '补丁制作完成，请确认接收当前补丁或指出不足', ...extras };
    }
    if (['install', 'first', 'restore', 'reinstall', 'second'].includes(state.next)) {
      if (!coverage.valid) {
        return {
          ready: false,
          stage: 'patch_review' as const,
          message: '缺少有效的补丁覆盖与阻塞报告，请重新生成并执行 package',
          ...extras,
        };
      }
      if (state.patchReview?.status !== 'accepted' || state.patchReview.patch !== state.patch?.name) {
        return {
          ready: false,
          stage: 'patch_review' as const,
          message: '补丁尚未确认接收，请先在确认弹窗中确认或退回补丁制作',
          ...extras,
        };
      }
    }
    if (state.next !== 'ready') {
      const last = second ?? first ?? baseline;
      if (last && !last.valid) return { ready: false, stage, message: '扫描覆盖未核实，请重新扫描', ...extras };
      if (state.next === 'package' && (second ?? first)?.blocking > 0) {
        return { ready: false, stage, message: '复扫仍有中危及以上漏洞，请重新制包并验证', ...extras };
      }
      if (state.next === 'package' && state.patchReview?.status === 'rework') {
        const feedback = (state.patchReview.feedback ?? '').trim();
        return {
          ready: false,
          stage,
          message: feedback ? `补丁已退回补丁制作：${feedback}` : '补丁已退回补丁制作，请根据反馈重新制作补丁与报告',
          ...extras,
        };
      }
      return { ready: false, stage, message, ...extras };
    }
    if (!coverage.valid || state.patchReview?.status !== 'accepted' || state.patchReview.patch !== state.patch?.name) {
      return blocked('缺少已确认的补丁覆盖与阻塞报告');
    }
    const scans = [baseline, first, second];
    if (new Set(scans.map(s => s.id)).size !== 3 || scans.some(s => !s.valid || !s.id || !(s.ended >= s.started)) ||
        first.blocking !== 0 || second.blocking !== 0) return blocked('需要两次独立且无中危及以上漏洞的有效复扫');
    const { patch, installed, restoration, reinstalled } = state;
    const seconds = (date: string) => Math.floor(Date.parse(date) / 1000) * 1000;
    if (!patch || !installed || !restoration || !restoration.reference.trim() || !reinstalled) {
      return blocked('安装、恢复或复扫记录不完整');
    }
    if (!(baseline.ended <= Date.parse(installed.at) &&
        seconds(installed.at) <= first.started && first.ended <= Date.parse(restoration.at) &&
        Date.parse(restoration.at) <= Date.parse(reinstalled.at) && seconds(reinstalled.at) <= second.started)) {
      return blocked('安装、恢复或复扫顺序不完整');
    }
    if (!/^[a-f0-9]{64}$/.test(patch.hash) || installed.hash !== patch.hash || reinstalled.hash !== patch.hash ||
        sanitizeFileName(patch.name) !== patch.name ||
        !lstatSync(artifactPath(root, project.id, 'patch', patch.name, versionId)).isFile()) {
      return blocked('两次安装需要同一份离线补丁');
    }
    for (const scan of scans) {
      const report = artifactPath(root, project.id, 'report', scan.name, versionId);
      if (sanitizeFileName(scan.name) !== scan.name || !lstatSync(report).isFile()) return blocked('缺少扫描报告');
      const data = readFileSync(report);
      const parsed = parseReportFile(scan.name, data);
      const { critical, high, medium } = parsed.severity;
      if (createHash('sha256').update(data).digest('hex') !== scan.hash || parsed.target !== state.target ||
          parsed.scanPolicy !== 'Nessus · policy_id=4' || !scan.name.endsWith('-' + scan.id + '.html') ||
          critical + high + medium !== scan.blocking || Date.parse(parsed.startedAt) !== scan.started ||
          Date.parse(parsed.finishedAt) !== scan.ended) return blocked('报告已变更，请重新核实扫描记录');
    }
    return { ready: true, stage, message, patch, report: second.name, ...extras };
  } catch {
    return blocked('流程记录或交付文件不完整，请核实后发布');
  }
}

export function resolvePatchReview(
  root: string,
  project: ProjectRow,
  versionId: string,
  action: 'accept' | 'rework',
  feedback = '',
  at = new Date().toISOString(),
) {
  const path = join(versionDir(root, project.id, versionId), '.vuln-patch-mg.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new WorkspaceError('漏洞处理流程尚未进入补丁确认阶段', 409);
  let state: State;
  try {
    state = JSON.parse(readFileSync(path, 'utf8')) as State;
  } catch {
    throw new WorkspaceError('流程记录无效，无法确认补丁', 409);
  }
  if (state.versionId !== versionId) throw new WorkspaceError('流程版本与当前版本不符', 409);
  if (state.next !== 'coverage') throw new WorkspaceError('当前流程不在补丁确认阶段，请刷新后重试', 409);
  const patch = state.patch;
  if (!patch?.name || !patch.hash) throw new WorkspaceError('缺少当前补丁记录，无法确认', 409);
  if (state.patchReview?.status !== 'pending') throw new WorkspaceError('当前没有待确认的补丁', 409);
  if (!validateCoverageState(root, project, versionId, state).valid) {
    throw new WorkspaceError('补丁覆盖与阻塞报告无效，无法确认补丁', 409);
  }
  if (action === 'accept') {
    state.next = 'install';
    state.patchReview = { status: 'accepted', patch: patch.name, feedback: '', at };
  } else {
    const text = feedback.trim();
    if (!text) throw new WorkspaceError('请填写当前补丁存在的不足与缺失内容', 400);
    if (text.length > 4000) throw new WorkspaceError('不足说明不能超过 4000 个字符', 400);
    state.next = 'package';
    state.patchReview = { status: 'rework', patch: patch.name, feedback: text, at };
    delete state.patch;
    delete state.coverageReport;
  }
  const temporary = `${path}.${randomUUID()}`;
  writeFileSync(temporary, JSON.stringify(state, null, 2), { flag: 'wx', mode: 0o600 });
  renameSync(temporary, path);
  return { state, flow: patchWorkflow(root, project, versionId) };
}

export async function verifyRelease(root: string, project: ProjectRow, versionId: string, patch: string, report: string) {
  const flow = patchWorkflow(root, project, versionId);
  if (!flow) return;
  if (!flow.ready || !('patch' in flow)) throw new WorkspaceError(flow.message, 409);
  if (patch !== flow.patch.name || report !== flow.report) throw new WorkspaceError('请选择已验证的补丁与第二次复扫报告', 409);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(artifactPath(root, project.id, 'patch', patch, versionId))) hash.update(chunk);
  const current = patchWorkflow(root, project, versionId);
  if (hash.digest('hex') !== flow.patch.hash || !current || !('report' in current) || current.report !== report) {
    throw new WorkspaceError('交付文件或流程已变更，请重新验证', 409);
  }
}
