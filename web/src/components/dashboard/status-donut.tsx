import { useState } from 'react';
import { PieChart } from 'lucide-react';
import { SectionCard } from '../ui/card';
import { LIFECYCLE_COLORS } from '../../lib/dashboard';
import type { LifecycleStatus, StatusDistributionItem } from '../../lib/types';
import { formatNumber, formatPercent } from '../../lib/utils';

interface StatusDonutProps {
  items: StatusDistributionItem[];
  total: number;
  activeStatus: LifecycleStatus | null;
  onStatusClick: (status: LifecycleStatus) => void;
}

const SIZE = 220;
const CENTER = SIZE / 2;
const RADIUS = 76;
const STROKE = 24;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function StatusDonut({ items, total, activeStatus, onStatusClick }: StatusDonutProps) {
  const [hovered, setHovered] = useState<LifecycleStatus | null>(null);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });

  let cursor = 0;
  const segments = items.map((item) => {
    const fraction = total > 0 ? item.count / total : 0;
    const segment = { ...item, fraction, offset: cursor };
    cursor += fraction;
    return segment;
  });

  const focusedItem = items.find((item) => item.status === (hovered ?? activeStatus)) ?? null;
  const highlighted = hovered ?? activeStatus;

  return (
    <SectionCard
      title="项目状态分布"
      description="按有效生命周期状态统计（点击扇区下钻）"
      action={
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <PieChart className="h-3.5 w-3.5" />
        </span>
      }
    >
      <div className="flex flex-col items-center gap-4">
        <div
          className="relative flex h-[220px] w-[220px] shrink-0 items-center justify-center"
          onMouseMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            setPointer({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
          }}
        >
          {focusedItem && total > 0 && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-[11px] text-popover-foreground shadow-md"
              style={{ left: pointer.x, top: Math.max(pointer.y - 8, 6) }}
            >
              <span className="font-medium">{focusedItem.label}</span>
              <span className="ml-1.5 font-mono tabular-nums">
                {formatNumber(focusedItem.count)}
              </span>
              <span className="ml-1 text-muted-foreground">
                {formatPercent(focusedItem.ratio)}
              </span>
            </div>
          )}

          <svg
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            className="h-full w-full"
            role="img"
            aria-label={`项目状态分布，共 ${total} 个项目`}
          >
            <circle
              cx={CENTER}
              cy={CENTER}
              r={RADIUS}
              fill="none"
              stroke="var(--muted)"
              strokeWidth={STROKE}
            />
            {total > 0 &&
              segments.map((segment) => {
                if (segment.count <= 0 || segment.fraction <= 0) return null;
                const dash =
                  segment.fraction >= 0.9999
                    ? CIRCUMFERENCE
                    : Math.max(0, segment.fraction * CIRCUMFERENCE - 2);
                const dim = highlighted !== null && highlighted !== segment.status;
                const isHovered = hovered === segment.status;
                const isActive = activeStatus === segment.status;
                return (
                  <circle
                    key={segment.status}
                    cx={CENTER}
                    cy={CENTER}
                    r={RADIUS}
                    fill="none"
                    stroke={LIFECYCLE_COLORS[segment.status]}
                    strokeWidth={isHovered || isActive ? STROKE + 6 : STROKE}
                    strokeDasharray={`${dash} ${CIRCUMFERENCE}`}
                    strokeDashoffset={-segment.offset * CIRCUMFERENCE}
                    transform={`rotate(-90 ${CENTER} ${CENTER})`}
                    opacity={dim ? 0.25 : 1}
                    tabIndex={0}
                    role="button"
                    aria-label={`${segment.label} ${segment.count} 个，占比 ${formatPercent(segment.ratio)}`}
                    className="cursor-pointer outline-none transition-[stroke-width,opacity] duration-200 focus-visible:stroke-ring"
                    onMouseEnter={() => setHovered(segment.status)}
                    onMouseLeave={() => setHovered(null)}
                    onFocus={() => setHovered(segment.status)}
                    onBlur={() => setHovered(null)}
                    onClick={() => onStatusClick(segment.status)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onStatusClick(segment.status);
                      }
                    }}
                  />
                );
              })}
            <text
              x={CENTER}
              y={CENTER - 4}
              textAnchor="middle"
              style={{ fill: 'var(--foreground)', fontSize: 28, fontWeight: 600 }}
            >
              {formatNumber(total)}
            </text>
            <text
              x={CENTER}
              y={CENTER + 18}
              textAnchor="middle"
              style={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
            >
              项目总数
            </text>
          </svg>
        </div>

        <ul className="w-full space-y-0.5" aria-label="状态图例">
          {items.map((item) => {
            const isActive = activeStatus === item.status;
            const isDim = activeStatus !== null && !isActive;
            return (
              <li key={item.status}>
                <button
                  type="button"
                  onMouseEnter={() => setHovered(item.status)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => onStatusClick(item.status)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 ${
                    isActive ? 'bg-accent ring-1 ring-inset ring-border' : ''
                  } ${isDim ? 'opacity-55' : ''}`}
                  aria-pressed={isActive}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: LIFECYCLE_COLORS[item.status] }}
                  />
                  <span className="flex-1 truncate font-medium text-foreground">{item.label}</span>
                  <span className="font-mono text-xs tabular-nums text-foreground">
                    {formatNumber(item.count)}
                  </span>
                  <span className="w-11 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                    {formatPercent(item.ratio)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </SectionCard>
  );
}
