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
  onSelect: (key: KpiKey) => void;
}

const CARDS: Array<{
  key: KpiKey;
  label: string;
  hint: string;
  icon: LucideIcon;
  tone: string;
}> = [
  {
    key: 'total',
    label: '总项目数',
    hint: '全部项目',
    icon: FolderKanban,
    tone: 'bg-primary/10 text-primary',
  },
  {
    key: 'inProgress',
    label: '进行中项目',
    hint: '含已延期在管项目',
    icon: Activity,
    tone: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
  },
  {
    key: 'todayPending',
    label: '今日待处理',
    hint: '需今天跟进',
    icon: Clock3,
    tone: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  {
    key: 'dueSoon',
    label: '即将到期项目',
    hint: '未来 7 天内到期',
    icon: CalendarClock,
    tone: 'bg-teal-500/10 text-teal-600 dark:text-teal-400',
  },
];

export function KpiCards({ overview, onSelect }: KpiCardsProps) {
  return (
    <section aria-label="核心指标" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {CARDS.map((card) => {
        const Icon = card.icon;
        return (
          <button
            key={card.key}
            type="button"
            onClick={() => onSelect(card.key)}
            className="group rounded-xl border border-border bg-card p-4 text-left text-card-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-lg ${card.tone}`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="text-xs font-medium text-muted-foreground">{card.label}</span>
              </div>
              <ArrowUpRight className="h-4 w-4 text-muted-foreground/40 transition-colors group-hover:text-primary" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums tracking-tight">
                {formatNumber(overview[card.key])}
              </span>
              <span className="text-[11px] text-muted-foreground">{card.hint}</span>
            </div>
            <div className="mt-2 text-[11px] text-muted-foreground/80">点击查看明细</div>
          </button>
        );
      })}
    </section>
  );
}
