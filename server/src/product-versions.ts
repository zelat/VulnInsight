import { randomUUID } from 'node:crypto';
import type { Store } from './db.js';
import { normalizePipelineStage } from './types.js';
import type { ProductVersionDto, ProjectRow } from './types.js';
import { ensureProjectWorkspace, listArtifacts, WorkspaceError } from './workspace.js';

export function projectVersions(store: Store, root: string, project: ProjectRow) {
  const versions = store.listProductVersions(project.id);
  if (versions.some(v => v.id === project.id)) return versions;
  // A pre-upgrade workspace may contain files without a database record.
  const files = listArtifacts(root, project.id);
  if (!files.reports.length && !files.patches.length) return versions;
  let number = '历史未标记';
  for (let n = 2; versions.some(v => v.number === number); n++) number = `历史未标记-${n}`;
  const legacy: ProductVersionDto = {
    id: project.id, projectId: project.id, number, description: '原项目工作区中的未标记文件',
    createdAt: project.created_at, updatedAt: project.updated_at,
    pipelineStage: versions.length ? 'vuln_scan' : normalizePipelineStage(project.pipeline_stage) ?? 'vuln_scan',
    stageUpdatedAt: versions.length ? project.created_at : project.stage_updated_at || project.updated_at,
  };
  store.transaction(() => store.saveProductVersion(legacy));
  return store.listProductVersions(project.id);
}

export function resolveVersion(versions: ProductVersionDto[], id: unknown, required = true) {
  if (id !== undefined) {
    const match = versions.find(v => v.id === id);
    if (!match) throw new WorkspaceError('该项目下不存在此版本', 404);
    return match.id;
  }
  if (required && versions.length !== 1) {
    throw new WorkspaceError(versions.length ? '请指定项目版本' : '请先新建版本');
  }
  return versions[0]?.id ?? null;
}

export function syncLegacyVersionNumber(
  store: Store, root: string, project: ProjectRow, number: string, now: string,
) {
  const versions = projectVersions(store, root, project);
  const legacy = versions.find(v => v.id === project.id);
  if (!legacy || !number || legacy.number === number) return;
  if (versions.some(v => v.id !== legacy.id && v.number.toLowerCase() === number.toLowerCase())) {
    throw new WorkspaceError('项目中已存在该版本号', 409);
  }
  store.transaction(() => store.saveProductVersion({ ...legacy, number, updatedAt: now }));
}

export function writeProductVersion(
  store: Store, root: string, project: ProjectRow, action: 'create' | 'update' | 'delete',
  body: Record<string, unknown>, now: string,
) {
  const versions = projectVersions(store, root, project);
  const current = action === 'create' ? undefined : versions.find(v => v.id === body.versionId);
  if (action !== 'create' && !current) throw new WorkspaceError('该项目下不存在此版本', 404);
  if (action === 'delete' && current) {
    const files = listArtifacts(root, project.id, current.id);
    if (files.reports.length || files.patches.length || store.listScans(project.id, current.id).length ||
        store.listPatchLinks(project.id, current.id).length ||
        store.listVersions(project.id).some(v => v.productVersionId === current.id)) {
      throw new WorkspaceError('此版本已有记录或交付产物，无法删除', 409);
    }
    store.transaction(() => store.deleteProductVersion(project.id, current.id, now));
    return { ok: true };
  }

  const number = typeof body.number === 'string' ? body.number.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : current?.description ?? '';
  if (!number || number.length > 50 || /[\x00-\x1f\x7f]/.test(number)) {
    throw new WorkspaceError('请填写 1 至 50 个字符的版本号');
  }
  if (description.length > 1000) throw new WorkspaceError('版本说明不能超过 1000 个字符');
  if (versions.some(v => v.id !== current?.id && v.number.toLowerCase() === number.toLowerCase())) {
    throw new WorkspaceError('项目中已存在该版本号', 409);
  }
  const version: ProductVersionDto = { id: current?.id ?? randomUUID(), projectId: project.id, number, description,
    createdAt: current?.createdAt ?? now, updatedAt: now,
    pipelineStage: current?.pipelineStage ?? 'vuln_scan', stageUpdatedAt: current?.stageUpdatedAt ?? now };
  if (!current) ensureProjectWorkspace(root, project.id, version.id);
  store.transaction(() => store.saveProductVersion(version));
  return { version };
}
