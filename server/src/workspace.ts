import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import type { Store } from './db.js';
import type { ArtifactFileDto, ProjectRow, ScanRecordDto, ScanRecordRow, SeverityCounts } from './types.js';

export type ArtifactKind = 'report' | 'patch';

const SCAN_EXTENSIONS = new Set(['.html', '.htm', '.pdf', '.md', '.markdown', '.csv', '.json', '.xml']);
const MAX_ARTIFACT_BYTES = 20 * 1024 * 1024;

export class WorkspaceError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

export function sanitizeFileName(raw: string): string {
  const base = basename(String(raw ?? '').replaceAll('\\', '/'));
  const cleaned = base
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 160);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new WorkspaceError('文件名无效');
  }
  return cleaned;
}

export function projectWorkspaceDir(root: string, projectId: string): string {
  return join(resolve(root), sanitizeFileName(projectId));
}

function versionDir(root: string, projectId: string, versionId: string): string {
  const projectDir = projectWorkspaceDir(root, projectId);
  // Existing files keep their original paths. New directories use immutable IDs, never version numbers.
  return versionId === projectId ? projectDir : join(projectDir, 'versions', sanitizeFileName(versionId));
}

export function kindDir(root: string, projectId: string, kind: ArtifactKind, versionId = projectId): string {
  const dir = join(versionDir(root, projectId, versionId), kind === 'report' ? 'reports' : 'patches');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function ensureProjectWorkspace(root: string, projectId: string, versionId = projectId): string {
  kindDir(root, projectId, 'report', versionId);
  kindDir(root, projectId, 'patch', versionId);
  return versionDir(root, projectId, versionId);
}

function formatOf(fileName: string): string {
  const ext = extname(fileName).toLowerCase();
  if (ext === '.htm' || ext === '.html') return 'html';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.json') return 'json';
  if (ext === '.csv') return 'csv';
  if (ext === '.xml') return 'xml';
  return ext.replace('.', '') || 'file';
}

export function isScanReportFile(fileName: string): boolean {
  return SCAN_EXTENSIONS.has(extname(fileName).toLowerCase());
}

export function listArtifacts(root: string, projectId: string, versionId = projectId): { reports: ArtifactFileDto[]; patches: ArtifactFileDto[] } {
  const collect = (kind: ArtifactKind): ArtifactFileDto[] => {
    const dir = join(versionDir(root, projectId, versionId), kind === 'report' ? 'reports' : 'patches');
    if (!existsSync(dir)) return [];
    const entries = readdirSync(dir, { withFileTypes: true });
    const files: ArtifactFileDto[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      try {
        const stat = statSync(join(dir, entry.name));
        files.push({
          name: entry.name,
          versionId,
          kind,
          size: stat.size,
          updatedAt: stat.mtime.toISOString(),
        });
      } catch {
        // ignore vanished files
      }
    }
    return files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
  };
  return { reports: collect('report'), patches: collect('patch') };
}

export function artifactPath(root: string, projectId: string, kind: ArtifactKind, fileName: string, versionId = projectId): string {
  const safe = sanitizeFileName(fileName);
  return join(kindDir(root, projectId, kind, versionId), safe);
}

export function saveArtifact(
  root: string,
  projectId: string,
  kind: ArtifactKind,
  fileName: string,
  data: Buffer,
  versionId = projectId,
): ArtifactFileDto {
  if (data.length > MAX_ARTIFACT_BYTES) {
    throw new WorkspaceError('文件大小超出限制（最大 20MB）', 413);
  }
  const safe = sanitizeFileName(fileName);
  const target = artifactPath(root, projectId, kind, safe, versionId);
  writeFileSync(target, data);
  const stat = statSync(target);
  return { name: safe, kind, versionId, size: stat.size, updatedAt: stat.mtime.toISOString() };
}

export function deleteArtifact(root: string, projectId: string, kind: ArtifactKind, fileName: string, versionId = projectId): boolean {
  const target = artifactPath(root, projectId, kind, fileName, versionId);
  if (!existsSync(target)) return false;
  unlinkSync(target);
  return true;
}

export function deleteWorkspace(root: string, projectId: string): void {
  rmSync(projectWorkspaceDir(root, projectId), { recursive: true, force: true });
}

// ---- report parsing ----

export interface ParsedScanReport {
  format: string;
  severity: SeverityCounts;
  taskName: string;
  target: string;
  scanPolicy: string;
  startedAt: string;
  finishedAt: string;
  duration: string;
  hostCount: number;
}

function emptySeverity(): SeverityCounts {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
}

type SeverityKey = keyof SeverityCounts;

const SEVERITY_ALIASES: Record<string, SeverityKey> = {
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
  提示: 'info',
  信息级: 'info',
};

function severityFromToken(token: string): SeverityKey | null {
  const normalized = token.trim().toLowerCase().replace(/^["'\s]+|["'\s]+$/g, '');
  if (/^[0-4]$/.test(normalized)) {
    return (['info', 'low', 'medium', 'high', 'critical'] as SeverityKey[])[Number(normalized)] ?? null;
  }
  return SEVERITY_ALIASES[normalized] ?? null;
}

function stripTags(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function matchField(text: string, labels: string[]): string {
  for (const label of labels) {
    const regex = new RegExp(`${label}\\s*[:：]\\s*([^\\n|,;]+)`, 'i');
    const match = regex.exec(text);
    if (match?.[1]) return match[1].trim().slice(0, 200);
  }
  return '';
}

function countSeverityTokens(text: string): SeverityCounts {
  const counts = emptySeverity();
  // Look at each line's first severity-like token to avoid double counting in prose.
  for (const line of text.split(/\r?\n/)) {
    const cells = line.includes('|') ? line.split('|').map((cell) => cell.trim()) : null;
    if (cells) {
      const severityCell = cells.find((cell) => severityFromToken(cell) !== null);
      if (!severityCell) continue;
      const key = severityFromToken(severityCell)!;
      const numericCell = cells.find((cell) => /^\d+$/.test(cell));
      counts[key] += numericCell ? Number(numericCell) : 1;
      continue;
    }
    const tokens = line.match(/严重|致命|高危|中危|低危|信息级|信息|提示|critical|high|medium|moderate|low|informational|info/gi);
    if (!tokens || tokens.length === 0) continue;
    const key = severityFromToken(tokens[0]!);
    if (key) counts[key] += 1;
  }
  return counts;
}

function parseJsonReport(text: string, fileName: string): ParsedScanReport {
  const result: ParsedScanReport = {
    format: 'json',
    severity: emptySeverity(),
    taskName: basename(fileName, extname(fileName)),
    target: '',
    scanPolicy: '',
    startedAt: '',
    finishedAt: '',
    duration: '',
    hostCount: 0,
  };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return parseTextReport(text, fileName, 'json');
  }
  const root = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const pick = (...keys: string[]): unknown => {
    for (const key of keys) {
      const value = root[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number') return String(value);
    }
    return undefined;
  };
  result.taskName = String(pick('taskName', 'task_name', 'task', 'name', 'title') ?? result.taskName).slice(0, 200);
  const target = pick('target', 'targets', 'host', 'hosts', 'url', 'scope');
  result.target = Array.isArray(target) ? target.join(', ').slice(0, 200) : String(target ?? '').slice(0, 200);
  result.scanPolicy = String(pick('scanPolicy', 'scan_policy', 'policy', 'profile') ?? '').slice(0, 200);
  result.startedAt = String(pick('startedAt', 'startTime', 'start_time', 'started_at', 'started') ?? '').slice(0, 64);
  result.finishedAt = String(pick('finishedAt', 'endTime', 'end_time', 'finished_at', 'finished') ?? '').slice(0, 64);
  result.duration = String(pick('duration', 'elapsed') ?? '').slice(0, 64);
  const hosts = pick('hostCount', 'host_count', 'hosts');
  if (typeof hosts === 'number') result.hostCount = hosts;
  else if (Array.isArray(hosts)) result.hostCount = hosts.length;

  const listKeys = ['vulnerabilities', 'findings', 'issues', 'results', 'items', 'vulns'];
  let list: unknown[] | null = null;
  for (const key of listKeys) {
    if (Array.isArray(root[key])) {
      list = root[key] as unknown[];
      break;
    }
  }
  if (list) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const raw = rec.severity ?? rec.level ?? rec.risk ?? rec.risk_level;
      const key = typeof raw === 'number' ? severityFromToken(String(raw)) : severityFromToken(String(raw ?? ''));
      if (key) result.severity[key] += 1;
    }
  }
  // summary object like {"critical": 1, "high": 2, ...}
  const summary = (root.severity ?? root.severityCounts ?? root.summary ?? root.counts) as unknown;
  if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
    const rec = summary as Record<string, unknown>;
    for (const [key, value] of Object.entries(rec)) {
      const mapped = severityFromToken(key);
      const numeric = Number(value);
      if (mapped && Number.isFinite(numeric) && numeric > 0 && result.severity[mapped] === 0) {
        result.severity[mapped] = numeric;
      }
    }
  }
  return result;
}

function parseCsvReport(text: string, fileName: string): ParsedScanReport {
  const result: ParsedScanReport = {
    format: 'csv',
    severity: emptySeverity(),
    taskName: basename(fileName, extname(fileName)),
    target: '',
    scanPolicy: '',
    startedAt: '',
    finishedAt: '',
    duration: '',
    hostCount: 0,
  };
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return result;
  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (quoted) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            current += '"';
            i += 1;
          } else quoted = false;
        } else current += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') {
        cells.push(current.trim());
        current = '';
      } else current += ch;
    }
    cells.push(current.trim());
    return cells;
  };
  const header = parseLine(lines[0]!).map((cell) => cell.toLowerCase());
  const severityIndex = header.findIndex((cell) => /severity|level|risk|严重|等级|级别/.test(cell));
  const findIndex = (pattern: RegExp) => header.findIndex((cell) => pattern.test(cell));
  const taskIndex = findIndex(/task|任务|名称/);
  const targetIndex = findIndex(/target|host|目标/);
  const policyIndex = findIndex(/policy|策略/);
  const startIndex = findIndex(/start|开始/);
  const endIndex = findIndex(/end|finish|结束/);
  const durationIndex = findIndex(/duration|elapsed|耗时/);
  const hostIndex = findIndex(/host_count|主机/);
  if (severityIndex >= 0) {
    for (const line of lines.slice(1)) {
      const cells = parseLine(line);
      const key = severityFromToken(cells[severityIndex] ?? '');
      if (key) result.severity[key] += 1;
    }
  } else {
    result.severity = countSeverityTokens(lines.join('\n'));
  }
  for (const row of lines.slice(1).slice(0, 5)) {
    const cells = parseLine(row);
    if (!result.taskName && taskIndex >= 0) result.taskName = cells[taskIndex] ?? result.taskName;
    if (!result.target && targetIndex >= 0) result.target = cells[targetIndex] ?? '';
    if (!result.scanPolicy && policyIndex >= 0) result.scanPolicy = cells[policyIndex] ?? '';
    if (!result.startedAt && startIndex >= 0) result.startedAt = cells[startIndex] ?? '';
    if (!result.finishedAt && endIndex >= 0) result.finishedAt = cells[endIndex] ?? '';
    if (!result.duration && durationIndex >= 0) result.duration = cells[durationIndex] ?? '';
    if (!result.hostCount && hostIndex >= 0) {
      const parsed = Number(cells[hostIndex]);
      if (Number.isFinite(parsed)) result.hostCount = parsed;
    }
  }
  return result;
}

