import type { SeverityCounts } from '../types.js';
import type { ConnectorCapability, ConnectorDefinition } from './registry.js';
import type { ConnectorFinding } from './runtime.js';

export function emptySeverityCounts(): SeverityCounts {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
}

export function summarizeSeverity(findings: ConnectorFinding[]): SeverityCounts {
  const counts = emptySeverityCounts();
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }
  return counts;
}

function formatDuration(startIso: string, endIso: string): string {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '';
  const seconds = Math.round((end - start) / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest > 0 ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}

function targetOf(inputs: Record<string, unknown>): string {
  const candidate = inputs.target ?? inputs.repository ?? inputs.url ?? inputs.host;
  if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().slice(0, 200);
  for (const value of Object.values(inputs)) {
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 200);
  }
  return '';
}

function countHosts(findings: ConnectorFinding[], target: string): number {
  const hosts = new Set<string>();
  for (const finding of findings) {
    if (finding.host) hosts.add(finding.host);
    else if (finding.ip) hosts.add(finding.ip);
  }
  if (hosts.size > 0) return hosts.size;
  return target ? 1 : 0;
}

export interface ConnectorReportInput {
  connector: ConnectorDefinition;
  capability: ConnectorCapability;
  profileName: string;
  inputs: Record<string, unknown>;
  findings: ConnectorFinding[];
  startedAt: string;
  finishedAt: string;
}

export interface ConnectorReportOutput {
  fileName: string;
  buffer: Buffer;
  severity: SeverityCounts;
  totalFindings: number;
}

export function buildConnectorReport(jobId: string, input: ConnectorReportInput): ConnectorReportOutput {
  const severity = summarizeSeverity(input.findings);
  const target = targetOf(input.inputs);
  const startedAt = input.startedAt;
  const finishedAt = input.finishedAt;
  const taskName = `${input.connector.name} 扫描 · ${input.profileName}`.slice(0, 180);
  const report = {
    schema: 'vulnsight.connector-report/v1',
    taskName,
    target,
    scanPolicy: input.profileName || input.capability.name,
    startedAt,
    finishedAt,
    duration: formatDuration(startedAt, finishedAt),
    hostCount: countHosts(input.findings, target),
    severity,
    totalFindings: input.findings.length,
    connector: {
      slug: input.connector.slug,
      name: input.connector.name,
      version: input.connector.version,
      image: input.connector.image,
      capability: input.capability.name,
      jobId,
    },
    inputs: input.inputs,
    findings: input.findings,
  };
  const safeJobId = jobId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'job';
  return {
    fileName: `${input.connector.slug}-scan-${safeJobId}.json`,
    buffer: Buffer.from(JSON.stringify(report, null, 2), 'utf8'),
    severity,
    totalFindings: input.findings.length,
  };
}
