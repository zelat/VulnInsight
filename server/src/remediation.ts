import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { versionDir } from './workspace.js';
import type {
  RemediationChartCategoryDto,
  RemediationCoverageDto,
  RemediationScanDto,
  RemediationSeverityKey,
  RemediationSnapshotDto,
  RemediationUnfixedVulnerabilityDto,
  RemediationVulnerabilityDto,
  SeverityCounts,
} from './types.js';

const SEVERITY_KEYS: RemediationSeverityKey[] = ['critical', 'high', 'medium', 'low', 'info'];
const SEVERITY_LABELS: Record<RemediationSeverityKey, string> = {
  critical: '严重',
  high: '高危',
  medium: '中危',
  low: '低危',
  info: '信息泄露',
};
const PHASES = ['baseline', 'first', 'second'] as const;
type RemediationPhase = (typeof PHASES)[number];
const PHASE_LABELS: Record<RemediationPhase, string> = {
  baseline: '初次扫描',
  first: '首次复扫',
  second: '恢复重装后复扫',
};

const SEVERITY_ALIASES: Record<string, RemediationSeverityKey> = {
  critical: 'critical',
  crit: 'critical',
  severe: 'critical',
  严重: 'critical',
  致命: 'critical',
  high: 'high',
  高危: 'high',
  高: 'high',
  medium: 'medium',
  med: 'medium',
  中危: 'medium',
  中: 'medium',
  moderate: 'medium',
  low: 'low',
  低危: 'low',
  低: 'low',
  info: 'info',
  informational: 'info',
  信息: 'info',
  信息泄露: 'info',
  提示: 'info',
  信息级: 'info',
};

interface RawReportRef {
  id?: string | number;
  name?: string;
  raw?: string;
  rawHash?: string;
  valid?: boolean;
}

interface WorkflowState {
  reports?: Partial<Record<RemediationPhase, RawReportRef>>;
  patch?: { name?: string };
}

function emptySeverity(): SeverityCounts {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
}