function parseXmlReport(text: string, fileName: string): ParsedScanReport {
  const result: ParsedScanReport = {
    format: 'xml',
    severity: emptySeverity(),
    taskName: basename(fileName, extname(fileName)),
    target: '',
    scanPolicy: '',
    startedAt: '',
    finishedAt: '',
    duration: '',
    hostCount: 0,
  };
  const items = text.match(/<ReportItem\b[^>]*\bseverity\s*=\s*["']([^"']+)["'][^>]*>/gi) ?? [];
  if (items.length > 0) {
    for (const item of items) {
      const match = /severity\s*=\s*["']([^"']+)["']/i.exec(item);
      const key = severityFromToken(match?.[1] ?? '');
      if (key) result.severity[key] += 1;
    }
  } else {
    const severityTags = text.match(/<severity\b[^>]*>([^<]+)<\/severity>/gi) ?? [];
    for (const tag of severityTags) {
      const match = />([^<]+)</.exec(tag);
      const key = severityFromToken(match?.[1] ?? '');
      if (key) result.severity[key] += 1;
    }
  }
  result.hostCount = (text.match(/<ReportHost\b/gi) ?? []).length;
  const tagValue = (patterns: RegExp[]): string => {
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (match?.[1]) return stripTags(match[1]).slice(0, 200);
    }
    return '';
  };
  result.taskName =
    tagValue([/<taskName[^>]*>([^<]+)<\/taskName>/i, /<name[^>]*>([^<]+)<\/name>/i]) || result.taskName;
  result.target = tagValue([/<target[^>]*>([^<]+)<\/target>/i, /<hostName[^>]*>([^<]+)<\/hostName>/i]);
  result.scanPolicy = tagValue([/<policyName[^>]*>([^<]+)<\/policyName>/i, /<policy[^>]*>([^<]+)<\/policy>/i]);
  result.startedAt = tagValue([/<startTime[^>]*>([^<]+)<\/startTime>/i, /<started_at[^>]*>([^<]+)<\/started_at>/i]);
  result.finishedAt = tagValue([/<endTime[^>]*>([^<]+)<\/endTime>/i, /<finished_at[^>]*>([^<]+)<\/finished_at>/i]);
  result.duration = tagValue([/<duration[^>]*>([^<]+)<\/duration>/i]);
  return result;
}

