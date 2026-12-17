import { useState, type FormEvent, type ReactNode } from 'react';
import { Download, FileCode2, FileText, Link2, Link2Off, Pencil, Trash2 } from 'lucide-react';
import { ApiError, addPatchLink, saveReportLabels } from '../../lib/api';
import type { ArtifactFileDto, PatchLinkDto, ProductVersionDto, ProjectDetailDto, ScanRecordDto } from '../../lib/types';
import { formatBytes } from '../../lib/projects';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Dialog } from '../ui/dialog';
import { Input, Select } from '../ui/input';

interface Props {
  detail: ProjectDetailDto;
  version: ProductVersionDto;
  busy: boolean;
  refresh: () => Promise<void>;
  onOpen: (file: ArtifactFileDto) => void;
  onDownload: (file: ArtifactFileDto) => void;
  onDelete: (file: ArtifactFileDto) => void;
  onUnlink: (link: PatchLinkDto) => void;
}

interface DeliveryRow {
  report?: ArtifactFileDto;
  scan?: ScanRecordDto;
  date: string;
  tool: string;
  patches: { file: ArtifactFileDto; link?: PatchLinkDto }[];
}

function calendarDate(value?: string) {
  // Keep the calendar day written in the report, regardless of the viewer's timezone.
  const match = value?.trim().match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})(?:日|T|\s|$)/);
  if (!match) return '';
  const date = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) ? date : '';
}

function deliveryRows(detail: ProjectDetailDto, version: ProductVersionDto) {
  const scans = new Map(detail.scans.filter(s => s.versionId === version.id).map(s => [s.fileName, s]));
  // Historical job filenames only refer to the original project directory.
  const jobs = new Map(version.id === version.projectId
    ? detail.connectorJobs?.filter(job => job.projectId === version.projectId && job.reportFile)
      .map(job => [job.reportFile, job]) : []);
  const reports = new Map<string, DeliveryRow>();
  for (const report of detail.artifacts.reports) {
    if (report.versionId !== version.id) continue;
    const scan = scans.get(report.name);
    const job = jobs.get(report.name);
    reports.set(report.name, {
      report, scan, patches: [],
      date: scan?.scanDate || calendarDate(scan?.startedAt) || calendarDate(job?.startedAt)
        || calendarDate(scan?.finishedAt) || calendarDate(job?.finishedAt),
      tool: scan?.scanTool || job?.connectorSlug || '',
    });
  }
  const files = new Map(detail.artifacts.patches.filter(p => p.versionId === version.id).map(p => [p.name, p]));
  const linked = new Set<string>();
  for (const link of detail.patchLinks) {
    const row = reports.get(link.reportFile);
    const file = files.get(link.patchFile);
    if (!row || !file || link.versionId !== version.id) continue;
    row.patches.push({ file, link });
    linked.add(file.name);
  }
  const rows = [...reports.values()].sort((a, b) => b.date.localeCompare(a.date));
  for (const file of files.values()) {
    if (!linked.has(file.name)) rows.push({ date: '', tool: '', patches: [{ file }] });
  }
  return rows;
}

const columns = ['版本号', '扫描日期', '扫描工具', '漏扫报告', '系统补丁'];

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <td className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center px-4 py-1 text-[13px] [overflow-wrap:anywhere] @min-[780px]:table-cell @min-[780px]:px-3 @min-[780px]:py-3 @min-[960px]:px-4">
      <span className="text-xs text-muted-foreground @min-[780px]:hidden" aria-hidden>{label}</span>
      {children}
    </td>
  );
}

