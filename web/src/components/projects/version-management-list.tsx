import { Check, Download, FileText, Pencil, Tag, Tags, Trash2 } from 'lucide-react';
import { PIPELINE_STAGE_LABELS, SEVERITY_META } from '../../lib/projects';
import type {
  ArtifactFileDto,
  ProjectDetailDto,
  ProductVersionDto,
  ScanRecordDto,
  VersionSummaryDto,
  VersionSummaryReportDto,
} from '../../lib/types';
import { cn, formatNumber } from '../../lib/utils';
import { Button } from '../ui/button';
import { Card } from '../ui/card';

interface Props {
  detail: ProjectDetailDto;
  busy: boolean;
  onSelect: (id: string) => void;
  onEdit: (version: ProductVersionDto) => void;
  onDelete: (version: ProductVersionDto) => void;
  onOpen: (versionId: string, file: ArtifactFileDto) => void;
  onDownload: (versionId: string, file: ArtifactFileDto) => void;
}

const columns = [
  '版本号',
  '流程状态',
  '扫描日期',
  '扫描结果',
  '漏扫报告',
  '补丁下载链接',
  '复扫时间',
  '复扫结果',
  '复扫报告',
];

const widths = ['11%', '10%', '8%', '14%', '13%', '14%', '10%', '10%', '10%'];

function calendarDate(value?: string) {
  // Keep the calendar day written in the report, regardless of the viewer's timezone.
  const match = value?.trim().match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})(?:日|T|\s|$)/);
  if (!match) return '';
  const date = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) ? date : '';
}

function shanghaiDate(value?: string) {
  if (!value) return '';
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(time));
}

function reportDate(report: VersionSummaryReportDto) {
  return report.scan?.scanDate
    || calendarDate(report.scan?.startedAt)
    || calendarDate(report.scan?.finishedAt)
    || shanghaiDate(report.file.updatedAt);
}

function phaseFromName(name: string): VersionSummaryReportDto['phase'] {
  if (/恢复重装后复扫|二次复扫|second/i.test(name)) return 'second';
  if (/首次复扫|first/i.test(name)) return 'first';
  if (/初扫|baseline/i.test(name)) return 'baseline';
  return 'other';
}

function fallbackSummary(detail: ProjectDetailDto, version: ProductVersionDto): VersionSummaryDto {
  const selected = detail.selectedVersionId === version.id;
  return {
    versionId: version.id,
    pipelineStage: selected && detail.patchWorkflow ? detail.patchWorkflow.stage : version.pipelineStage,
    workflowMessage: selected ? detail.patchWorkflow?.message : undefined,
    reports: (selected ? detail.artifacts.reports : []).map(file => ({
      file,
      phase: phaseFromName(file.name),
      scan: detail.scans.find(scan => scan.fileName === file.name),
    })),
    patches: selected ? detail.artifacts.patches : [],
  };
}

function phaseLabel(phase: VersionSummaryReportDto['phase']) {
  if (phase === 'first') return '首次复扫';
  if (phase === 'second') return '恢复重装后复扫';
  if (phase === 'baseline') return '初扫';
  return '复扫';
}

function phaseRank(phase: VersionSummaryReportDto['phase']) {
  if (phase === 'first') return 0;
  if (phase === 'second') return 1;
  return 2;
}

function pickReports(reports: VersionSummaryReportDto[]) {
  const sorted = [...reports].sort((a, b) =>
    reportDate(a).localeCompare(reportDate(b)) || a.file.name.localeCompare(b.file.name));
  const baseline = sorted.filter(report => report.phase === 'baseline').at(-1);
  const initial = baseline ?? sorted[0];
  const rescans = sorted
    .filter(report => report !== initial)
    .sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase)
      || reportDate(a).localeCompare(reportDate(b))
      || a.file.name.localeCompare(b.file.name));
  return { initial, rescans };
}

function SeverityResult({ scan }: { scan?: ScanRecordDto }) {
  if (!scan) return <span className="text-muted-foreground">—</span>;
  const total = scan.totalFindings;
  const counts = SEVERITY_META.map(meta => ({ ...meta, count: scan.severity[meta.key] ?? 0 }));
  return (
    <div className="space-y-1">
      <span className="block text-xs tabular-nums text-muted-foreground">共 {formatNumber(total)} 项</span>
      <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs tabular-nums">
        {counts.some(item => item.count > 0)
          ? counts.filter(item => item.count > 0).map(item => (
            <span key={item.key} className={item.className}>{item.label} {item.count}</span>
          ))
          : <span className="text-emerald-600 dark:text-emerald-400">无风险</span>}
      </div>
    </div>
  );
}

function ReportLink({ report, onOpen, onDownload }: {
  report: VersionSummaryReportDto;
  onOpen: () => void;
  onDownload: () => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <button type="button" className="flex min-w-0 items-center gap-1.5 text-left text-primary hover:underline"
        title={report.file.name} onClick={onOpen}>
        <FileText className="size-4 shrink-0" />
        <span className="truncate">{report.file.name}</span>
      </button>
      <Button variant="ghost" size="iconSm" aria-label={`下载 ${report.file.name}`} title="下载" onClick={onDownload}>
        <Download className="size-3.5" />
      </Button>
    </div>
  );
}