function parseTextReport(text: string, fileName: string, format: string): ParsedScanReport {
  const baseName = basename(fileName, extname(fileName));
  const result: ParsedScanReport = {
    format,
    severity: countSeverityTokens(text),
    taskName: matchField(text, ['任务名称', 'Task Name', 'Task', '任务']) || baseName,
    target: matchField(text, ['目标', 'Target', 'Targets', '范围']),
    scanPolicy: matchField(text, ['扫描策略', 'Policy', 'Scan Policy']),
    startedAt: matchField(text, ['开始时间', 'Start Time', 'Started']),
    finishedAt: matchField(text, ['结束时间', 'End Time', 'Finished']),
    duration: matchField(text, ['耗时', 'Duration', 'Elapsed']),
    hostCount: 0,
  };
  const hosts = matchField(text, ['主机数', 'Host Count', 'Hosts']);
  const parsedHosts = Number(hosts);
  if (Number.isFinite(parsedHosts)) result.hostCount = parsedHosts;
  return result;
}

function parseHtmlReport(text: string, fileName: string): ParsedScanReport {
  const format = 'html';
  // Table rows are the most reliable source for severity distribution.
  const rows = text.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  let severity: SeverityCounts | null = null;
  if (rows.length > 0) {
    const counts = emptySeverity();
    let found = 0;
    for (const row of rows) {
      const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((match) =>
        stripTags(match[1] ?? ''),
      );
      if (cells.length === 0) continue;
      const severityCell = cells.find((cell) => severityFromToken(cell) !== null);
      if (!severityCell) continue;
      const key = severityFromToken(severityCell)!;
      const numericCell = cells.find((cell) => /^\d+$/.test(cell));
      counts[key] += numericCell ? Number(numericCell) : 1;
      found += 1;
    }
    if (found > 0) severity = counts;
  }
  const plain = stripTags(text);
  const built = parseTextReport(plain, fileName, format);
  if (severity) built.severity = severity;
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
  if (titleMatch?.[1] && !built.taskName) built.taskName = stripTags(titleMatch[1]).slice(0, 200);
  return built;
}

