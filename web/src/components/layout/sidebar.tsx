import {
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Plug,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { useHashRoute } from '../../hooks/useHashRoute';
import type { UserDto } from '../../lib/types';

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  user: UserDto;
  onLogout: () => void;
  aiOpen: boolean;
  onOpenAi: () => void;
  aiEnabled: boolean;
}

export function Sidebar({
  collapsed,
  mobileOpen,
  onCloseMobile,
  user,
  onLogout,
  aiOpen,
  onOpenAi,
  aiEnabled,
}: SidebarProps) {
  const route = useHashRoute();
  const projectsActive = route.name === 'projects' || route.name === 'project-detail';
  const connectorsActive = route.name === 'connectors';
  const adminActive = route.name === 'admin';

  const navItemClass = (active: boolean) =>
    cn(
      'flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
      active
        ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground'
        : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
      collapsed && 'justify-center px-0',
    );

  return (
    <aside
      className={cn(
        'fixed inset-y-0 left-0 z-50 flex h-svh shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width,transform] duration-200 md:static md:z-auto md:translate-x-0',
        collapsed ? 'w-[60px]' : 'w-64',
        mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full',
      )}
    >
      <div
        className={cn(
          'flex h-14 shrink-0 items-center gap-2.5 border-b border-sidebar-border/70',
          collapsed ? 'justify-center px-2' : 'px-4',
        )}
      >
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
          <ShieldCheck className="h-[18px] w-[18px]" />
        </div>
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold leading-none tracking-tight">
              VulnSight
            </div>
            <div className="mt-1 truncate text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              User Portal
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="关闭导航"
          className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground md:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-3">
        <div>
          {!collapsed && (
            <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
              工作台
            </div>
          )}
          <div className="space-y-1">
            <a
              href="#/projects"
              onClick={onCloseMobile}
              title="项目管理"
              className={navItemClass(projectsActive)}
            >
              <FolderKanban className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">项目管理</span>}
            </a>
            <a
              href="#/connectors"
              onClick={onCloseMobile}
              title="连接器"
              className={navItemClass(connectorsActive)}
            >
              <Plug className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">连接器</span>}
            </a>
          </div>
        </div>

        {user.isAdmin && (
          <div>
            {!collapsed && (
              <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
                监控
              </div>
            )}
            <a
              href="#/admin"
              onClick={onCloseMobile}
              title="项目监控看板"
              className={navItemClass(adminActive)}
            >
              <LayoutDashboard className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">项目监控看板</span>}
            </a>
          </div>
        )}

        {aiEnabled && (
          <div>
            {!collapsed && (
              <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
                工具
              </div>
            )}
            <button
              type="button"
              onClick={onOpenAi}
              title="AI 助手"
              className={cn(navItemClass(aiOpen), 'w-full')}
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              {!collapsed && (
                <>
                  <span className="truncate">AI 助手</span>
                  <span className="ml-auto rounded border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    DSH
                  </span>
                </>
              )}
            </button>
          </div>
        )}
      </nav>

      <div className="shrink-0 border-t border-sidebar-border/70 p-2.5">
        {collapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            <div
              title={user.username}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold uppercase text-primary"
            >
              {user.username.slice(0, 1)}
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="退出登录"
              aria-label="退出登录"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold uppercase text-primary">
              {user.username.slice(0, 1)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium leading-tight">{user.username}</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                {user.isAdmin ? '管理员' : '普通成员'}
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="退出登录"
              aria-label="退出登录"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
