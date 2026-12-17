import { useState, type FormEvent } from 'react';
import { Check, Pencil, Tags, Trash2 } from 'lucide-react';
import { ApiError, saveProductVersion } from '../../lib/api';
import type { ProductVersionDto } from '../../lib/types';
import { cn, formatDateTime } from '../../lib/utils';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Input, Textarea } from '../ui/input';

export interface ProductVersionsProps {
  versions: ProductVersionDto[];
  selectedId: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onEdit: (version: ProductVersionDto) => void;
  onDelete: (version: ProductVersionDto) => void;
}

export function ProductVersions({ versions, selectedId, busy, onSelect, onEdit, onDelete }: ProductVersionsProps) {
  if (!versions.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center">
        <Tags className="size-6 text-muted-foreground/70" aria-hidden />
        <p className="text-sm font-medium">暂无产品版本</p>
        <p className="text-xs text-muted-foreground">点击上方「新建版本」，按版本管理扫描记录和交付产物。</p>
      </div>
    );
  }

  return (
    <ul aria-label="项目版本" className="mt-3 max-h-60 space-y-2 overflow-y-auto">
      {versions.map(version => {
        const selected = version.id === selectedId;
        return (
          <li key={version.id} aria-current={selected || undefined} className={cn(
            'rounded-lg border px-3 py-2',
            selected ? 'border-primary/25 bg-primary/5' : 'border-border',
          )}>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{version.number}</h3>
                {selected && (
                  <span className="inline-flex items-center gap-1 text-xs text-primary">
                    <Check className="size-3.5" />当前版本
                  </span>
                )}
              </div>
              <div className="ml-auto flex items-center gap-0.5">
                {!selected && (
                  <button type="button" disabled={busy} onClick={() => onSelect(version.id)}
                    className="h-8 px-1 text-xs font-medium text-primary hover:underline disabled:opacity-50">
                    切换版本
                  </button>
                )}
                <Button size="iconSm" variant="ghost" disabled={busy} onClick={() => onEdit(version)}
                  aria-label={`编辑版本 ${version.number}`} title="编辑版本">
                  <Pencil className="size-3.5" />
                </Button>
                <Button size="iconSm" variant="ghost" disabled={busy} aria-label={`删除版本 ${version.number}`}
                  title="删除空版本" onClick={() => onDelete(version)} className="hover:text-destructive">
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
            {version.description && <p className="mb-1 whitespace-pre-wrap text-[13px]">{version.description}</p>}
            <p className="text-xs tabular-nums text-muted-foreground">
              创建于 {formatDateTime(version.createdAt)}
              {version.updatedAt !== version.createdAt && <> · 更新于 {formatDateTime(version.updatedAt)}</>}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function ProductVersionDialog({ projectId, version, onClose, onSaved }: {
  projectId: string;
  version?: ProductVersionDto;
  onClose: () => void;
  onSaved: (version: ProductVersionDto) => void;
}) {
  const [number, setNumber] = useState(version?.number ?? '');
  const [description, setDescription] = useState(version?.description ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!number.trim() || busy) return;
    setBusy(true);
    try {
      onSaved(await saveProductVersion(projectId, number.trim(), description.trim(), version?.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存版本失败');
      setBusy(false);
    }
  };

  return (
    <Dialog open title={version ? '编辑版本' : '新建版本'} className="max-w-md"
      description={version ? '修改版本号后，已有记录和文件仍归属此版本。' : '创建后自动切换至新版本，已有版本的文件会保留在原处。'}
      onClose={() => { if (!busy) onClose(); }}
      footer={<>
        <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
        <Button size="sm" type="submit" form="version-form" disabled={!number.trim()} loading={busy}>
          {version ? '保存修改' : '创建版本'}
        </Button>
      </>}>
      <form id="version-form" className="space-y-4 text-sm" onSubmit={submit}>
        <label className="block space-y-1.5">
          <span>版本号</span>
          <Input autoFocus required maxLength={50} placeholder="例如 v1.0.0" value={number}
            onChange={e => { setNumber(e.target.value); setError(''); }} />
        </label>
        <label className="block space-y-1.5">
          <span>版本说明（可选）</span>
          <Textarea rows={4} maxLength={1000} placeholder="本次变更内容、交付范围等" value={description}
            onChange={e => setDescription(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}