function parsePdfReport(data: Buffer, fileName: string): ParsedScanReport {
  // Best-effort PDF parsing without external dependencies.
  const raw = data.toString('latin1');
  const textChunks = [...raw.matchAll(/\(([^)]{2,200})\)\s*Tj/g)].map((match) => match[1] ?? '');
  const text = textChunks.join('\n');
  const result = parseTextReport(text || raw.slice(0, 20_000), fileName, 'pdf');
  result.format = 'pdf';
  return result;
}

export function parseReportFile(fileName: string, data: Buffer): ParsedScanReport {
  const format = formatOf(fileName);
  if (format === 'json') return parseJsonReport(data.toString('utf8'), fileName);
  if (format === 'csv') return parseCsvReport(data.toString('utf8'), fileName);
  if (format === 'xml') return parseXmlReport(data.toString('utf8'), fileName);
  if (format === 'html') return parseHtmlReport(data.toString('utf8'), fileName);
  if (format === 'pdf') return parsePdfReport(data, fileName);
  return parseTextReport(data.toString('utf8'), fileName, format);
}

export function scanRowToDto(row: ScanRecordRow): ScanRecordDto {
  const severity: SeverityCounts = {
    critical: Number(row.severity_critical) || 0,
    high: Number(row.severity_high) || 0,
    medium: Number(row.severity_medium) || 0,
    low: Number(row.severity_low) || 0,
    info: Number(row.severity_info) || 0,
  };
  return {
    id: row.id,
    projectId: row.project_id,
    fileName: row.file_name,
    versionId: row.version_id,
    scanDate: row.scan_date || undefined,
    scanTool: row.scan_tool || undefined,
    format: row.format,
    fileSize: Number(row.file_size) || 0,
    severity,
    totalFindings: severity.critical + severity.high + severity.medium + severity.low + severity.info,
    taskName: row.task_name,
    target: row.target,
    scanPolicy: row.scan_policy,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    duration: row.duration,
    hostCount: Number(row.host_count) || 0,
    parsedAt: row.parsed_at,
    createdAt: row.created_at,
  };
}

