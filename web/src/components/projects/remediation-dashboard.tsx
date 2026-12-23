import { useState } from 'react';
import { PieChart, ShieldAlert } from 'lucide-react';
import type {
  ProductVersionDto,
  ProjectDetailDto,
  RemediationChartCategoryDto,
  RemediationCoverageDto,
  RemediationSeverityKey,
} from '../../lib/types';
import { formatNumber, formatPercent } from '../../lib/utils';
import { Card } from '../ui/card';

export const REMEDIATION_SEVERITY_ORDER: RemediationSeverityKey[] = ['critical', 'high', 'medium', 'low', 'info'];
export const REMEDIATION_SEVERITY_META: Record<
  RemediationSeverityKey,
  { label: string; color: string; rescanColor: string; badgeClass: string }
> = {
  critical: { label: '严重', color: '#dc2626', rescanColor: '#7f1d1d', badgeClass: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200' },
  high: { label: '高危', color: '#f97316', rescanColor: '#9a3412', badgeClass: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200' },
  medium: { label: '中危', color: '#eab308', rescanColor: '#854d0e', badgeClass: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-950 dark:text-yellow-200' },
  low: { label: '低危', color: '#2563eb', rescanColor: '#1e3a8a', badgeClass: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200' },
  info: { label: '信息泄露', color: '#7c3aed', rescanColor: '#4c1d95', badgeClass: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200' },
};

function tidyMax(value: number): number {
  if (value <= 1) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

function axisTicks(max: number): number[] {
  if (max <= 4) return Array.from({ length: max + 1 }, (_, index) => index);
  return [...new Set(Array.from({ length: 5 }, (_, index) => Math.round((max * index) / 4)))];
}

function cellTitle(...parts: Array<string | undefined | false>): string {
  return parts.filter(Boolean).join('；');
}

function GroupedBarChart({ categories }: { categories: RemediationChartCategoryDto[] }) {
  const [hovered, setHovered] = useState<RemediationChartCategoryDto | null>(null);
  const maxValue = tidyMax(Math.max(1, ...categories.flatMap(category => [category.initial, category.rescan])));
  const ticks = axisTicks(maxValue);
  const width = 640;
  const height = 286;
  const margin = { top: 24, right: 18, bottom: 58, left: 54 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const groupWidth = plotWidth / Math.max(categories.length, 1);
  const barWidth = 24;
  const barGap = 10;
  const baseY = margin.top + plotHeight;

  return (
    <div className="relative min-w-0 rounded-lg border border-border p-3" data-testid="remediation-bar-chart">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">严重等级分组柱状图</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">初次扫描与最近一次漏洞复扫按严重等级分组统计；悬停任意等级可查看详细统计</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-3 text-[11px] text-muted-foreground" aria-label="柱状图图例">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-slate-500" />浅色：初次扫描</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-slate-900 dark:bg-slate-200" />深色：漏洞复扫</span>
        </div>
      </div>
      <div className="min-w-0 overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="漏洞严重等级分组柱状图"
          className="h-auto w-full select-none"
          onMouseLeave={() => setHovered(null)}
        >
          <title>漏洞严重等级分组柱状图：横轴为严重等级，纵轴为漏洞数量；浅色柱为初次扫描，深色柱为漏洞复扫</title>
          {ticks.map(tick => {
            const y = margin.top + plotHeight - (plotHeight * tick) / maxValue;
            return (
              <g key={tick}>
                <line x1={margin.left} x2={width - margin.right} y1={y} y2={y} stroke="currentColor" strokeOpacity={tick === 0 ? 0.35 : 0.12} strokeDasharray={tick === 0 ? undefined : '4 4'} />
                <text x={margin.left - 10} y={y + 4} textAnchor="end" fontSize="11" fill="currentColor" className="fill-muted-foreground">{formatNumber(tick)}</text>
              </g>
            );
          })}
          <line x1={margin.left} x2={margin.left} y1={margin.top} y2={baseY} stroke="currentColor" strokeOpacity={0.35} />
          <line x1={margin.left} x2={width - margin.right} y1={baseY} y2={baseY} stroke="currentColor" strokeOpacity={0.35} />
          <text x={12} y={margin.top + plotHeight / 2} transform={`rotate(-90 12 ${margin.top + plotHeight / 2})`} textAnchor="middle" fontSize="11" fill="currentColor" className="fill-muted-foreground">漏洞数量</text>
          <text x={margin.left + plotWidth / 2} y={height - 10} textAnchor="middle" fontSize="11" fill="currentColor" className="fill-muted-foreground">严重等级（X 轴固定映射）</text>

          {categories.map((category, index) => {
            const meta = REMEDIATION_SEVERITY_META[category.key];
            const groupX = margin.left + index * groupWidth;
            const centerX = groupX + groupWidth / 2;
            const initialHeight = (category.initial / maxValue) * plotHeight;
            const rescanHeight = (category.rescan / maxValue) * plotHeight;
            const initialX = centerX - barGap / 2 - barWidth;
            const rescanX = centerX + barGap / 2;
            const initialY = baseY - initialHeight;
            const rescanY = baseY - rescanHeight;
            const delta = category.rescan - category.initial;
            const tooltip = cellTitle(
              `严重等级：${category.label}`,
              `初次扫描：${category.initial} 个实例`,
              `漏洞复扫：${category.rescan} 个实例`,
              `变化：${delta > 0 ? '+' : ''}${delta}`,
            );
            return (
              <g
                key={category.key}
                onMouseEnter={() => setHovered(category)}
              >
                <title>{tooltip}</title>
                <rect x={groupX} y={margin.top - 8} width={groupWidth} height={plotHeight + 36} fill="transparent" />
                <rect
                  data-testid={`bar-initial-${category.key}`}
                  x={initialX}
                  y={initialY}
                  width={barWidth}
                  height={initialHeight}
                  rx={3}
                  fill={meta.color}
                  fillOpacity={0.82}
                  stroke={meta.color}
                  strokeWidth={1}
                />
                <rect
                  data-testid={`bar-rescan-${category.key}`}
                  x={rescanX}
                  y={rescanY}
                  width={barWidth}
                  height={rescanHeight}
                  rx={3}
                  fill={meta.rescanColor}
                  fillOpacity={0.95}
                />
                <text x={initialX + barWidth / 2} y={Math.max(initialY - 5, margin.top + 10)} textAnchor="middle" fontSize="11" fill="currentColor" className="fill-muted-foreground">
                  {formatNumber(category.initial)}
                </text>
                <text x={rescanX + barWidth / 2} y={Math.max(rescanY - 5, margin.top + 10)} textAnchor="middle" fontSize="11" fill="currentColor" className="fill-muted-foreground">
                  {formatNumber(category.rescan)}
                </text>
                <text x={centerX} y={baseY + 21} textAnchor="middle" fontSize="12" fontWeight="600" fill={meta.color}>
                  {category.label}
                </text>
                <text x={centerX} y={baseY + 38} textAnchor="middle" fontSize="10" fill="currentColor" className="fill-muted-foreground">
                  初次 {formatNumber(category.initial)} / 复扫 {formatNumber(category.rescan)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {hovered && (
        <div
          role="tooltip"
          data-testid="bar-chart-tooltip"
          className="pointer-events-none absolute right-3 top-3 z-10 w-max max-w-[calc(100%-1.5rem)] rounded-lg border border-border bg-card px-3 py-2 text-xs text-card-foreground shadow-lg"
        >
          <p className="font-semibold">{hovered.label}</p>
          <p>初次扫描：{formatNumber(hovered.initial)} 个实例</p>
          <p>漏洞复扫：{formatNumber(hovered.rescan)} 个实例</p>
          <p className="text-muted-foreground">变化：{hovered.rescan - hovered.initial > 0 ? '+' : ''}{formatNumber(hovered.rescan - hovered.initial)}</p>
        </div>
      )}
    </div>
  );
}

function CoverageDonut({
  coverage,
  versionNumber,
}: {
  coverage: RemediationCoverageDto;
  versionNumber: string;
}) {
  const [hovered, setHovered] = useState(false);
  const hasCoverageData = coverage.total > 0;
  const ratio = Math.min(1, Math.max(0, Number.isFinite(coverage.ratio) ? coverage.ratio : 0));
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const dash = circumference * ratio;
  const tooltip = cellTitle(
    `补丁覆盖率：${formatPercent(coverage.ratio)}`,
    `已修复漏洞数量：${formatNumber(coverage.fixed)}`,
    `未修复漏洞数量：${formatNumber(coverage.unfixed)}`,
    `总漏洞数：${formatNumber(coverage.total)}`,
    coverage.patchName ? `补丁：${coverage.patchName}` : '',
  );
  return (
    <div className="relative min-w-0 rounded-lg border border-border p-3" data-testid="patch-coverage">
      <div className="mb-2">
        <h3 className="text-sm font-semibold">补丁覆盖比例</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">版本 {versionNumber}{coverage.patchName ? ` · 补丁 ${coverage.patchName}` : ''} 已覆盖修复漏洞占总待修复漏洞比例</p>
      </div>
      {hasCoverageData ? (
        <div className="flex flex-col items-center gap-4 @min-[420px]:flex-row @min-[420px]:items-center">
          <div
            className="relative mx-auto flex h-[168px] w-[168px] shrink-0 items-center justify-center"
          title={tooltip}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => setHovered(true)}
          onBlur={() => setHovered(false)}
          tabIndex={0}
          role="img"
          aria-label={`补丁覆盖比例环形图，已修复 ${coverage.fixed}，未修复 ${coverage.unfixed}，总漏洞 ${coverage.total}`}
        >
          <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
            <circle cx="60" cy="60" r={radius} fill="none" stroke="currentColor" strokeOpacity={0.12} strokeWidth="14" />
            <circle
              data-testid="coverage-ring"
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              stroke="#16a34a"
              strokeWidth="14"
              strokeLinecap="round"
              strokeDasharray={`${dash} ${circumference}`}
              strokeDashoffset="0"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-2xl font-semibold tabular-nums">{formatPercent(coverage.ratio)}</span>
            <span className="text-[11px] text-muted-foreground">补丁覆盖率</span>
          </div>
        </div>
          <div className="grid w-full min-w-0 grid-cols-3 gap-2" aria-label="补丁覆盖统计">
            <div
              className="min-w-0 rounded-lg bg-muted/40 px-2 py-2 text-center"
              title={`已修复漏洞数量：${formatNumber(coverage.fixed)}`}
            >
              <p className="text-[11px] leading-tight text-muted-foreground">已修复漏洞数量</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{formatNumber(coverage.fixed)}</p>
            </div>
            <div
              className="min-w-0 rounded-lg bg-muted/40 px-2 py-2 text-center"
              title={`未修复漏洞数量：${formatNumber(coverage.unfixed)}`}
            >
              <p className="text-[11px] leading-tight text-muted-foreground">未修复漏洞数量</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-orange-600 dark:text-orange-400">{formatNumber(coverage.unfixed)}</p>
            </div>
            <div
              className="min-w-0 rounded-lg bg-muted/40 px-2 py-2 text-center"
              title={`总漏洞数：${formatNumber(coverage.total)}`}
            >
              <p className="text-[11px] leading-tight text-muted-foreground">总漏洞数</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{formatNumber(coverage.total)}</p>
            </div>
          </div>
        </div>
      ) : (
        <div
          className="flex min-h-[200px] flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed border-border bg-muted/20 px-4 py-8 text-center"
          data-testid="patch-coverage-empty"
        >
          <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden>
            <PieChart className="size-5" />
          </span>
          <p className="text-sm font-medium">暂无补丁覆盖数据</p>
          <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
            当前版本暂无可统计的漏洞扫描数据，完成初次扫描或漏洞复扫后将自动展示补丁覆盖比例。
          </p>
        </div>
      )}
      {hasCoverageData && hovered && (
        <div role="tooltip" data-testid="coverage-tooltip" className="pointer-events-none absolute right-3 top-3 z-10 max-w-[calc(100%-1.5rem)] rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-lg">
          <p className="font-semibold">补丁覆盖率 {formatPercent(coverage.ratio)}</p>
          <p>已修复漏洞数量：{formatNumber(coverage.fixed)}</p>
          <p>未修复漏洞数量：{formatNumber(coverage.unfixed)}</p>
          <p>总漏洞数：{formatNumber(coverage.total)}</p>
          {coverage.patchName && <p className="text-muted-foreground">补丁：{coverage.patchName}</p>}
        </div>
      )}
    </div>
  );
}

export function RemediationDashboard({ version, detail }: { version: ProductVersionDto; detail: ProjectDetailDto }) {
  const snapshot = detail.remediation && detail.remediation.versionId === version.id ? detail.remediation : null;

  return (
    <Card className="@container min-w-0 overflow-hidden p-4 @2xl:px-5" aria-label="漏洞修复看板">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">漏洞修复看板</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">版本 {version.number} · 初次扫描与漏洞复扫统计对比</p>
        </div>
        {snapshot?.latestRescan && (
          <span className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">
            最近复扫：{snapshot.latestRescan.phaseLabel} · {snapshot.latestRescan.total > 0 ? `${formatNumber(snapshot.latestRescan.total)} 个实例` : '无漏洞实例'}
          </span>
        )}
      </div>

      {!snapshot || !snapshot.available ? (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-dashed border-border px-4 py-8 text-sm text-muted-foreground">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>{snapshot?.message ?? '当前版本暂无可用扫描数据，完成初次扫描并生成结果后可查看修复看板。'}</p>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid min-w-0 gap-4 @min-[880px]:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)]">
            <GroupedBarChart categories={snapshot.chart} />
            <CoverageDonut coverage={snapshot.coverage} versionNumber={version.number} />
          </div>
        </div>
      )}
    </Card>
  );
}