function severityKey(value: unknown): RemediationSeverityKey {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 4) {
    return SEVERITY_KEYS[value]!;
  }
  const token = String(value ?? '').trim().toLowerCase().replace(/^["'\s]+|["'\s]+$/g, '');
  if (/^[0-4]$/.test(token)) return SEVERITY_KEYS[Number(token)]!;
  return SEVERITY_ALIASES[token] ?? 'info';
}

function positiveInt(value: unknown): number {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : 1;
}

function cvssValue(record: Record<string, unknown>): number | null {
  for (const key of ['cvss_score', 'cvssScore', 'cvss', 'cvss3_base_score', 'cvss_v3_base_score', 'cvss_base_score', 'cvss_v2_base_score']) {
    const raw = record[key];
    if (raw === null || raw === undefined || raw === '') continue;
    const numeric = Number(raw);
    if (Number.isFinite(numeric)) return numeric;
  }
  return null;
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map(item => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
      .filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value.split(/\r?\n|,\s*/).map(item => item.trim()).filter(Boolean);
  }
  return [];
}

function extractPaths(output: string): string[] {
  const paths = new Set<string>();
  for (const match of output.matchAll(/^\s*(?:Path|WAR file path)\s*:\s*(.+)$/gim)) {
    const value = match[1]?.trim();
    if (value) paths.add(value);
  }
  return [...paths];
}

function normalizeVulnerability(raw: unknown, host: string, target: string): RemediationVulnerabilityDto {
  const record = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pluginIdRaw = record.plugin_id ?? record.pluginId ?? (typeof record.id === 'string' ? record.id.replace(/^plugin-/, '') : record.id);
  const pluginId = pluginIdRaw === undefined || pluginIdRaw === null ? '' : String(pluginIdRaw);
  const id = String(record.id ?? (pluginId ? `plugin-${pluginId}` : record.name ?? ''));
  const name = String(record.name ?? record.plugin_name ?? '未命名漏洞');
  const pluginOutput = String(record.plugin_output ?? record.pluginOutput ?? '');
  const affectedSystems = stringArray(record.affected_systems ?? record.affectedSystems ?? record.assets ?? record.asset);
  const affectedAsset = affectedSystems.length ? affectedSystems.join(', ') : host || target || '—';
  const paths = extractPaths(pluginOutput);
  if (typeof record.path === 'string' && record.path.trim() && !paths.includes(record.path.trim())) {
    paths.unshift(record.path.trim());
  }
  return {
    id: id || `plugin-${pluginId || name}`,
    pluginId,
    name,
    severity: severityKey(record.severity ?? record.risk ?? record.risk_level ?? record.level),
    cvssScore: cvssValue(record),
    count: positiveInt(record.count ?? record.instances ?? 1),
    pluginFamily: String(record.plugin_family ?? record.family ?? ''),
    affectedSystems,
    affectedAsset,
    paths,
    pluginOutput,
    description: String(record.description ?? record.synopsis ?? ''),
    remediation: String(record.remediation ?? record.solution ?? ''),
    references: stringArray(record.references ?? record.reference ?? record.see_also),
  };
}

function readWorkflowState(root: string): WorkflowState | undefined {
  const path = join(root, '.vuln-patch-mg.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as WorkflowState;
  } catch {
    return undefined;
  }
}

function readRawSnapshot(root: string, ref: RawReportRef | undefined): Record<string, unknown> | null {
  const rawRelative = typeof ref?.raw === 'string' ? ref.raw.trim() : '';
  if (!rawRelative) return null;
  const path = resolve(root, rawRelative);
  if (path !== root && !path.startsWith(root + sep)) return null;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return null;
  const bytes = readFileSync(path);
  if (typeof ref?.rawHash === 'string' && /^[a-f0-9]{64}$/.test(ref.rawHash)
      && createHash('sha256').update(bytes).digest('hex') !== ref.rawHash) {
    return null;
  }
  try {
    const parsed = JSON.parse(bytes.toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const wrapper = parsed as Record<string, unknown>;
    return (wrapper.result && typeof wrapper.result === 'object'
      ? wrapper.result as Record<string, unknown>
      : wrapper);
  } catch {
    return null;
  }
}

function fallbackRawRef(root: string, phase: RemediationPhase): RawReportRef | undefined {
  const dir = join(root, '.vuln-patch-mg-raw');
  if (!existsSync(dir)) return undefined;
  const pattern = new RegExp(`^${phase}-(\\d+)\\.json$`);
  const candidates = readdirSync(dir)
    .map(name => ({ name, match: pattern.exec(name) }))
    .filter((item): item is { name: string; match: RegExpExecArray } => Boolean(item.match))
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]));
  const latest = candidates.at(-1);
  if (!latest) return undefined;
  return {
    id: latest.match[1],
    raw: `.vuln-patch-mg-raw/${latest.name}`,
  };
}

function buildScan(root: string, phase: RemediationPhase, ref: RawReportRef | undefined): RemediationScanDto | null {
  const effective = ref?.raw ? ref : (ref ?? fallbackRawRef(root, phase));
  const result = readRawSnapshot(root, effective);
  if (!result) return null;
  const hosts = Array.isArray(result.hosts) ? result.hosts : [];
  const firstHost = (hosts[0] && typeof hosts[0] === 'object' ? hosts[0] : {}) as Record<string, unknown>;
  const host = typeof firstHost.host === 'string' ? firstHost.host : '';
  const targetRaw = result.target;
  const target = Array.isArray(targetRaw) ? targetRaw.map(String).join(', ') : String(targetRaw ?? '');
  const rawFindings = Array.isArray(result.vulnerabilities) ? result.vulnerabilities : [];
  const severity = emptySeverity();
  const vulnerabilities = rawFindings.map((item) => {
    const vulnerability = normalizeVulnerability(item, host, target);
    severity[vulnerability.severity] += vulnerability.count;
    return vulnerability;
  });
  const total = SEVERITY_KEYS.reduce((sum, key) => sum + severity[key], 0);
  return {
    phase,
    phaseLabel: PHASE_LABELS[phase],
    scanId: String(effective?.id ?? result.scan_id ?? ''),
    fileName: String(effective?.name ?? ''),
    target: target || host,
    startedAt: String(result.start_time ?? result.started_at ?? ''),
    finishedAt: String(result.end_time ?? result.finished_at ?? ''),
    valid: effective?.valid !== false,
    total,
    severity,
    vulnerabilities,
  };
}

function chartCategories(baseline: RemediationScanDto | null, latestRescan: RemediationScanDto | null): RemediationChartCategoryDto[] {
  return SEVERITY_KEYS.map(key => ({
    key,
    label: SEVERITY_LABELS[key],
    initial: baseline?.severity[key] ?? 0,
    rescan: latestRescan?.severity[key] ?? 0,
  }));
}