/** Discover report files in the project workspace and keep scan_records in sync. */
export function syncScanRecords(
  store: Store,
  root: string,
  project: ProjectRow,
  now: Date = new Date(),
  versionId = project.id,
): ScanRecordDto[] {
  const dir = join(ensureProjectWorkspace(root, project.id, versionId), 'reports');
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => isScanReportFile(name));

  const existing = store.listScans(project.id, versionId);
  const fileSet = new Set(files);
  for (const row of existing) {
    if (!fileSet.has(row.file_name)) {
      store.deleteScan(row.id, project.id);
    }
  }
  for (const fileName of files) {
    try {
      const filePath = join(dir, fileName);
      const data = readFileSync(filePath);
      const parsed = parseReportFile(fileName, data);
      const stat = statSync(filePath);
      const current = existing.find((row) => row.file_name === fileName);
      const nowIso = now.toISOString();
      store.upsertScan({
        versionId,
        id: current?.id ?? `scan-${randomUUID()}`,
        projectId: project.id,
        userId: project.user_id,
        fileName,
        format: parsed.format,
        fileSize: stat.size,
        severityCritical: parsed.severity.critical,
        severityHigh: parsed.severity.high,
        severityMedium: parsed.severity.medium,
        severityLow: parsed.severity.low,
        severityInfo: parsed.severity.info,
        taskName: parsed.taskName,
        target: parsed.target,
        scanPolicy: parsed.scanPolicy,
        startedAt: parsed.startedAt,
        finishedAt: parsed.finishedAt,
        duration: parsed.duration,
        hostCount: parsed.hostCount,
        parsedAt: nowIso,
        createdAt: current?.created_at ?? stat.birthtime.toISOString(),
      });
    } catch (error) {
      console.warn(`[workspace] failed to parse report ${fileName}:`, error);
    }
  }
  return store.listScans(project.id, versionId).map(scanRowToDto);
}

export interface DemoArtifactResult {
  reportName: string;
  patchName: string;
}

/** Create sample report/patch files so seeded demo projects have workspace content. */
export function createDemoArtifacts(
  root: string,
  project: ProjectRow,
  index: number,
): DemoArtifactResult {
  ensureProjectWorkspace(root, project.id);
  const reportName = `scan-report-${String(index + 1).padStart(2, '0')}.html`;
  const patchName = `patch-${String(index + 1).padStart(2, '0')}.diff`;
  const reportPath = artifactPath(root, project.id, 'report', reportName);
  if (existsSync(reportPath)) return { reportName, patchName };
  const critical = index % 4 === 0 ? 2 : 0;
  const high = 4 + (index % 5);
  const medium = 7 + (index % 6);
  const low = 5 + (index % 4);
  const info = 3 + (index % 3);
  const total = critical + high + medium + low + info;
  const start = new Date(Date.now() - (index + 1) * 3_600_000);
  const end = new Date(start.getTime() + (12 + index) * 60_000);
  const html = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${project.name} 漏洞扫描报告</title></head>
<body>
  <h1>${project.name} · 漏洞扫描报告</h1>
  <p>任务名称: ${project.name} 全量扫描</p>
  <p>目标: https://${project.product ? project.product.replace(/\s+/g, '-').toLowerCase() : 'target'}.example.internal</p>
  <p>扫描策略: 深度基线扫描</p>
  <p>开始时间: ${start.toISOString()}</p>
  <p>结束时间: ${end.toISOString()}</p>
  <p>耗时: ${12 + index} 分钟</p>
  <p>主机数: ${1 + (index % 3)}</p>
  <table>
    <thead><tr><th>级别</th><th>数量</th></tr></thead>
    <tbody>
      <tr><td>严重</td><td>${critical}</td></tr>
      <tr><td>高危</td><td>${high}</td></tr>
      <tr><td>中危</td><td>${medium}</td></tr>
      <tr><td>低危</td><td>${low}</td></tr>
      <tr><td>信息</td><td>${info}</td></tr>
    </tbody>
  </table>
  <p>共发现 ${total} 项风险，请优先修复严重与高危问题。</p>
</body>
</html>`;
  writeFileSync(reportPath, html, 'utf8');
  const patchPath = artifactPath(root, project.id, 'patch', patchName);
  writeFileSync(
    patchPath,
    `--- a/security/policy.ts\n+++ b/security/policy.ts\n@@ -1,3 +1,4 @@\n+// ${project.name} 安全修复补丁\n export const strictMode = true;\n`,
    'utf8',
  );
  return { reportName, patchName };
}
