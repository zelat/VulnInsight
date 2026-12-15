import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  ExternalLink,
  MemoryStick,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Settings2,
  Star,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import {
  ApiError,
  deleteConnectorProfile,
  fetchConnectorProfiles,
  fetchConnectors,
  updateConnectorProfile,
} from '../lib/api';
import type {
  ConnectorDto,
  ConnectorJobDto,
  ConnectorProfileDto,
} from '../lib/types';
import { navigate } from '../hooks/useHashRoute';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { EmptyState } from '../components/ui/card';
import { Dialog } from '../components/ui/dialog';
import { ConnectorProfileDialog } from '../components/connectors/connector-profile-dialog';
import { ConnectorRunDialog } from '../components/connectors/connector-run-dialog';
import { cn } from '../lib/utils';

const TARGET_TYPE_LABELS: Record<string, string> = {
  domain: '域名',
  ip: 'IP',
  cidr: 'CIDR',
  git_org: 'Git 仓库',
};

function formatTimeout(seconds: number): string {
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60} 分钟`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return `${seconds} 秒`;
}

function configEntries(connector: ConnectorDto, profile: ConnectorProfileDto) {
  const properties = connector.configSchema?.properties ?? {};
  const entries: Array<{ key: string; label: string; value: string; secret: boolean }> = [];
  for (const [key, prop] of Object.entries(properties)) {
    const title = prop.title ?? key;
    if (prop['ui:widget'] === 'password') {
      entries.push({
        key,
        label: title,
        value: profile.configuredSecrets.includes(key) ? '已配置' : '未配置',
        secret: true,
      });
      continue;
    }
    const raw = profile.config[key];
    if (raw === undefined || raw === null || raw === '') continue;
    if (Array.isArray(raw)) {
      if (raw.length === 0) continue;
      entries.push({ key, label: title, value: raw.map(String).join(', '), secret: false });
    } else if (typeof raw === 'boolean') {
      entries.push({ key, label: title, value: raw ? '开启' : '关闭', secret: false });
    } else {
      entries.push({ key, label: title, value: String(raw), secret: false });
    }
  }
  return entries;
}

export function ConnectorsPage() {
  const [connectors, setConnectors] = useState<ConnectorDto[]>([]);
  const [profiles, setProfiles] = useState<ConnectorProfileDto[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSlug, setSelectedSlug] = useState('');
  const [profileDialog, setProfileDialog] = useState<{
    open: boolean;
    connector: ConnectorDto | null;
    profile: ConnectorProfileDto | null;
  }>({ open: false, connector: null, profile: null });
  const [deleting, setDeleting] = useState<ConnectorProfileDto | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [defaultBusyId, setDefaultBusyId] = useState<number | null>(null);
  const [runOpen, setRunOpen] = useState(false);
  const [runConnectorSlug, setRunConnectorSlug] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<{ text: string; projectId: string } | null>(null);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const [connectorResult, profileList] = await Promise.all([
        fetchConnectors(),
        fetchConnectorProfiles(),
      ]);
      setConnectors(connectorResult.connectors);
      setWarnings(connectorResult.warnings ?? []);
      setProfiles(profileList);
      setError(null);
      setSelectedSlug((current) => {
        if (current && connectorResult.connectors.some((item) => item.slug === current)) {
          return current;
        }
        return connectorResult.connectors[0]?.slug ?? '';
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载连接器失败');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = useMemo(
    () => connectors.find((item) => item.slug === selectedSlug) ?? null,
    [connectors, selectedSlug],
  );
  const selectedProfiles = useMemo(
    () =>
      profiles
        .filter((item) => item.connectorSlug === selectedSlug)
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.id - b.id),
    [profiles, selectedSlug],
  );

  const profileCount = (slug: string) =>
    profiles.filter((item) => item.connectorSlug === slug).length;

  const openCreateProfile = (connector: ConnectorDto) => {
    setSelectedSlug(connector.slug);
    setProfileDialog({ open: true, connector, profile: null });
  };

  const openEditProfile = (connector: ConnectorDto, profile: ConnectorProfileDto) => {
    setProfileDialog({ open: true, connector, profile });
  };

  const handleProfileSaved = (saved: ConnectorProfileDto) => {
    setProfiles((current) => {
      const cleared = saved.isDefault
        ? current.map((item) =>
            item.connectorSlug === saved.connectorSlug && item.id !== saved.id
              ? { ...item, isDefault: false }
              : item,
          )
        : current;
      const exists = cleared.some((item) => item.id === saved.id);
      return exists
        ? cleared.map((item) => (item.id === saved.id ? saved : item))
        : [...cleared, saved];
    });
    setProfileDialog({ open: false, connector: null, profile: null });
  };

  const handleSetDefault = async (profile: ConnectorProfileDto) => {
    if (defaultBusyId !== null) return;
    setDefaultBusyId(profile.id);
    setError(null);
    try {
      const saved = await updateConnectorProfile({ id: profile.id, isDefault: true });
      setProfiles((current) =>
        current.map((item) => {
          if (item.connectorSlug !== saved.connectorSlug) return item;
          return item.id === saved.id ? saved : { ...item, isDefault: false };
        }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '设置默认配置失败');
    } finally {
      setDefaultBusyId(null);
    }
  };

  const confirmDeleteProfile = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteConnectorProfile(deleting.id);
      setDeleting(null);
      const next = await fetchConnectorProfiles();
      setProfiles(next);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : '删除配置档案失败');
    } finally {
      setDeleteBusy(false);
    }
  };

  const openRunDialog = (slug?: string) => {
    setRunConnectorSlug(slug ?? selected?.slug);
    setRunOpen(true);
  };

  const handleJobStarted = (
    job: ConnectorJobDto,
    connector: ConnectorDto,
    projectName: string,
  ) => {
    setNotice({
      text: `已在项目「${projectName || job.projectId}」发起 ${connector.name} 扫描，完成后自动生成扫描记录与报告。`,
      projectId: job.projectId,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">连接器</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            基于 oasm-connectors 接入外部扫描引擎（当前支持 Nessus 与 Trivy），配置凭据后即可在项目中发起扫描并沉淀扫描报告。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load(true)}
            disabled={refreshing || loading}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            {refreshing ? '刷新中…' : '刷新'}
          </Button>
        </div>
      </div>

      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => navigate(`#/projects/${encodeURIComponent(notice.projectId)}`)}
            className="inline-flex shrink-0 items-center gap-1 font-medium underline underline-offset-2"
          >
            查看项目
            <ArrowRight className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{warnings.join('；')}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="shrink-0 font-medium underline underline-offset-2"
          >
            重试
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            {Array.from({ length: 2 }).map((_, index) => (
              <div
                key={index}
                className="h-36 animate-pulse rounded-xl border border-border bg-card"
              />
            ))}
          </div>
          <div className="h-56 animate-pulse rounded-xl border border-border bg-card" />
        </div>
      ) : connectors.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-5">
          <EmptyState
            icon={<Plug className="h-6 w-6" />}
            title="没有可用的连接器"
            description="未找到 oasm-connectors 清单，请检查后端 CONNECTOR_MANIFEST 配置或内置 manifest 文件。"
          />
        </div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {connectors.map((connector) => {
              const active = connector.slug === selectedSlug;
              const count = profileCount(connector.slug);
              const capability = connector.capabilities[0];
              return (
                <div
                  key={connector.slug}
                  onClick={() => setSelectedSlug(connector.slug)}
                  className={cn(
                    'cursor-pointer rounded-xl border bg-card p-4 transition-all',
                    active
                      ? 'border-primary/45 ring-1 ring-primary/25'
                      : 'border-border hover:border-border/80 hover:shadow-sm',
                  )}
                >
                  <div className="flex items-start gap-3.5">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-white p-1.5">
                      {connector.logo ? (
                        <img
                          src={connector.logo}
                          alt={`${connector.name} logo`}
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <Plug className="h-5 w-5 text-muted-foreground" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold tracking-tight">{connector.name}</h2>
                        <Badge>v{connector.version}</Badge>
                        {connector.author && (
                          <span className="text-[11px] text-muted-foreground">
                            {connector.author}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {connector.shortDescription ?? connector.description ?? ''}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Badge tone="primary">
                          {capability?.name === 'vulnerabilities' ? '漏洞扫描' : capability?.name}
                        </Badge>
                        {(capability?.targetTypes ?? []).map((type) => (
                          <Badge key={type}>{TARGET_TYPE_LABELS[type] ?? type}</Badge>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-border/70 pt-3">
                    <span className="text-[11px] text-muted-foreground">
                      {count > 0 ? `${count} 个配置档案` : '尚未配置'}
                    </span>
                    <div className="flex items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setSelectedSlug(connector.slug)}
                      >
                        <Settings2 className="h-3 w-3" />
                        管理配置
                      </Button>
                      <Button
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => openRunDialog(connector.slug)}
                      >
                        <Play className="h-3 w-3" />
                        发起扫描
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {selected && (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-white p-1">
                    {selected.logo ? (
                      <img
                        src={selected.logo}
                        alt={`${selected.name} logo`}
                        className="max-h-full max-w-full object-contain"
                      />
                    ) : (
                      <Plug className="h-4 w-4 text-muted-foreground" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold tracking-tight">{selected.name}</h2>
                      <Badge>v{selected.version}</Badge>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {selected.image}
                      </span>
                    </div>
                    <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted-foreground">
                      {selected.description ?? selected.shortDescription ?? ''}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Cpu className="h-3 w-3" />
                        {selected.resourceDefaults.cpu}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MemoryStick className="h-3 w-3" />
                        {selected.resourceDefaults.memory}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Timer className="h-3 w-3" />
                        {formatTimeout(selected.resourceDefaults.timeoutSeconds)}
                      </span>
                      {selected.repositoryUrl && (
                        <a
                          href={selected.repositoryUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 hover:text-primary hover:underline"
                        >
                          oasm-connectors 源码
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openCreateProfile(selected)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建配置档案
                  </Button>
                  <Button size="sm" onClick={() => openRunDialog(selected.slug)}>
                    <Play className="h-3.5 w-3.5" />
                    发起扫描
                  </Button>
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    配置档案
                  </h3>
                  <span className="text-[11px] text-muted-foreground">
                    共 {selectedProfiles.length} 个
                  </span>
                </div>
                {selectedProfiles.length === 0 ? (
                  <EmptyState
                    title={`还没有 ${selected.name} 配置档案`}
                    description="添加连接凭据与默认扫描参数后，即可在项目中发起扫描。"
                    action={
                      <Button size="sm" onClick={() => openCreateProfile(selected)}>
                        <Plus className="h-3.5 w-3.5" />
                        新建配置档案
                      </Button>
                    }
                  />
                ) : (
                  <div className="divide-y divide-border/70 rounded-lg border border-border">
                    {selectedProfiles.map((profile) => {
                      const entries = configEntries(selected, profile);
                      return (
                        <div
                          key={profile.id}
                          className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/30"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[13px] font-medium">{profile.name}</span>
                              {profile.isDefault && <Badge tone="primary">默认</Badge>}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {entries.length === 0 ? (
                                <span className="text-[11px] text-muted-foreground">
                                  使用清单默认配置
                                </span>
                              ) : (
                                entries.map((entry) => (
                                  <span
                                    key={entry.key}
                                    className={cn(
                                      'inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px]',
                                      entry.secret
                                        ? entry.value === '已配置'
                                          ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                          : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                                        : 'border-border bg-muted/40 text-muted-foreground',
                                    )}
                                    title={`${entry.label}: ${entry.value}`}
                                  >
                                    <span className="text-muted-foreground/90">{entry.label}:</span>
                                    <span className="truncate">{entry.value}</span>
                                  </span>
                                ))
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {!profile.isDefault && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                loading={defaultBusyId === profile.id}
                                onClick={() => void handleSetDefault(profile)}
                              >
                                <Star className="h-3 w-3" />
                                设为默认
                              </Button>
                            )}
                            <Button
                              size="iconSm"
                              variant="ghost"
                              aria-label={`编辑配置 ${profile.name}`}
                              title="编辑配置"
                              onClick={() => openEditProfile(selected, profile)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="iconSm"
                              variant="ghost"
                              aria-label={`删除配置 ${profile.name}`}
                              title="删除配置"
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleting(profile);
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      <ConnectorProfileDialog
        open={profileDialog.open}
        connector={profileDialog.connector}
        profile={profileDialog.profile}
        onClose={() => setProfileDialog({ open: false, connector: null, profile: null })}
        onSaved={handleProfileSaved}
      />

      <ConnectorRunDialog
        open={runOpen}
        connectors={connectors}
        initialConnectorSlug={runConnectorSlug}
        onClose={() => setRunOpen(false)}
        onStarted={handleJobStarted}
      />

      <Dialog
        open={Boolean(deleting)}
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        title="删除配置档案"
        description="删除后将无法使用该配置发起新的连接器扫描，已生成的项目报告不受影响。"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDeleting(null)}
              disabled={deleteBusy}
            >
              取消
            </Button>
            <Button
              size="sm"
              variant="destructive"
              loading={deleteBusy}
              onClick={() => void confirmDeleteProfile()}
            >
              确认删除
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p>
            确定删除配置档案「<span className="font-medium">{deleting?.name}</span>」吗？
          </p>
          {deleteError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{deleteError}</span>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
