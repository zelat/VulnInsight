import { useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { EmptyState, SectionCard } from '../ui/card';
import { SERIES_COLORS } from '../../lib/dashboard';
import type { TeamLoadItem } from '../../lib/types';
import { formatNumber, truncateLabel } from '../../lib/utils';

interface TeamBarChartProps {
  teams: TeamLoadItem[];
  onSelectTeam: (team: string) => void;
}

const H = 280;
const PADDING = { top: 30, right: 14, bottom: 42, left: 40 };
const PLOT_H = H - PADDING.top - PADDING.bottom;
const TICKS = [0, 1, 2, 3, 4];

function niceMax(value: number): number {
  return Math.max(4, Math.ceil(value / 4) * 4);
}

function topRoundedBar(x: number, y: number, width: number, height: number): string {
  if (height <= 0) return '';
  const radius = Math.min(3, height, width / 2);
  return [
    `M${x},${y + height}`,
    `L${x},${y + radius}`,
    `Q${x},${y} ${x + radius},${y}`,
    `L${x + width - radius},${y}`,
    `Q${x + width},${y} ${x + width},${y + radius}`,
    `L${x + width},${y + height}`,
    'Z',
  ].join(' ');
}

export function TeamBarChart({ teams, onSelectTeam }: TeamBarChartProps) {
  const [hoveredTeam, setHoveredTeam] = useState<string | null>(null);

  const width = Math.max(680, teams.length * 104 + PADDING.left + PADDING.right);
  const plotW = width - PADDING.left - PADDING.right;

  const geometry = useMemo(() => {
    const maxValue = niceMax(
      teams.reduce((max, team) => Math.max(max, team.inProgress, team.pendingTasks), 0),
    );
    const groupWidth = teams.length > 0 ? plotW / teams.length : plotW;
    const barWidth = Math.min(16, Math.max(8, groupWidth * 0.26));
    const y = (value: number) =>
      PADDING.top + PLOT_H - (Math.min(Math.max(value, 0), maxValue) / maxValue) * PLOT_H;
    return { maxValue, groupWidth, barWidth, y };
  }, [teams, plotW]);

  const hovered = teams.find((team) => team.team === hoveredTeam);

  return (
    <SectionCard
      title="产品负责人负载分布"
      description="各产品负责人在管项目数与待处理任务量（点击查看该产品负责人项目）"
      action={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: SERIES_COLORS.teamInProgress }}
            />
            在管项目
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: SERIES_COLORS.teamPendingTasks }}
            />
            待处理任务
          </span>
        </div>
      }
    >
      <div className="mb-1 flex min-h-6 items-center text-xs text-muted-foreground" aria-live="polite">
        {hovered ? (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="font-medium text-foreground">{hovered.team}</span>
            <span>累计 {formatNumber(hovered.total)} 个</span>
            <span>
              在管{' '}
              <span className="font-mono font-medium" style={{ color: SERIES_COLORS.teamInProgress }}>
                {formatNumber(hovered.inProgress)}
              </span>
            </span>
            <span>
              待处理任务{' '}
              <span
                className="font-mono font-medium"
                style={{ color: SERIES_COLORS.teamPendingTasks }}
              >
                {formatNumber(hovered.pendingTasks)}
              </span>
            </span>
          </span>
        ) : (
          <span>悬停查看产品负责人负载，点击查看该产品负责人项目明细</span>
        )}
      </div>

      {teams.length === 0 ? (
        <EmptyState
          title="还没有可统计的产品负责人数据"
          description="当项目填写产品负责人或运维负责人后，这里会自动展示负载分布。"
          icon={<Users className="h-6 w-6" />}
          className="h-[220px]"
        />
      ) : (
        <div className="overflow-x-auto pb-1">
          <svg
            viewBox={`0 0 ${width} ${H}`}
            className="h-auto"
            style={{ width: '100%', minWidth: width }}
            role="img"
            aria-label="产品负责人负载分布柱状图"
          >
            {TICKS.map((tick) => {
              const y = PADDING.top + PLOT_H - (tick / 4) * PLOT_H;
              return (
                <g key={tick}>
                  <line
                    x1={PADDING.left}
                    x2={width - PADDING.right}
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
                    style={{ fill: 'var(--muted-foreground)', fontSize: 10 }}
                  >
                    {formatNumber(Math.round((geometry.maxValue * tick) / 4))}
                  </text>
                </g>
              );
            })}

            {teams.map((team, index) => {
              const groupX = PADDING.left + geometry.groupWidth * index;
              const centerX = groupX + geometry.groupWidth / 2;
              const inProgressTop = geometry.y(team.inProgress);
              const pendingTop = geometry.y(team.pendingTasks);
              const baseY = PADDING.top + PLOT_H;
              const inProgressHeight = baseY - inProgressTop;
              const pendingHeight = baseY - pendingTop;
              const gap = 4;
              const x1 = centerX - gap / 2 - geometry.barWidth;
              const x2 = centerX + gap / 2;
              const isHovered = hoveredTeam === team.team;
              const dimmed = hoveredTeam !== null && !isHovered;
              const label = truncateLabel(team.team, 6);
              return (
                <g
                  key={team.team}
                  role="button"
                  tabIndex={0}
                  aria-label={`${team.team}：在管 ${team.inProgress} 个，待处理任务 ${team.pendingTasks} 项，累计 ${team.total} 个`}
                  className="cursor-pointer outline-none"
                  onMouseEnter={() => setHoveredTeam(team.team)}
                  onMouseLeave={() => setHoveredTeam(null)}
                  onFocus={() => setHoveredTeam(team.team)}
                  onBlur={() => setHoveredTeam(null)}
                  onClick={() => onSelectTeam(team.team)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelectTeam(team.team);
                    }
                  }}
                >
                  <rect
                    x={groupX + 4}
                    y={PADDING.top - 8}
                    width={Math.max(0, geometry.groupWidth - 8)}
                    height={PLOT_H + 10}
                    rx={8}
                    fill="var(--accent)"
                    opacity={isHovered ? 0.9 : 0}
                    className="transition-opacity duration-150"
                  />
                  <g opacity={dimmed ? 0.45 : 1} className="transition-opacity duration-150">
                    {geometry.barWidth <= 0.5 ? null : (
                      <>
                        <path
                          d={topRoundedBar(x1, inProgressTop, geometry.barWidth, inProgressHeight)}
                          fill={SERIES_COLORS.teamInProgress}
                        />
                        <path
                          d={topRoundedBar(x2, pendingTop, geometry.barWidth, pendingHeight)}
                          fill={SERIES_COLORS.teamPendingTasks}
                        />
                      </>
                    )}
                    {isHovered && (
                      <>
                        <text
                          x={x1 + geometry.barWidth / 2}
                          y={inProgressTop - 6}
                          textAnchor="middle"
                          style={{ fill: 'var(--foreground)', fontSize: 10, fontWeight: 600 }}
                        >
                          {team.inProgress}
                        </text>
                        <text
                          x={x2 + geometry.barWidth / 2}
                          y={pendingTop - 6}
                          textAnchor="middle"
                          style={{ fill: 'var(--foreground)', fontSize: 10, fontWeight: 600 }}
                        >
                          {team.pendingTasks}
                        </text>
                      </>
                    )}
                  </g>
                  <text
                    x={centerX}
                    y={H - 14}
                    textAnchor="middle"
                    style={{
                      fill: isHovered ? 'var(--foreground)' : 'var(--muted-foreground)',
                      fontSize: 11,
                      fontWeight: isHovered ? 600 : 400,
                    }}
                  >
                    {label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </SectionCard>
  );
}
