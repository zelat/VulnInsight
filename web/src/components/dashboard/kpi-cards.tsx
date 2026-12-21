import {
  Activity,
  ArrowUpRight,
  CalendarClock,
  Clock3,
  FolderKanban,
  type LucideIcon,
} from 'lucide-react';
import type { Overview } from '../../lib/types';
import { formatNumber } from '../../lib/utils';

export type KpiKey = 'total' | 'inProgress' | 'todayPending' | 'dueSoon';

interface KpiCardsProps {
  overview: Overview;
  delayed: number;
  onSelect: (key: KpiKey) => void;
}

const CARDS: Array<{
  key: KpiKey;
  label: string;
  icon: LucideIcon;
  tone: string;
}> = [
  {
    key: 'total',
    label: '总项目数',
    icon: FolderKanban,
    tone: 'bg-primary/10 text-primary',
  },
  {
    key: 'inProgress',
    label: '在管项目',
    icon: Activity,
    tone: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
  },
  {
    key: 'todayPending',
    label: '今日待处理',
    icon: Clock3,
    tone: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  {
    key: 'dueSoon',
    label: '即将到期',
    icon: CalendarClock,
    tone: 'bg-teal-500/10 text-teal-600 dark:text-teal-400',
  },
];

export function KpiCards({ overview, delayed, onSelect }: KpiCardsProps) {
  const hints = {
    total: `在管占比 ${overview.total ? Math.round(100 * overview.inProgress / overview.total) + '%' : '—'}`,
    inProgress: `其中延期 ${formatNumber(delayed)} 个`,
    todayPending: `今日到期 ${formatNumber(overview.todayPending - delayed)} 个`,
    dueSoon: '今天至 7 天后',
  };
  return (
    <section aria-label="核心指标" className="grid grid-cols-2 gap-3 @[710px]:grid-cols-4">
      {CARDS.map((card) => {
        const Icon = card.icon;
        return (
          <button
            key={card.key}
            type="button"
            onClick={() => onSelect(card.key)}
            className="group flex min-w-0 flex-col rounded-xl border border-border bg-card p-3 @[710px]:p-4 text-left text-card-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${card.tone}`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="text-[13px] font-medium">{card.label}</span>
              </div>
              <ArrowUpRight className="hidden @[410px]:block h-4 w-4 text-muted-foreground/40 transition-colors group-hover:text-primary" />
            </div>
            <div className="mt-2 flex flex-wrap items-baseline @max-[400px]:flex-col gap-x-3 gap-y-0.5">
              <span className="text-[28px] leading-tight font-semibold tabular-nums tracking-tight">
                {formatNumber(overview[card.key])}
              </span>
              <span className="text-xs text-muted-foreground">{hints[card.key]}</span>
            </div>
          </button>
        );
      })}
    </section>
  );
}
