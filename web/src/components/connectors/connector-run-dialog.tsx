import { useEffect, useState } from 'react';
import { AlertCircle, Play } from 'lucide-react';
import {
  ApiError,
  fetchConnectorProfiles,
  fetchProjects,
  startConnectorJob,
} from '../../lib/api';
import type {
  ConnectorDto,
  ConnectorJobDto,
  ConnectorProfileDto,
  OwnerProjectDto,
} from '../../lib/types';
import { navigate } from '../../hooks/useHashRoute';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import {
  SchemaFields,
  buildInitialSchemaState,
  buildSchemaPayload,
  validateRequiredFields,
  type SchemaFormState,
} from './connector-schema-fields';

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-sm outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30';

interface ConnectorRunDialogProps {
  open: boolean;
  connectors: ConnectorDto[];
  initialConnectorSlug?: string;
  initialProjectId?: string;
  initialProjectName?: string;
  lockProject?: boolean;
  onClose: () => void;
  onStarted?: (job: ConnectorJobDto, connector: ConnectorDto, projectName: string) => void;
}

export function ConnectorRunDialog({
  open,
  connectors,
  initialConnectorSlug,
  initialProjectId,
  initialProjectName,
  lockProject = false,
  onClose,
  onStarted,
}: ConnectorRunDialogProps) {
  const [projects, setProjects] = useState<OwnerProjectDto[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [slug, setSlug] = useState('');
  const [projectId, setProjectId] = useState('');
  const [profiles, setProfiles] = useState<ConnectorProfileDto[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [profilesError, setProfilesError] = useState<string | null>(null);
  const [profileId, setProfileId] = useState('');
  const [inputsState, setInputsState] = useState<SchemaFormState>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connector = connectors.find((item) => item.slug === slug) ?? null;
  const capability = connector?.capabilities[0];
  const selectedProject = projects.find((item) => item.id === projectId) ?? null;
  const projectName =
    (lockProject && initialProjectId === projectId ? initialProjectName : undefined) ??
    selectedProject?.name ??
    (projectId ? projectId : '');

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(false);
    setSlug(initialConnectorSlug ?? connectors[0]?.slug ?? '');
    setProjectId(initialProjectId ?? '');
    setProfileId('');
    setInputsState({});
    let alive = true;
    setProjectsLoading(true);
    setProjectsError(null);
    fetchProjects()
      .then((list) => {
        if (!alive) return;
        setProjects(list);
        setProjectId(initialProjectId ?? list[0]?.id ?? '');
      })
      .catch((err) => {
        if (!alive) return;
        setProjectsError(err instanceof ApiError ? err.message : '加载项目列表失败');
      })
      .finally(() => {
        if (alive) setProjectsLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialConnectorSlug, initialProjectId]);

  useEffect(() => {
    if (!open || !slug) {
      setProfiles([]);
      return;
    }
    let alive = true;
    setProfilesLoading(true);
    setProfilesError(null);
    setProfileId('');
    fetchConnectorProfiles(slug)
      .then((list) => {
        if (!alive) return;
        setProfiles(list);
        const preferred = list.find((item) => item.isDefault) ?? list[0];
        setProfileId(preferred ? String(preferred.id) : '');
      })
      .catch((err) => {
        if (!alive) return;
        setProfilesError(err instanceof ApiError ? err.message : '加载配置档案失败');
      })
      .finally(() => {
        if (alive) setProfilesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, slug]);

  useEffect(() => {
    if (!open || !connector) return;
    setInputsState(buildInitialSchemaState(connector.capabilities[0]?.inputsSchema));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, slug]);

  if (!open) return null;

  const submit = async () => {
    if (busy) return;
    if (!projectId) {
      setError('请选择项目');
      return;
    }
    if (!connector) {
      setError('请选择连接器');
      return;
    }
    if (!profileId) {
      setError('请先为连接器创建配置档案');
      return;
    }
    const requiredError = validateRequiredFields(capability?.inputsSchema, inputsState);
    if (requiredError) {
      setError(requiredError);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const job = await startConnectorJob({
        projectId,
        connectorSlug: connector.slug,
        profileId: Number(profileId),
        inputs: buildSchemaPayload(capability?.inputsSchema, inputsState),
      });
      onStarted?.(job, connector, projectName);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '发起扫描失败');
    } finally {
      setBusy(false);
    }
  };

  const profileMissing = !profilesLoading && !profilesError && profiles.length === 0;

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="发起连接器扫描"
      description="连接器任务会在后台执行，完成后自动生成扫描记录与报告产物。"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            size="sm"
            loading={busy}
            disabled={!connector || !projectId || !profileId || profileMissing}
            onClick={() => void submit()}
          >
            <Play className="h-3.5 w-3.5" />
            开始扫描
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="connector-run-project" className="block text-[13px] font-medium">
            目标项目<span className="ml-0.5 text-destructive">*</span>
          </label>
          {lockProject ? (
            <div
              id="connector-run-project"
              className="flex h-9 items-center rounded-lg border border-border bg-muted/40 px-3 text-sm"
            >
              {projectName || '当前项目'}
            </div>
          ) : (
            <select
              id="connector-run-project"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              disabled={projectsLoading}
              className={SELECT_CLASS}
            >
              {projectsLoading && <option value="">加载中…</option>}
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          )}
          {projectsError && (
            <p className="text-[11px] text-destructive">
              {projectsError}
              {lockProject ? '（仍将使用当前项目发起）' : ''}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="connector-run-connector" className="block text-[13px] font-medium">
            连接器<span className="ml-0.5 text-destructive">*</span>
          </label>
          <select
            id="connector-run-connector"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            disabled={Boolean(initialConnectorSlug) || connectors.length <= 1}
            className={SELECT_CLASS}
          >
            {connectors.map((item) => (
              <option key={item.slug} value={item.slug}>
                {item.name} v{item.version}
              </option>
            ))}
          </select>
          {connector && (
            <p className="text-[11px] text-muted-foreground">
              {connector.shortDescription ?? connector.name}
              {capability?.targetTypes?.length
                ? ` · 支持目标：${capability.targetTypes.join(' / ')}`
                : ''}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="connector-run-profile" className="block text-[13px] font-medium">
            配置档案<span className="ml-0.5 text-destructive">*</span>
          </label>
          <select
            id="connector-run-profile"
            value={profileId}
            onChange={(event) => setProfileId(event.target.value)}
            disabled={profilesLoading || profiles.length === 0}
            className={SELECT_CLASS}
          >
            {profilesLoading && <option value="">加载中…</option>}
            {!profilesLoading && profiles.length === 0 && <option value="">暂无配置档案</option>}
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
                {profile.isDefault ? '（默认）' : ''}
              </option>
            ))}
          </select>
          {profilesError && <p className="text-[11px] text-destructive">{profilesError}</p>}
          {profileMissing && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-400">
              <span>{connector?.name ?? '该连接器'} 还没有配置档案，请先完成凭据配置。</span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  onClose();
                  navigate('#/connectors');
                }}
              >
                前往配置
              </Button>
            </div>
          )}
        </div>

        {capability?.inputsSchema && (
          <div className="rounded-xl border border-border bg-muted/20 p-3.5">
            <div className="mb-3 text-xs font-semibold tracking-tight text-foreground">
              扫描参数
            </div>
            <SchemaFields
              schema={capability.inputsSchema}
              state={inputsState}
              onChange={(key, value) =>
                setInputsState((current) => ({ ...current, [key]: value }))
              }
              idPrefix={`inputs-${slug}`}
            />
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </Dialog>
  );
}
