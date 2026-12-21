import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { PIPELINE_STAGE_LABELS, SEVERITY_META } from '../../lib/projects';
import type { ProductVersionDto, ProjectDetailDto, ScanRecordDto } from '../../lib/types';
import { cn, formatDateTime, formatNumber } from '../../lib/utils';
import { Card } from '../ui/card';

function scanTime(scan: ScanRecordDto) {
  for (const date of [scan.finishedAt, scan.startedAt, scan.scanDate, scan.createdAt]) {
    if (date && Number.isFinite(Date.parse(date))) return Date.parse(date);
  }
  return 0;
}

function scanLabel(scan: ScanRecordDto) {
  const time = scanTime(scan);
  return time ? formatDateTime(new Date(time).toISOString()) : '时间未知';
}

function blocking(scan: ScanRecordDto) {
  const { critical, high, medium } = scan.severity;
  return critical + high + medium;
}

function risks(scan: ScanRecordDto) {
  return blocking(scan) + scan.severity.low;
}

function comparable(a: ScanRecordDto, b: ScanRecordDto) {
  return Boolean(a.target.trim() && a.scanPolicy.trim()) && a.target === b.target &&
    a.scanPolicy === b.scanPolicy && a.scanTool === b.scanTool && a.hostCount === b.hostCount;
}

export function RemediationDashboard({ version, detail }: {
  version: ProductVersionDto;
  detail: ProjectDetailDto;
}) {
  const [reportId, setReportId] = useState('');
  const scans = detail.scans
    .filter(scan => scan.versionId === version.id && scan.projectId === version.projectId)
    .sort((a, b) => scanTime(a) - scanTime(b) || Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const selected = scans.find(scan => scan.id === reportId) ?? scans.at(-1);
  const history = selected ? scans.filter(scan => scan === selected ||
    (scanTime(scan) > 0 && scanTime(scan) < scanTime(selected) && comparable(scan, selected))) : [];
  const baseline = history.length > 1 ? history[0] : undefined;
  const workflow = detail.selectedVersionId === version.id ? detail.patchWorkflow : undefined;
  const patches = detail.artifacts.patches.filter(file => file.versionId === version.id);

  return (
    <Card className="@container p-4 @2xl:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex min-w-0 items-center gap-2 text-[15px] font-semibold">
          <ShieldCheck className="size-[18px] shrink-0 text-primary" aria-hidden />
          漏洞修复看板
          <span className="rounded-md bg-primary/10 px-2 py-1 text-xs text-primary">{version.number}</span>
        </h2>
        {selected && (
          <select aria-label="查看扫描报告" value={selected.id} onChange={e => setReportId(e.target.value)}
            className="h-8 min-w-0 max-w-full truncate rounded-lg border border-input bg-card px-2 text-xs @sm:max-w-80">
            {scans.slice().reverse().map((scan, index) => (
              <option key={scan.id} value={scan.id}>
                {index === 0 ? '最新 · ' : ''}{scanLabel(scan)} · {scan.fileName}
              </option>
            ))}
          </select>
        )}
      </div>
      {selected ? (
        <div className="mt-4 grid gap-5 @min-[560px]:grid-cols-2 @min-[860px]:grid-cols-[0.8fr_1fr_1.2fr]">
          <Summary scan={selected} baseline={baseline} />
          <SeverityBars scan={selected} />
          <HistoryChart scans={history} />
        </div>
      ) : (
        <p className="my-4 rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
          当前版本暂无扫描报告，完成首次扫描后可查看风险分布。
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <span>版本阶段　<strong className="font-medium text-foreground">{PIPELINE_STAGE_LABELS[version.pipelineStage]}</strong></span>
        <span>扫描报告 {scans.length} 份</span>
        <span>补丁 {patches.length} 个</span>
        <span className={cn(workflow?.ready && 'text-emerald-600 dark:text-emerald-400')}>
          {workflow?.message || '暂无复扫验证结果'}
        </span>
      </div>
    </Card>
  );
}

function Summary({ scan, baseline }: { scan: ScanRecordDto; baseline?: ScanRecordDto }) {
  const delta = baseline ? blocking(scan) - blocking(baseline) : null;
  return (
    <div className="flex flex-col justify-center rounded-lg bg-muted/50 p-4 @min-[560px]:col-span-2 @min-[860px]:col-span-1">
      <div className="text-[13px] font-medium">中危及以上</div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
        <strong className="text-3xl">{formatNumber(blocking(scan))}</strong>
        {delta !== null && (
          <span className={cn('text-xs font-medium', delta > 0 ? 'text-rose-600 dark:text-rose-400'
            : delta < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground')}>
            较首次{delta === 0 ? '持平' : `${delta < 0 ? '减少' : '增加'} ${formatNumber(Math.abs(delta))} 项`}
          </span>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">漏洞共 {formatNumber(risks(scan))} 项 · 不含信息项</p>
      <p className="mt-3 text-xs text-muted-foreground">{scan.target || '未标明扫描目标'}</p>
    </div>
  );
}

function SeverityBars({ scan }: { scan: ScanRecordDto }) {
  const max = Math.max(1, ...Object.values(scan.severity));
  return (
    <div>
      <h3 className="mb-3 text-[13px] font-medium">风险等级分布</h3>
      <ul className="space-y-2 text-xs">
        {SEVERITY_META.map(({ key, label, barClassName }) => (
          <li key={key} className="grid grid-cols-[auto_1fr_3rem] items-center gap-3">
            <span>{label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-muted">
              <span className={cn('block h-full rounded-full', barClassName)}
                style={{ width: `${100 * scan.severity[key] / max}%` }} />
            </span>
            <span className="text-right tabular-nums">{formatNumber(scan.severity[key])}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HistoryChart({ scans }: { scans: ScanRecordDto[] }) {
  const recent = scans.slice(-6);
  const max = Math.max(1, ...recent.map(risks));
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-medium">漏洞数量变化</h3>
        <div className="flex gap-3 text-xs text-muted-foreground">
          <span><i className="mr-1 inline-block size-2 rounded-sm bg-orange-500" />中危及以上</span>
          <span><i className="mr-1 inline-block size-2 rounded-sm bg-blue-500" />低危</span>
        </div>
      </div>
      {scans.length < 2 ? (
        <p className="mt-3 flex min-h-28 items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-xs leading-5 text-muted-foreground">
          暂无可对比的历史报告。使用相同目标和策略复扫后，可查看数量变化。
        </p>
      ) : (
        <>
          <ol aria-label="历次扫描漏洞数量" className="mt-2 flex border-b border-border text-xs tabular-nums">
            {recent.map(scan => {
              const label = `${scanLabel(scan)} · 中危及以上 ${blocking(scan)} 项，低危 ${scan.severity.low} 项`;
              return (
                <li key={scan.id} title={label} aria-label={label}
                  className="relative flex h-24 min-w-0 flex-1 flex-col items-center justify-end">
                  <span>{formatNumber(risks(scan))}</span>
                  <span className="w-1/2 max-w-8 rounded-t-sm bg-blue-500" style={{ height: 74 * scan.severity.low / max }} />
                  <span className="w-1/2 max-w-8 bg-orange-500" style={{ height: 74 * blocking(scan) / max }} />
                  <span className="absolute top-full mt-1 text-[10px] text-muted-foreground">{scanLabel(scan).slice(5, 10)}</span>
                </li>
              );
            })}
          </ol>
          <p className="mt-6 text-[11px] text-muted-foreground">同目标、同策略最近 {recent.length} 次 · 数量变化不代表逐项修复</p>
        </>
      )}
    </div>
  );
}