function vulnerabilityKey(vulnerability: RemediationVulnerabilityDto): string {
  return vulnerability.pluginId || vulnerability.id || vulnerability.name;
}

function buildCoverage(
  baseline: RemediationScanDto | null,
  latestRescan: RemediationScanDto | null,
  patchName?: string,
): RemediationCoverageDto {
  const baselineCounts = new Map<string, number>();
  const rescanCounts = new Map<string, number>();
  for (const vulnerability of baseline?.vulnerabilities ?? []) {
    const key = vulnerabilityKey(vulnerability);
    baselineCounts.set(key, (baselineCounts.get(key) ?? 0) + vulnerability.count);
  }
  for (const vulnerability of latestRescan?.vulnerabilities ?? []) {
    const key = vulnerabilityKey(vulnerability);
    rescanCounts.set(key, (rescanCounts.get(key) ?? 0) + vulnerability.count);
  }
  let fixed = 0;
  if (latestRescan) {
    for (const [key, initial] of baselineCounts) {
      const remaining = Math.min(initial, rescanCounts.get(key) ?? 0);
      fixed += initial - remaining;
    }
  }
  const unfixed = latestRescan ? latestRescan.total : (baseline?.total ?? 0);
  const total = fixed + unfixed;
  return {
    fixed,
    unfixed,
    total,
    ratio: total > 0 ? fixed / total : 0,
    ...(patchName ? { patchName } : {}),
  };
}

function buildUnfixed(
  baseline: RemediationScanDto | null,
  latestRescan: RemediationScanDto | null,
): RemediationUnfixedVulnerabilityDto[] {
  const baselineCounts = new Map<string, number>();
  for (const vulnerability of baseline?.vulnerabilities ?? []) {
    const key = vulnerabilityKey(vulnerability);
    baselineCounts.set(key, (baselineCounts.get(key) ?? 0) + vulnerability.count);
  }
  const source = latestRescan?.vulnerabilities ?? baseline?.vulnerabilities ?? [];
  const phase: RemediationPhase = latestRescan?.phase ?? 'baseline';
  return source.map((vulnerability) => {
    const key = vulnerabilityKey(vulnerability);
    const baselineCount = baselineCounts.get(key) ?? 0;
    let reason: string;
    if (!latestRescan) {
      reason = `尚未完成补丁复扫验证，初次扫描检出 ${vulnerability.count} 个实例待修复`;
    } else if (baselineCount === 0) {
      reason = `${latestRescan.phaseLabel}新发现漏洞，当前补丁未覆盖（${vulnerability.count} 个实例）`;
    } else if (vulnerability.count < baselineCount) {
      reason = `补丁仅部分修复：初次扫描 ${baselineCount} 个实例，${latestRescan.phaseLabel}仍有 ${vulnerability.count} 个实例未修复`;
    } else {
      reason = `${latestRescan.phaseLabel}仍检出该漏洞，当前补丁未完全修复（${vulnerability.count} 个实例）`;
    }
    return { ...vulnerability, reason, phase, baselineCount };
  });
}

export function buildRemediation(workspaceRoot: string, projectId: string, versionId: string): RemediationSnapshotDto {
  const root = resolve(versionDir(workspaceRoot, projectId, versionId));
  const state = readWorkflowState(root);
  const baseline = buildScan(root, 'baseline', state?.reports?.baseline);
  const rescans = (['first', 'second'] as const)
    .map(phase => buildScan(root, phase, state?.reports?.[phase]))
    .filter((scan): scan is RemediationScanDto => Boolean(scan));
  const latestRescan = rescans.at(-1) ?? null;
  const patchName = typeof state?.patch?.name === 'string' && state.patch.name ? state.patch.name : undefined;
  const available = Boolean(baseline || rescans.length);
  return {
    versionId,
    available,
    ...(available ? {} : { message: '当前版本暂无原始扫描数据，完成初次扫描并生成原始结果后可查看修复看板。' }),
    baseline,
    rescans,
    latestRescan,
    chart: chartCategories(baseline, latestRescan),
    coverage: buildCoverage(baseline, latestRescan, patchName),
    unfixed: buildUnfixed(baseline, latestRescan),
  };
}
