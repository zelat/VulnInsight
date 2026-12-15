import { useCallback, useEffect, useState } from 'react';
import { Loader2, Moon, ShieldAlert, ShieldCheck, Sun } from 'lucide-react';
import { ApiError, fetchMe, getToken, logout, setToken } from './lib/api';
import type { UserDto } from './lib/types';
import { useTheme } from './hooks/useTheme';
import { navigate, useHashRoute } from './hooks/useHashRoute';
import { LoginPage } from './pages/login-page';
import { DashboardPage } from './pages/dashboard-page';
import { ProjectsPage } from './pages/projects-page';
import { ProjectDetailPage } from './pages/project-detail-page';
import { ConnectorsPage } from './pages/connectors-page';
import { AppShell } from './components/layout/app-shell';
import { AiAssistantPanel } from './components/ai/ai-assistant-panel';
import { Button } from './components/ui/button';

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const route = useHashRoute();
  const [user, setUser] = useState<UserDto | null>(null);
  const [checking, setChecking] = useState(true);
  const [aiOpen, setAiOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const bootstrap = async () => {
      if (!getToken()) {
        setChecking(false);
        return;
      }
      try {
        const me = await fetchMe();
        if (alive) setUser(me);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) setToken(null);
      } finally {
        if (alive) setChecking(false);
      }
    };
    void bootstrap();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    if (route.name === 'root' || route.name === 'unknown') {
      navigate(user.isAdmin ? '#/admin' : '#/projects');
    }
  }, [user, route]);

  const handleAuthenticated = useCallback((next: UserDto) => {
    setUser(next);
    navigate(next.isAdmin ? '#/admin' : '#/projects');
  }, []);

  const handleLogout = useCallback(async () => {
    await logout();
    setUser(null);
    setAiOpen(false);
    navigate('#/');
  }, []);

  if (checking) {
    return (
      <div className="page-glow flex min-h-svh flex-col items-center justify-center gap-3 bg-background text-foreground">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/20">
          <ShieldCheck className="h-6 w-6" />
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载 VulnSight…
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={handleAuthenticated} />;
  }

  if (route.name === 'root' || route.name === 'unknown') {
    return (
      <div className="page-glow flex min-h-svh flex-col items-center justify-center gap-2 bg-background text-foreground">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">正在进入工作台…</span>
      </div>
    );
  }

  if (route.name === 'admin' && !user.isAdmin) {
    return (
      <div className="page-glow flex min-h-svh items-center justify-center bg-background px-4 text-foreground">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-xl shadow-slate-950/[0.04]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-semibold">当前账号没有管理员权限</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            项目监控看板仅对管理员开放。你可以返回项目管理继续处理自己的项目，或联系管理员将{' '}
            <span className="font-medium text-foreground">{user.username}</span>{' '}
            加入 NANOBOT_ADMIN_USERNAMES 后重新登录。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Button size="sm" onClick={() => navigate('#/projects')}>
              返回项目管理
            </Button>
            <Button variant="outline" size="sm" onClick={toggleTheme}>
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              切换主题
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
              切换账号
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const aiEnabled = user.isAdmin;
  const aiPanel = aiEnabled ? (
    <AiAssistantPanel open={aiOpen} onClose={() => setAiOpen(false)} />
  ) : undefined;

  if (route.name === 'admin') {
    return (
      <AppShell
        user={user}
        onLogout={() => void handleLogout()}
        theme={theme}
        onToggleTheme={toggleTheme}
        aiOpen={aiOpen}
        onOpenAi={() => setAiOpen(true)}
        onCloseAi={() => setAiOpen(false)}
        aiEnabled={aiEnabled}
        breadcrumb="项目监控看板"
        aiPanel={aiPanel}
      >
        <DashboardPage />
      </AppShell>
    );
  }

  if (route.name === 'projects') {
    return (
      <AppShell
        user={user}
        onLogout={() => void handleLogout()}
        theme={theme}
        onToggleTheme={toggleTheme}
        aiOpen={aiOpen}
        onOpenAi={() => setAiOpen(true)}
        onCloseAi={() => setAiOpen(false)}
        aiEnabled={aiEnabled}
        breadcrumb="项目管理"
        aiPanel={aiPanel}
      >
        <ProjectsPage user={user} />
      </AppShell>
    );
  }

  if (route.name === 'connectors') {
    return (
      <AppShell
        user={user}
        onLogout={() => void handleLogout()}
        theme={theme}
        onToggleTheme={toggleTheme}
        aiOpen={aiOpen}
        onOpenAi={() => setAiOpen(true)}
        onCloseAi={() => setAiOpen(false)}
        aiEnabled={aiEnabled}
        breadcrumb="连接器"
        aiPanel={aiPanel}
      >
        <ConnectorsPage />
      </AppShell>
    );
  }

  return (
    <AppShell
      user={user}
      onLogout={() => void handleLogout()}
      theme={theme}
      onToggleTheme={toggleTheme}
      aiOpen={aiOpen}
      onOpenAi={() => setAiOpen(true)}
      onCloseAi={() => setAiOpen(false)}
      aiEnabled={aiEnabled}
      breadcrumb="项目详情"
      aiPanel={aiPanel}
    >
      <ProjectDetailPage projectId={route.id} />
    </AppShell>
  );
}
