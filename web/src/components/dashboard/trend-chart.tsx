import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { SectionCard } from '../ui/card';
import { SERIES_COLORS } from '../../lib/dashboard';
import type { TrendPoint } from '../../lib/types';
import { formatNumber, ymdToShort } from '../../lib/utils';

interface TrendChartProps {
  points: TrendPoint[];
  rangeDays: 30 | 90;
  onRangeChange: (range: 30 | 90) => void;
  onDrillDay: (date: string) => void;
}

const H = 236;
const PADDING = { top: 26, right: 44, bottom: 34, left: 40 };
const PLOT_H = H - PADDING.top - PADDING.bottom;
const TICKS = [0, 1, 2, 3, 4];

function niceMax(value: number): number {
  return Math.max(4, Math.ceil(value / 4) * 4);
}

export function TrendChart({ points, rangeDays, onRangeChange, onDrillDay }: TrendChartProps) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  useEffect(() => {
    if (!container.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const plotWidth = Math.max(width, 220) - PADDING.left - PADDING.right;

  const geometry = useMemo(() => {
    const maxLeft = niceMax(
      points.reduce((max, point) => Math.max(max, point.newProjects, point.delayed), 0),
    );
    const x = (index: number) =>
      points.length <= 1
        ? PADDING.left + plotWidth / 2
        : PADDING.left + (index / (points.length - 1)) * plotWidth;
    const yLeft = (value: number) =>
      PADDING.top + PLOT_H - (Math.min(Math.max(value, 0), maxLeft) / maxLeft) * PLOT_H;
    const yRight = (value: number) =>
      PADDING.top + PLOT_H - (Math.min(Math.max(value, 0), 100) / 100) * PLOT_H;

    const line = (accessor: (point: TrendPoint) => number, scale: (value: number) => number) =>
      points
        .map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${scale(accessor(point)).toFixed(1)}`)
        .join(' ');

    const newLine = line((point) => point.newProjects, yLeft);
    const delayedLine = line((point) => point.delayed, yLeft);
    const rateLine = line((point) => point.completionRate, yRight);

    const area =
      points.length > 0
        ? `${newLine} L${x(points.length - 1).toFixed(1)},${(PADDING.top + PLOT_H).toFixed(1)} L${x(0).toFixed(1)},${(PADDING.top + PLOT_H).toFixed(1)} Z`
        : '';

    const labelCount = Math.min(8, Math.floor(plotWidth / 56) + 1, points.length);
    const labelIndices = Array.from({ length: labelCount }, (_, step) =>
      labelCount <= 1 ? 0 : Math.round((step * (points.length - 1)) / (labelCount - 1)),
    );

    return { maxLeft, x, yLeft, yRight, newLine, delayedLine, rateLine, area, labelIndices };
  }, [points, plotWidth]);

  function pointIndex(event: MouseEvent<SVGRectElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / (bounds.width || 1)));
    return Math.round(ratio * (points.length - 1));
  }

  const hovered = hoverIndex !== null ? points[hoverIndex] : undefined;

  return (
    <SectionCard
      title="项目进度趋势"
      action={
        <div
          className="inline-flex rounded-lg border border-border bg-muted/50 p-0.5"
          role="group"
          aria-label="趋势时间范围"
        >
          {([30, 90] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={rangeDays === value}
              onClick={() => onRangeChange(value)}
              className={`h-7 rounded-md px-2.5 text-xs font-medium transition-colors ${
                rangeDays === value
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              近{value}天
            </button>
          ))}
        </div>
      }
    >
      <div ref={container} className="mb-2 flex min-h-9 flex-wrap content-start items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
        {points.length > 0 && (
          <>
            <span>{hovered ? ymdToShort(hovered.date) : '区间'}</span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2 rounded-full" style={{ backgroundColor: SERIES_COLORS.newProjects }} />
              新增 {formatNumber(hovered?.newProjects ?? points.reduce((n, p) => n + p.newProjects, 0))}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2 rounded-full" style={{ backgroundColor: SERIES_COLORS.delayed }} />
              {hovered ? '延期' : '延期峰值'} {formatNumber(hovered?.delayed ?? points.reduce((n, p) => Math.max(n, p.delayed), 0))}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 border-t-2 border-dashed" style={{ borderColor: SERIES_COLORS.completionRate }} />
              {hovered ? '完成率' : '期末完成率'} {(hovered ?? points[points.length - 1]).completionRate.toFixed(1)}%
            </span>
            {hovered && <span>完成 {formatNumber(hovered.completed)}</span>}
          </>
        )}
      </div>

      {points.length === 0 ? (
        <div className="flex h-[240px] items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
          暂无趋势数据
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${Math.max(width, 220)} ${H}`}
          className="h-auto w-full select-none"
          role="img"
          aria-label="项目进度趋势图"
        >
          <defs>
            <linearGradient id="trend-area-gradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={SERIES_COLORS.newProjects} stopOpacity="0.16" />
              <stop offset="100%" stopColor={SERIES_COLORS.newProjects} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {TICKS.map((tick) => {
            const y = PADDING.top + PLOT_H - (tick / 4) * PLOT_H;
            return (
              <g key={tick}>
                <line
                  x1={PADDING.left}
                  x2={PADDING.left + plotWidth}
                  y1={y}
                  y2={y}
                  stroke="var(--border)"
                  strokeWidth={1}
                  strokeOpacity={tick === 0 ? 1 : 0.75}
                />
                <text
                  x={PADDING.left - 8}
                  y={y + 3}
                  textAnchor="end"
                  style={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                >
                  {formatNumber(Math.round((geometry.maxLeft * tick) / 4))}
                </text>
                <text
                  x={PADDING.left + plotWidth + 8}
                  y={y + 3}
                  textAnchor="start"
                  style={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                >
                  {tick * 25}%
                </text>
              </g>
            );
          })}

          {geometry.labelIndices.map((index) => (
            <text
              key={index}
              x={geometry.x(index)}
              y={H - 10}
              textAnchor="middle"
              style={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
            >
              {ymdToShort(points[index]!.date)}
            </text>
          ))}

          {geometry.area && <path d={geometry.area} fill="url(#trend-area-gradient)" />}

          <path
            d={geometry.rateLine}
            fill="none"
            stroke={SERIES_COLORS.completionRate}
            strokeWidth={2}
            strokeDasharray="4 4"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={geometry.delayedLine}
            fill="none"
            stroke={SERIES_COLORS.delayed}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={geometry.newLine}
            fill="none"
            stroke={SERIES_COLORS.newProjects}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />

          {hoverIndex !== null && points[hoverIndex] && (
            <g pointerEvents="none">
              <line
                x1={geometry.x(hoverIndex)}
                x2={geometry.x(hoverIndex)}
                y1={PADDING.top}
                y2={PADDING.top + PLOT_H}
                stroke="var(--muted-foreground)"
                strokeWidth={1}
                strokeDasharray="3 3"
                opacity={0.6}
              />
              <circle
                cx={geometry.x(hoverIndex)}
                cy={geometry.yLeft(points[hoverIndex]!.newProjects)}
                r={3.5}
                fill={SERIES_COLORS.newProjects}
                stroke="var(--card)"
                strokeWidth={1.5}
              />
              <circle
                cx={geometry.x(hoverIndex)}
                cy={geometry.yLeft(points[hoverIndex]!.delayed)}
                r={3.5}
                fill={SERIES_COLORS.delayed}
                stroke="var(--card)"
                strokeWidth={1.5}
              />
              <circle
                cx={geometry.x(hoverIndex)}
                cy={geometry.yRight(points[hoverIndex]!.completionRate)}
                r={3.5}
                fill={SERIES_COLORS.completionRate}
                stroke="var(--card)"
                strokeWidth={1.5}
              />
            </g>
          )}

          <rect
            x={PADDING.left}
            y={PADDING.top}
            width={plotWidth}
            height={PLOT_H}
            fill="transparent"
            style={{ cursor: 'crosshair' }}
            onMouseMove={(event) => setHoverIndex(pointIndex(event))}
            onMouseLeave={() => setHoverIndex(null)}
            onClick={(event) => onDrillDay(points[pointIndex(event)].date)}
          />
        </svg>
      )}
    </SectionCard>
  );
}
