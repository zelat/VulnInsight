import { Users } from 'lucide-react';
import { EmptyState, SectionCard } from '../ui/card';
import { SERIES_COLORS } from '../../lib/dashboard';
import type { TeamLoadItem } from '../../lib/types';
import { formatNumber } from '../../lib/utils';

interface TeamBarChartProps {
  teams: TeamLoadItem[];
  onSelectTeam: (team: string) => void;
}

const series = [
  { key: 'inProgress', label: '在管项目', color: SERIES_COLORS.teamInProgress },
  { key: 'pendingTasks', label: '待处理任务', color: SERIES_COLORS.teamPendingTasks },
] as const;

export function TeamBarChart({ teams, onSelectTeam }: TeamBarChartProps) {
  const max = teams.reduce((n, team) => Math.max(n, team.inProgress, team.pendingTasks), 1);
  return (
    <SectionCard
      title="产品负责人负载分布"
      className="@[710px]:col-span-2 @[1060px]:col-span-1"
      action={<span className="text-xs text-muted-foreground">{teams.length} 人</span>}
    >
      {teams.length === 0 ? (
        <EmptyState title="暂无产品负责人数据" icon={<Users className="size-5" />} />
      ) : (
        <>
          <div className="mb-2 flex gap-4 text-xs text-muted-foreground">
            {series.map(({ key, label, color }) => (
              <span key={key} className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
                {label}
              </span>
            ))}
          </div>
          <div className="grid max-h-[265px] gap-x-6 overflow-y-auto @[710px]:grid-cols-2 @[1060px]:grid-cols-1">
            {teams.map((team) => (
              <button
                key={team.team}
                type="button"
                title={`${team.team} · 累计 ${team.total} 个项目`}
                aria-label={`${team.team}：在管 ${team.inProgress} 个，待处理任务 ${team.pendingTasks} 项，累计 ${team.total} 个`}
                onClick={() => onSelectTeam(team.team)}
                className="grid min-w-0 grid-cols-[34%_1fr_auto] items-center gap-x-3 rounded-md px-1 py-2 text-left text-xs hover:bg-accent focus-visible:outline-offset-[-2px]"
              >
                <span className="row-span-2 truncate font-medium">{team.team}</span>
                {series.map(({ key, color }) => (
                  <span key={key} className="contents">
                    <span className="h-1.5 rounded-full bg-muted">
                      <span className="block h-full rounded-full" style={{ width: `${100 * team[key] / max}%`, backgroundColor: color }} />
                    </span>
                    <span className="text-right leading-[18px] tabular-nums">{formatNumber(team[key])}</span>
                  </span>
                ))}
              </button>
            ))}
          </div>
        </>
      )}
    </SectionCard>
  );
}
