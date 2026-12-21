import { HarnessPage } from './pages/harness-page';
import { useCallback, useEffect, useState } from 'react';
import { Loader2, Moon, ShieldAlert, ShieldCheck, Sun } from 'lucide-react';
import { ApiError, dshPortal, fetchMe, getToken, logout, setToken } from './lib/api';
import type { UserDto } from './lib/types';
import { useTheme } from './hooks/useTheme';
import { navigate, parseHash, useHashRoute } from './hooks/useHashRoute';
import { LoginPage } from './pages/login-page';
import { DashboardPage } from './pages/dashboard-page';
import { ProjectsPage } from './pages/projects-page';
import { ProjectDetailPage } from './pages/project-detail-page';
import { AppShell } from './components/layout/app-shell';
import { Button } from './components/ui/button';

export default function App() {
  const route = useHashRoute();
  const params = new URLSearchParams(window.location.search);
  const workbenchLogin = !dshPortal && params.get('workbench') === '1';
  const embedded = dshPortal || params.get('shell') === 'dsh';
  const nativeChat = embedded && window.parent !== window && params.get('projectChat') === 'native';
  const { theme, toggleTheme } = useTheme(embedded);
  const [user, setUser] = useState<UserDto | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let alive = true;
    const bootstrap = async () => {
      if (workbenchLogin || (!embedded && !getToken())) {
        setChecking(false);
        return;
      }
      try {
        const me = await fetchMe();
        if (alive) setUser(me);
      } catch (err) {
        if (!dshPortal && err instanceof ApiError && err.status === 401) setToken(null);
      } finally {
        if (alive) setChecking(false);
      }
    };
    void bootstrap();
    return () => {
      alive = false;
    };
  }, [workbenchLogin, embedded]);

  useEffect(() => {
    if (!user) return;
    if (route.name === 'root' || route.name === 'unknown') {
      navigate(user.isAdmin ? '#/admin' : '#/projects');
    }
  }, [user, route]);

  const handleAuthenticated = useCallback((next: UserDto) => {
    setUser(next);
    // Keep a direct project or dashboard link through the portal sign-in.
    const target = parseHash(window.location.hash).name;
    if (target === 'root' || target === 'unknown') navigate(next.isAdmin ? '#/admin' : '#/projects');
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } catch {
      window.alert('退出失败，请检查网络后重试。');
      return;
    }
    setUser(null);
    if (embedded) {
      const host = new URL(window.location.origin);
      host.port = new URLSearchParams(window.location.search).get('hostPort') || '3080';
      window.parent.postMessage('vulninsight:logout', host.origin);
    } else {
      navigate('#/');
    }
  }, [embedded]);

  if (checking) {
    return (
      <div className="page-glow flex min-h-svh flex-col items-center justify-center gap-3 bg-background text-foreground">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/20">
          <ShieldCheck className="h-6 w-6" />
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载 VulnInsight…
        </div>
      </div>
    );
  }

  if (!user) {
    if (dshPortal) return <p role="alert">无法读取项目，请检查 DSH 会话和工作台所有者权限后刷新。</p>;
    return <LoginPage workbench={workbenchLogin} onSuccess={handleAuthenticated} />;
  }

  if (route.name === 'root' || route.name === 'unknown') {
    return (
      <div className="page-glow flex min-h-svh flex-col items-center justify-center gap-2 bg-background text-foreground">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">正在进入工作台…</span>
      </div>
    );
  }

  if ((route.name === 'admin' || route.name === 'harness') && !user.isAdmin) {
    return (
      <div className="page-glow flex min-h-svh items-center justify-center bg-background px-4 text-foreground">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-xl shadow-slate-950/[0.04]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-semibold">当前账号没有管理员权限</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            该页面仅对管理员开放。你可以返回项目管理继续处理自己的项目，或联系管理员将{' '}
            <span className="font-medium text-foreground">{user.username}</span>{' '}
            加入 NANOBOT_ADMIN_USERNAMES 后重新登录。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Button size="sm" onClick={() => navigate('#/projects')}>
              返回项目管理
            </Button>
            {!embedded && <Button variant="outline" size="sm" onClick={toggleTheme}>
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              切换主题
            </Button>}
            <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
              切换账号
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const breadcrumb = {
    admin: 'Dashboard', harness: 'Harness 配置', projects: '项目管理', 'project-detail': '项目详情',
  }[route.name];
  return (
    <AppShell user={user} onLogout={() => void handleLogout()} theme={theme}
      onToggleTheme={toggleTheme} breadcrumb={breadcrumb} embedded={embedded}>
      {route.name === 'admin' ? <DashboardPage />
        : route.name === 'harness' ? <HarnessPage />
        : route.name === 'projects' ? <ProjectsPage user={user} />
        : <ProjectDetailPage key={route.id} projectId={route.id} nativeChat={nativeChat} />}
    </AppShell>
  );
}
