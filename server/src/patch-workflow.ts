import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { artifactPath, parseReportFile, sanitizeFileName, versionDir, WorkspaceError } from './workspace.js';
import { environmentAddress } from './project-context.js';
import type { PipelineStage, ProjectRow } from './types.js';

const steps: Record<string, [PipelineStage, string]> = {
  baseline: ['vuln_scan', '等待初扫和分析报告'],
  package: ['patch_dev', '等待制作离线补丁包'],
  install: ['patch_install', '等待在测试环境安装补丁'],
  first: ['vuln_verify', '等待首次复扫'],
  restore: ['vuln_verify', '首次复扫通过，等待运维确认恢复初始环境'],
  reinstall: ['vuln_verify', '等待在恢复后的环境重新安装同一补丁包'],
  second: ['vuln_verify', '等待第二次复扫'],
  ready: ['vuln_verify', '两次复扫均无中危及以上漏洞，可以发布'],
};

type Scan = { id: string; name: string; hash: string; valid: boolean; blocking: number; started: number; ended: number };
type Installation = { hash: string; at: string };
interface State {
  next: string;
  scanId?: string;
  versionId: string;
  target: string;
  reports: { baseline: Scan; first: Scan; second: Scan };
  patch: { name: string; hash: string };
  installed: Installation;
  restoration: { at: string; reference: string };
  reinstalled: Installation;
}

export function patchWorkflow(root: string, project: ProjectRow, versionId: string) {
  const path = join(versionDir(root, project.id, versionId), '.vuln-patch-mg.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  const blocked = (message: string) => ({ ready: false, message, stage: 'vuln_verify' as PipelineStage });
  try {
    if (!stat.isFile()) return blocked('流程文件无效');
    const state: State = JSON.parse(readFileSync(path, 'utf8'));
    if (state.versionId !== versionId || state.target !== environmentAddress(project.test_env_url).ip || !state.target) {
      return blocked('测试环境或版本与扫描记录不符');
    }
    const [stage, message] = steps[state.next];
    if (state.next === 'baseline' && state.scanId) {
      return { ready: false, stage: 'vuln_report' as const, message: '等待初扫结果并生成漏洞分析报告' };
    }
    const { baseline, first, second } = state.reports;
    if (state.next !== 'ready') {
      const last = second ?? first ?? baseline;
      if (last && !last.valid) return { ready: false, stage, message: '扫描覆盖未核实，请重新扫描' };
      if (state.next === 'package' && (second ?? first)?.blocking > 0) {
        return { ready: false, stage, message: '复扫仍有中危及以上漏洞，请重新制包并验证' };
      }
      return { ready: false, stage, message };
    }
    const scans = [baseline, first, second];
    if (new Set(scans.map(s => s.id)).size !== 3 || scans.some(s => !s.valid || !s.id || !(s.ended >= s.started)) ||
        first.blocking !== 0 || second.blocking !== 0) return blocked('需要两次独立且无中危及以上漏洞的有效复扫');
    const { patch, installed, restoration, reinstalled } = state;
    const seconds = (date: string) => Math.floor(Date.parse(date) / 1000) * 1000;
    if (!restoration.reference.trim() || !(baseline.ended <= Date.parse(installed.at) &&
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
    return { ready: true, stage, message, patch, report: second.name };
  } catch {
    return blocked('流程记录或交付文件不完整，请核实后发布');
  }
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
