import { useCallback, useState, type ReactNode } from 'react';
import {
  ChevronRight,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
} from 'lucide-react';
import { Button } from '../ui/button';
import { dshPortal } from '../../lib/api';
import { Sidebar } from './sidebar';
import type { UserDto } from '../../lib/types';

const SIDEBAR_KEY = 'vulnsight_sidebar_collapsed';

interface AppShellProps {
  user: UserDto;
  onLogout: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  breadcrumb: string;
  embedded: boolean;
  children: ReactNode;
}

export function AppShell({
  user,
  onLogout,
  theme,
  onToggleTheme,
  breadcrumb,
  embedded,
  children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((value) => {
      const next = !value;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  if (embedded) {
    return (
      <div className="flex h-dvh min-w-0 flex-col bg-background text-foreground">
        {!dshPortal && <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
          <span className="truncate text-sm font-medium">VulnInsight</span>
          <span className="ml-auto truncate text-xs text-muted-foreground">{user.username}</span>
          <Button variant="ghost" size="iconSm" onClick={onLogout} aria-label="退出登录" title="退出登录">
            <LogOut className="size-4" />
          </Button>
        </header>}
        <main className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain p-3 md:p-4 has-[[data-chat-ready]]:overflow-hidden has-[[data-chat-ready]]:pb-0">{children}</main>
      </div>
    );
  }

  return (
    <div className="flex h-svh overflow-hidden bg-background text-foreground">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/40 md:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}
      <Sidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        user={user}
        onLogout={onLogout}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-1.5 border-b border-border bg-background/85 px-3 backdrop-blur md:px-5">
          <Button
            variant="ghost"
            size="iconSm"
            className="md:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="打开导航"
          >
            <Menu className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="iconSm"
            className="hidden md:inline-flex"
            onClick={toggleCollapsed}
            aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
            title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </Button>
          <div className="hidden min-w-0 items-center gap-2 pl-1 text-sm sm:flex">
            <span className="text-muted-foreground">VulnInsight</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />
            <span className="truncate font-medium">{breadcrumb}</span>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="iconSm"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
              title={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <main className="page-glow min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain">
            <div className="w-full p-3 md:p-4">
              {children}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
