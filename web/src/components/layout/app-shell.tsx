import { useCallback, useState, type ReactNode } from 'react';
import {
  ChevronRight,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  Sun,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Sidebar } from './sidebar';
import { cn } from '../../lib/utils';
import type { UserDto } from '../../lib/types';

const SIDEBAR_KEY = 'vulnsight_sidebar_collapsed';

interface AppShellProps {
  user: UserDto;
  onLogout: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  aiOpen: boolean;
  onOpenAi: () => void;
  onCloseAi: () => void;
  aiEnabled?: boolean;
  breadcrumb: string;
  children: ReactNode;
  aiPanel?: ReactNode;
}

export function AppShell({
  user,
  onLogout,
  theme,
  onToggleTheme,
  aiOpen,
  onOpenAi,
  onCloseAi,
  aiEnabled = true,
  breadcrumb,
  children,
  aiPanel,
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
        aiOpen={aiOpen}
        onOpenAi={() => {
          onOpenAi();
          setMobileOpen(false);
        }}
        aiEnabled={aiEnabled}
      />

      <div className="flex min-w-0 flex-1 flex-col">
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
            <span className="text-muted-foreground">VulnSight</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />
            <span className="truncate font-medium">{breadcrumb}</span>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            {aiEnabled && (
              <Button
                variant={aiOpen ? 'secondary' : 'outline'}
                size="sm"
                onClick={aiOpen ? onCloseAi : onOpenAi}
                className={cn('gap-1.5', aiOpen && 'border-primary/25')}
                aria-pressed={aiOpen}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">AI 助手</span>
              </Button>
            )}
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
          <main className="page-glow min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-7xl px-4 py-6 md:px-8">{children}</div>
          </main>
          {aiEnabled && aiPanel}
        </div>
      </div>
    </div>
  );
}