export function DeliveryList({ detail, version, busy, refresh, onOpen, onDownload, onDelete, onUnlink }: Props) {
  const rows = deliveryRows(detail, version);
  const { reports, patches } = detail.artifacts;
  const [dialog, setDialog] = useState<'link' | DeliveryRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const close = () => { setDialog(null); setError(''); };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dialog || saving) return;
    const data = new FormData(event.currentTarget);
    const field = (key: string) => String(data.get(key) ?? '');
    setSaving(true);
    try {
      if (dialog === 'link') {
        await addPatchLink(version.projectId, version.id, field('patch'), field('report'));
      } else if (dialog.scan) {
        await saveReportLabels(dialog.scan, field('date'), field('tool'));
      }
      close();
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const fileCell = (file: ArtifactFileDto, link?: PatchLinkDto) => (
    <div className="flex min-w-0 items-center gap-0.5 @max-[960px]:[&>button:not(:first-child)]:size-7" key={file.name}>
      <button type="button" className="mr-auto flex min-w-0 items-center gap-1.5 text-left text-primary hover:underline"
        title={`${file.name} · ${formatBytes(file.size)}`} onClick={() => onOpen(file)}>
        {file.kind === 'report' ? <FileText className="size-4 shrink-0" /> : <FileCode2 className="size-4 shrink-0" />}
        <span className="truncate">{file.name}</span>
      </button>
      <Button variant="ghost" size="iconSm" aria-label={`下载 ${file.name}`} title="下载" onClick={() => onDownload(file)}>
        <Download className="size-3.5" />
      </Button>
      {link && (
        <Button variant="ghost" size="iconSm" disabled={busy} title="解除关联" aria-label={`解除 ${link.reportFile} 与 ${file.name} 的关联`}
          onClick={() => onUnlink(link)}>
          <Link2Off className="size-3.5" />
        </Button>
      )}
      <Button variant="ghost" size="iconSm" disabled={busy} aria-label={`删除 ${file.name}`} title="删除文件"
        onClick={() => onDelete(file)} className="hover:text-destructive">
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );

  return (
    <Card className="@container overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[15px] font-semibold">扫描与交付</h2>
          <span className="text-xs text-muted-foreground">{reports.length} 份报告 · {patches.length} 个补丁</span>
        </div>
        {reports.length > 0 && patches.length > 0 && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setDialog('link')}>
            <Link2 className="size-3.5" />关联补丁
          </Button>
        )}
      </div>
      <table aria-label="扫描与交付清单" className="block w-full table-fixed border-collapse @min-[780px]:table">
        <thead className="sr-only bg-muted/70 text-left text-xs text-muted-foreground @min-[780px]:not-sr-only">
          <tr>
            {columns.map((label, index) => (
              <th key={label} scope="col" className="px-3 py-2.5 font-medium @min-[960px]:px-4"
                style={{ width: ['12%', '15%', '15%', '28%', '30%'][index] }}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="block @min-[780px]:table-row-group">
          {rows.length === 0 && (
            <tr className="block border-t border-border @min-[780px]:table-row">
              <td colSpan={5} className="block px-4 py-12 text-center @min-[780px]:table-cell">
                <p className="text-sm font-medium">当前版本暂无报告或补丁</p>
                <p className="mt-1 text-xs text-muted-foreground">DSH 通过 MCP 和 Skill 将文件写入当前版本的工作区后，返回此页即可查看。</p>
              </td>
            </tr>
          )}
          {rows.map(row => (
            <tr key={row.report ? 'report:' + row.report.name : 'patch:' + row.patches[0].file.name}
              className="block border-t border-border py-3 hover:bg-muted/25 @min-[780px]:table-row">
              <Cell label="版本号"><span className="font-medium">{version.number}</span></Cell>
              <Cell label="扫描日期"><span className="tabular-nums">{row.date || '—'}</span></Cell>
              <Cell label="扫描工具">
                <div className="flex items-center gap-1">
                  <span>{row.tool || '—'}</span>
                  {row.scan && (
                    <Button variant="ghost" size="iconSm" disabled={busy} title="编辑扫描日期和工具"
                      aria-label={`编辑扫描信息 ${row.scan.fileName}`} onClick={() => setDialog(row)}>
                      <Pencil className="size-3.5" />
                    </Button>
                  )}
                </div>
              </Cell>
              <Cell label="漏扫报告">{row.report ? fileCell(row.report) : '—'}</Cell>
              <Cell label="系统补丁">
                {row.patches.length ? <div className="space-y-1">{row.patches.map(({ file, link }) => fileCell(file, link))}</div> : '—'}
              </Cell>
            </tr>
          ))}
        </tbody>
      </table>

      <Dialog open={Boolean(dialog)} onClose={() => { if (!saving) close(); }}
        title={dialog === 'link' ? '关联补丁' : '编辑扫描信息'}
        description={dialog === 'link' ? `版本 ${version.number} · 一份报告可关联多个补丁。` : dialog?.scan?.fileName}
        footer={<>
          <Button variant="outline" size="sm" disabled={saving} onClick={close}>取消</Button>
          <Button size="sm" form="delivery-form" type="submit" loading={saving}>{dialog === 'link' ? '确认关联' : '保存'}</Button>
        </>}>
        <form id="delivery-form" className="grid gap-4 text-sm" onSubmit={save}>
          {dialog === 'link' ? (
            <>
              <label className="grid min-w-0 gap-1.5">漏扫报告
                <Select name="report" required defaultValue="">
                  <option value="">选择报告文件</option>
                  {reports.map(f => <option key={f.name} value={f.name}>{f.name}</option>)}
                </Select>
              </label>
              <label className="grid min-w-0 gap-1.5">系统补丁
                <Select name="patch" required defaultValue="">
                  <option value="">选择补丁文件</option>
                  {patches.map(f => <option key={f.name} value={f.name}>{f.name}</option>)}
                </Select>
              </label>
            </>
          ) : dialog && (
            <>
              <label className="grid gap-1.5">扫描日期<Input type="date" name="date" defaultValue={dialog.date} /></label>
              <label className="grid gap-1.5">扫描工具<Input name="tool" maxLength={80} defaultValue={dialog.tool} placeholder="填写报告中标注的工具名称" /></label>
              <p className="text-xs text-muted-foreground">留空时使用原始记录中的信息。</p>
            </>
          )}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </form>
      </Dialog>
    </Card>
  );
}
