import { McpServerDialog } from '../components/ai/mcp-server-dialog';
import { useEffect, useState } from 'react';
import { Blocks, BookOpen, Plug, Plus, RefreshCw } from 'lucide-react';
import { fetchHarnessSettings, updateHarnessSettings, type HarnessEntry, type HarnessSettings } from '../lib/api';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Dialog } from '../components/ui/dialog';
import { Input, Textarea } from '../components/ui/input';

const tabs = [
  { id: 'mcp', label: 'MCP 服务', icon: Plug, hint: '支持无需鉴权的 Streamable HTTP 服务。仅添加可信地址，启用状态表示配置意图，未检测连通性。' },
  { id: 'skills', label: 'Skill 技能', icon: BookOpen, hint: '管理此页面创建的共享技能。Harness 会根据说明选择技能，技能名自动添加 vi- 前缀。' },
  { id: 'plugins', label: '插件', icon: Blocks, hint: '管理 SDK 已安装的可选插件。核心组件保持原有配置。' },
] as const;
const labels: Record<string, string> = {
  'skill-office': '办公文档技能',
  'tool-document': '文档处理工具',
  'creation-recommendations': '创作建议',
  'plugin-recommendations': '插件推荐',
};

export function HarnessPage() {
  const [tab, setTab] = useState<(typeof tabs)[number]>(tabs[0]);
  const [settings, setSettings] = useState<HarnessSettings>();
  const [editor, setEditor] = useState<{ draft: HarnessEntry; editing: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const kind = tab.id;
  const draft = editor?.draft;

  async function load() {
    setBusy(true);
    setNotice('');
    setError('');
    try { setSettings(await fetchHarnessSettings()); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);

  async function save(entry: HarnessEntry, remove = false) {
    if (!settings || busy) return;
    if (remove && !window.confirm('确定删除「' + entry.name + '」？此操作无法撤销。')) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setSettings(await updateHarnessSettings({ ...entry, revision: settings.revision, kind, remove }));
      setEditor(undefined);
      setNotice('配置已保存，下一轮项目对话将加载新配置。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  function edit(entry?: HarnessEntry) {
    setError('');
    setNotice('');
    setEditor({ editing: !!entry, draft: entry ?? { name: '', enabled: true } });
  }
  function field(key: keyof HarnessEntry) {
    return (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (editor) setEditor({ ...editor, draft: { ...editor.draft, [key]: event.target.value } });
    };
  }
  function close() {
    if (!busy) { setEditor(undefined); setError(''); }
  }

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">DeepSeek Harness 配置</h1>
          <p className="mt-1 text-xs text-muted-foreground">所有项目共用此配置。保存会等待当前对话结束。</p>
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
          <RefreshCw className="size-4" />刷新
        </Button>
      </header>
      {settings && (
        <Card className="flex flex-wrap gap-x-10 gap-y-2 p-4 text-sm">
          {['配置档案', '服务商', '模型'].map((label, i) => (
            <div key={label}><span className="mr-3 text-xs text-muted-foreground">{label}</span>
              <code>{[settings.profile, settings.provider, settings.model][i]}</code>
            </div>
          ))}
        </Card>
      )}
      {error && !editor && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
      {busy && !settings && <p role="status">正在读取配置…</p>}
      {settings && (
        <Card>
          <div className="grid grid-cols-3 gap-1 border-b border-border p-1">
            {tabs.map(item => (
              <Button key={item.id} variant={item === tab ? 'secondary' : 'ghost'}
                disabled={busy} aria-pressed={item === tab}
                onClick={() => { setTab(item); setNotice(''); setError(''); }}>
                <item.icon className="hidden size-4 sm:block" />{item.label}
                <span className="hidden text-xs text-muted-foreground sm:inline">{settings[item.id].length}</span>
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-xs leading-5 text-muted-foreground">{tab.hint}</p>
            {kind !== 'plugins' && <Button size="sm" disabled={busy} onClick={() => edit()}>
              <Plus className="size-4" />{kind === 'mcp' ? '添加 MCP 服务器' : '新增' + tab.label}
            </Button>}
          </div>
          {!settings[kind].length && <div className="mx-4 mb-4 rounded-lg border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
            暂无{tab.label}
          </div>}
          {settings[kind].map(item => (
            <div key={item.name} className="flex flex-wrap items-center gap-3 border-t border-border p-4">
              <div className="min-w-0 flex-1 basis-48 break-words">
                <div className="text-sm font-medium">{kind === 'plugins' ? labels[item.name] : kind === 'skills' ? 'vi-' + item.name : item.name}</div>
                <div className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {item.external ? '外部配置 · 只读 · 敏感字段已隐藏' : item.url ? new URL(item.url).origin : item.description || item.name}
                  {kind === 'mcp' && item.features?.map(feature => (
                    <Badge key={feature} className="ml-2">{feature}</Badge>
                  ))}
                </div>
              </div>
              {kind !== 'skills' && <span className={item.enabled ? 'text-xs text-primary' : 'text-xs text-muted-foreground'}>
                {item.enabled ? '已启用' : '已停用'}
              </span>}
              {!item.external && <div className="flex items-center gap-1">
                {kind !== 'skills' && <Button size="sm" variant="outline" disabled={busy}
                  onClick={() => void save({ ...item, enabled: !item.enabled })}>{item.enabled ? '停用' : '启用'}</Button>}
                {kind !== 'plugins' && <>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit(item)}>编辑</Button>
                  <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => void save(item, true)}>删除</Button>
                </>}
              </div>}
            </div>
          ))}
        </Card>
      )}
      {kind === 'mcp' && settings && (
        <Card className="p-4">
          <details>
            <summary className="cursor-pointer text-sm font-medium">MCP 变更记录（最近 30 条）</summary>
            <p className="mt-2 text-xs text-muted-foreground">仅记录通过本页面接口保存的变更，不记录 URL、请求头或命令内容。</p>
            {!settings.changes.length && <p className="mt-3 text-sm">暂无记录</p>}
            <ol className="mt-2 divide-y divide-border">
              {settings.changes.map(change => (
                <li key={change.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <Badge>{change.action}</Badge>
                  <span className="break-all font-medium">{change.name}</span>
                  <span className="text-xs text-muted-foreground">操作人 {change.actor}</span>
                  <time className="ml-auto text-xs text-muted-foreground" dateTime={change.recordedAt}>
                    {new Date(change.recordedAt).toLocaleString()}
                  </time>
                </li>
              ))}
            </ol>
          </details>
        </Card>
      )}
      {editor && draft && kind === 'mcp' && settings && (
        <McpServerDialog initial={draft} editing={editor.editing} servers={settings.mcp}
          busy={busy} error={error} onClose={close} onSave={entry => void save(entry)} />
      )}
      {editor && draft && kind === 'skills' && <Dialog open onClose={close} title={(editor.editing ? '编辑' : '新增') + tab.label}>
        <form className="space-y-4 text-sm" onSubmit={event => {
          event.preventDefault();
          if (!editor.editing && settings?.[kind].some(x => x.name === draft.name)) {
            setError('名称已存在，请换一个名称。');
            return;
          }
          void save(draft);
        }}>
          <label className="block space-y-1">名称
            <Input required disabled={editor.editing || busy} pattern="[a-z][a-z0-9\-]{0,47}" placeholder="小写字母开头，可含数字和短横线"
              value={draft.name} onChange={field('name')} />
          </label>
          <label className="block space-y-1">技能说明
            <Input required disabled={busy} maxLength={300} value={draft.description ?? ''} onChange={field('description')} placeholder="说明何时使用此技能" />
          </label>
          <label className="block space-y-1">技能指令（Markdown）
            <Textarea required disabled={busy} rows={9} maxLength={32000} value={draft.body ?? ''} onChange={field('body')} />
          </label>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
            <Button type="submit" loading={busy}>保存</Button>
          </div>
        </form>
      </Dialog>}
    </div>
  );
}
