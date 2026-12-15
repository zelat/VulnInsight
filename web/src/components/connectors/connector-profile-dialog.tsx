import { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { ApiError, createConnectorProfile, updateConnectorProfile } from '../../lib/api';
import type { ConnectorDto, ConnectorProfileDto } from '../../lib/types';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import {
  SchemaFields,
  buildInitialSchemaState,
  buildSchemaPayload,
  validateRequiredFields,
  type SchemaFormState,
} from './connector-schema-fields';

interface ConnectorProfileDialogProps {
  open: boolean;
  connector: ConnectorDto | null;
  profile: ConnectorProfileDto | null;
  onClose: () => void;
  onSaved: (profile: ConnectorProfileDto) => void;
}

export function ConnectorProfileDialog({
  open,
  connector,
  profile,
  onClose,
  onSaved,
}: ConnectorProfileDialogProps) {
  const [name, setName] = useState('');
  const [formState, setFormState] = useState<SchemaFormState>({});
  const [isDefault, setIsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !connector) return;
    setName(profile?.name ?? '');
    setFormState(buildInitialSchemaState(connector.configSchema, profile?.config));
    setIsDefault(profile?.isDefault ?? false);
    setError(null);
    setBusy(false);
  }, [open, connector, profile]);

  if (!connector) return null;
  const editing = Boolean(profile);

  const submit = async () => {
    if (busy) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请填写配置档案名称');
      return;
    }
    const requiredError = validateRequiredFields(connector.configSchema, formState);
    if (requiredError) {
      setError(requiredError);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const config = buildSchemaPayload(connector.configSchema, formState);
      const saved = profile
        ? await updateConnectorProfile({
            id: profile.id,
            name: trimmedName,
            config,
            isDefault,
          })
        : await createConnectorProfile({
            connectorSlug: connector.slug,
            name: trimmedName,
            config,
            isDefault,
          });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存配置档案失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={editing ? `编辑 ${connector.name} 配置` : `新建 ${connector.name} 配置档案`}
      description="凭据仅保存在服务端，列表与详情接口不会回传明文。"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button size="sm" loading={busy} onClick={() => void submit()}>
            {editing ? '保存配置' : '创建配置档案'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="connector-profile-name" className="block text-[13px] font-medium">
            配置名称<span className="ml-0.5 text-destructive">*</span>
          </label>
          <input
            id="connector-profile-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如：生产环境 Nessus"
            className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          />
        </div>
        <SchemaFields
          schema={connector.configSchema}
          state={formState}
          onChange={(key, value) => setFormState((current) => ({ ...current, [key]: value }))}
          configuredSecrets={profile?.configuredSecrets ?? []}
          idPrefix={`profile-${connector.slug}`}
        />
        <div className="flex items-start gap-2.5">
          <input
            id="connector-profile-default"
            type="checkbox"
            checked={isDefault}
            onChange={(event) => setIsDefault(event.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
          />
          <label htmlFor="connector-profile-default" className="cursor-pointer text-[13px] font-medium">
            设为默认配置档案
          </label>
        </div>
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
