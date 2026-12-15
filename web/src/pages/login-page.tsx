import { useState, type FormEvent } from 'react';
import { ShieldCheck, Sparkles } from 'lucide-react';
import { login, register } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import type { UserDto } from '../lib/types';

interface LoginPageProps {
  onSuccess: (user: UserDto) => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    if (!username.trim() || !password) {
      setError('请输入用户名和密码');
      return;
    }
    setSubmitting(true);
    try {
      const result =
        mode === 'login'
          ? await login(username.trim(), password)
          : await register(username.trim(), password);
      onSuccess(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = () => {
    setMode('login');
    setUsername('admin');
    setPassword('Admin@12345');
    setError(null);
  };

  return (
    <div className="page-glow flex min-h-svh items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/20">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight">VulnSight</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            项目监控看板 · 统一掌握项目状态与延期风险
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-xl shadow-slate-950/[0.04]">
          <div className="mb-5 inline-flex w-full rounded-lg border border-border bg-muted/50 p-0.5">
            {(['login', 'register'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setMode(item);
                  setError(null);
                }}
                className={`h-8 flex-1 rounded-md text-xs font-medium transition-colors ${
                  mode === item
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {item === 'login' ? '登录' : '注册'}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="username" className="text-xs font-medium text-muted-foreground">
                用户名
              </label>
              <Input
                id="username"
                name="username"
                autoComplete="username"
                placeholder="请输入用户名"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="password" className="text-xs font-medium text-muted-foreground">
                密码
              </label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder={mode === 'login' ? '请输入密码' : '至少 6 位字符'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <Button type="submit" className="h-9 w-full" loading={submitting}>
              {mode === 'login' ? '登录' : '注册并登录'}
            </Button>
          </form>

          {mode === 'register' && (
            <p className="mt-3 text-center text-[11px] text-muted-foreground">
              首个注册账号将自动成为管理员
            </p>
          )}

          <div className="mt-5 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-foreground">演示管理员账号</div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  admin / Admin@12345
                </div>
              </div>
              <button
                type="button"
                onClick={fillDemo}
                className="shrink-0 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
              >
                一键填入
              </button>
            </div>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
          <Sparkles className="h-3 w-3" />
          AI 助手由 DeepSeek Harness 驱动
        </div>
      </div>
    </div>
  );
}