export function VersionManagementList({ detail, busy, onSelect, onEdit, onDelete, onOpen, onDownload }: Props) {
  const summaries = new Map((detail.versionSummaries ?? []).map(item => [item.versionId, item]));
  const totalReports = (detail.versionSummaries ?? []).reduce((sum, item) => sum + item.reports.length, 0);
  const totalPatches = (detail.versionSummaries ?? []).reduce((sum, item) => sum + item.patches.length, 0);

  return (
    <Card className="@container min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 @2xl:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Tag className="size-[17px] text-primary" aria-hidden />版本管理
          </h2>
          <span className="text-xs text-muted-foreground">
            共 {formatNumber(detail.productVersions.length)} 个版本
            {detail.versionSummaries && ` · ${totalReports} 份报告 · ${totalPatches} 个补丁`}
          </span>
        </div>
      </div>

      {!detail.productVersions.length ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 border-t border-border px-4 py-10 text-center">
          <Tags className="size-6 text-muted-foreground/70" aria-hidden />
          <p className="text-sm font-medium">暂无产品版本</p>
          <p className="text-xs text-muted-foreground">点击上方「新建版本」，按版本管理扫描记录和交付产物。</p>
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-border">
          <table aria-label="版本管理列表" className="w-full min-w-[1180px] table-fixed border-collapse text-left">
            <thead className="bg-muted/70 text-xs text-muted-foreground">
              <tr>
                {columns.map((label, index) => (
                  <th key={label} scope="col" className="px-3 py-2.5 font-medium" style={{ width: widths[index] }}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {detail.productVersions.map((version) => {
                const selected = version.id === detail.selectedVersionId;
                const summary = summaries.get(version.id) ?? fallbackSummary(detail, version);
                const { initial, rescans } = pickReports(summary.reports);
                const stage = summary.pipelineStage ?? version.pipelineStage;
                const openReport = (report: VersionSummaryReportDto) => onOpen(version.id, report.file);
                const downloadReport = (report: VersionSummaryReportDto) => onDownload(version.id, report.file);
                return (
                  <tr key={version.id} aria-current={selected || undefined}
                    className={cn('border-t border-border align-top', selected && 'bg-primary/5')}>
                    <td className="px-3 py-3 align-top">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onSelect(version.id)}
                            title={selected ? `当前版本 ${version.number}` : `切换至版本 ${version.number}`}
                            className={cn(
                              'text-left font-medium underline-offset-4 transition-colors enabled:hover:text-primary enabled:hover:underline disabled:opacity-60',
                              selected && 'text-primary',
                            )}
                          >
                            {version.number}
                          </button>
                          {selected && (
                            <span className="inline-flex items-center gap-0.5 text-xs text-primary">
                              <Check className="size-3" />当前版本
                            </span>
                          )}
                        </div>
                        {version.description && (
                          <p className="line-clamp-2 text-xs text-muted-foreground" title={version.description}>
                            {version.description}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-0.5">
                          <Button size="iconSm" variant="ghost" disabled={busy} onClick={() => onEdit(version)}
                            aria-label={`编辑版本 ${version.number}`} title="编辑版本">
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button size="iconSm" variant="ghost" disabled={busy} aria-label={`删除版本 ${version.number}`}
                            title="删除空版本" onClick={() => onDelete(version)} className="hover:text-destructive">
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-3 align-top">
                      <div className="space-y-1">
                        <span className="inline-block rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                          {PIPELINE_STAGE_LABELS[stage]}
                        </span>
                        {summary.workflowMessage && (
                          <p className="text-xs text-muted-foreground">{summary.workflowMessage}</p>
                        )}
                      </div>
                    </td>

                    <td className="px-3 py-3 align-top text-[13px] tabular-nums">
                      {initial ? reportDate(initial) || '—' : '—'}
                    </td>

                    <td className="px-3 py-3 align-top">
                      <SeverityResult scan={initial?.scan} />
                    </td>

                    <td className="px-3 py-3 align-top text-[13px]">
                      {initial ? <ReportLink report={initial} onOpen={() => openReport(initial)}
                        onDownload={() => downloadReport(initial)} /> : '—'}
                    </td>

                    <td className="px-3 py-3 align-top text-[13px]">
                      {summary.patches.length ? (
                        <div className="space-y-1">
                          {summary.patches.map(patch => (
                            <button key={patch.name} type="button"
                              className="flex min-w-0 items-center gap-1.5 text-left text-primary hover:underline"
                              title={`下载 ${patch.name}`} onClick={() => onDownload(version.id, patch)}>
                              <Download className="size-3.5 shrink-0" />
                              <span className="truncate">{patch.name}</span>
                            </button>
                          ))}
                        </div>
                      ) : '—'}
                    </td>

                    <td className="px-3 py-3 align-top text-[13px] tabular-nums">
                      {rescans.length ? (
                        <div className="space-y-2">
                          {rescans.map(report => (
                            <div key={report.file.name}>
                              <span className="block text-[11px] text-muted-foreground">{phaseLabel(report.phase)}</span>
                              <span>{reportDate(report) || '—'}</span>
                            </div>
                          ))}
                        </div>
                      ) : '—'}
                    </td>

                    <td className="px-3 py-3 align-top">
                      {rescans.length ? (
                        <div className="space-y-2">
                          {rescans.map(report => (
                            <div key={report.file.name}>
                              <span className="mb-0.5 block text-[11px] text-muted-foreground">{phaseLabel(report.phase)}</span>
                              <SeverityResult scan={report.scan} />
                            </div>
                          ))}
                        </div>
                      ) : '—'}
                    </td>

                    <td className="px-3 py-3 align-top text-[13px]">
                      {rescans.length ? (
                        <div className="space-y-2">
                          {rescans.map(report => (
                            <div key={report.file.name}>
                              <span className="mb-0.5 block text-[11px] text-muted-foreground">{phaseLabel(report.phase)}</span>
                              <ReportLink report={report} onOpen={() => openReport(report)}
                                onDownload={() => downloadReport(report)} />
                            </div>
                          ))}
                        </div>
                      ) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
