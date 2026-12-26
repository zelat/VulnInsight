import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { ApiError, login, register } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import type { UserDto } from '../lib/types';

interface LoginPageProps {
  workbench?: boolean;
  onSuccess: (user: UserDto) => void;
}

export function LoginPage({ onSuccess, workbench = false }: LoginPageProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [reset, setReset] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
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
    if (reset && (newPassword.trim().length < 12 || newPassword !== confirmation)) {
      setError('请输入至少 12 位的新密码，并确认两次输入一致。');
      return;
    }
    setSubmitting(true);
    try {
      const result =
        mode === 'login'
          ? await login(username.trim(), password, workbench, reset ? newPassword : undefined)
          : await register(username.trim(), password, workbench);
      if ((workbench || !result.user.isAdmin) && result.workbenchPort) {
        window.location.replace(`${window.location.protocol}//${window.location.hostname}:${result.workbenchPort}/`);
        return;
      }
      if (workbench) window.history.replaceState(null, '', '/#/projects');
      onSuccess(result.user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 428) setReset(true);
      setError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page-glow flex min-h-svh items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/20">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight">VulnInsight</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {workbench ? '使用项目账号登录工作台' : 'Dashboard · 统一掌握项目状态与延期风险'}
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
                  setReset(false);
                  setNewPassword('');
                  setConfirmation('');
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

            {reset && (
              <>
                <label className="block space-y-1.5 text-xs font-medium">新密码
                  <Input type="password" value={newPassword} autoComplete="new-password" required
                    placeholder="至少 12 位" onChange={e => setNewPassword(e.target.value)} />
                </label>
                <label className="block space-y-1.5 text-xs font-medium">确认新密码
                  <Input type="password" value={confirmation} autoComplete="new-password" required
                    onChange={e => setConfirmation(e.target.value)} />
                </label>
              </>
            )}
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <Button type="submit" className="h-9 w-full" loading={submitting}>
              {reset ? '更换密码并登录' : mode === 'login' ? '登录' : '注册并登录'}
            </Button>
          </form>

          {mode === 'register' && (
            <p className="mt-3 text-center text-xs text-muted-foreground">新账号默认进入个人项目管理。</p>
          )}
        </div>
      </div>
    </div>
  );
}
