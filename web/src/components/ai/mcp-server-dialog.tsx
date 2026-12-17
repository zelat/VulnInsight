import { useState } from 'react';
import type { HarnessEntry } from '../../lib/api';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Input } from '../ui/input';

interface Props {
  initial: HarnessEntry;
  editing: boolean;
  servers: HarnessEntry[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (draft: HarnessEntry) => void;
}

function Options({ label, options, selected }: { label: string; options: string[]; selected: string }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="font-medium">{label}</legend>
      <div className="flex rounded-lg bg-muted p-1">
        {options.map(option => (
          <label key={option} className={option === selected
            ? 'flex-1 rounded-md bg-card py-1.5 text-center font-medium shadow-sm'
            : 'flex-1 cursor-not-allowed py-1.5 text-center text-muted-foreground'}>
            <input type="radio" name={label} className="sr-only" checked={option === selected}
              disabled={option !== selected} readOnly />
            {option}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const key = (name: string) => name.toLowerCase().replaceAll('-', '_');

export function McpServerDialog({ initial, editing, servers, busy, error, onClose, onSave }: Props) {
  const [name, setName] = useState(initial.name);
  const [url, setUrl] = useState(initial.url ?? '');
  const [enabled, setEnabled] = useState(initial.enabled ?? true);
  const [submitted, setSubmitted] = useState(false);
  const problems: string[] = [];
  if (!editing) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(name) || ['__proto__', 'prototype', 'constructor', '__jsExpr'].includes(name)) {
      problems.push('请使用 1 至 32 个字母、数字、短横线或下划线，避开保留名称。');
    } else if (servers.some(server => key(server.name) === key(name))) {
      problems.push('服务器名称重复。大小写、短横线与下划线的差异会被忽略。');
    }
  }
  try {
    const address = new URL(url);
    if (address.protocol !== 'https:' || address.username || address.password ||
        address.search || address.hash || url.includes('$') || url.length > 2048) {
      problems.push('仅支持 HTTPS 地址，请移除凭据、查询参数和片段。');
    }
  } catch {
    problems.push('请填写完整的 HTTPS 地址。');
  }

  return (
    <Dialog open onClose={onClose} title={editing ? '编辑 ' + initial.name : '添加 MCP 服务器'}
      description="配置将应用于所有项目。仅添加你信任的服务器。"
      footer={<>
        <Button variant="outline" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="submit" form="mcp-server" loading={busy}>保存</Button>
      </>}>
      <form id="mcp-server" noValidate className="space-y-4 text-sm" onSubmit={event => {
        event.preventDefault();
        setSubmitted(true);
        if (!busy && !problems.length) onSave({ name, url: url.trim(), enabled });
      }}>
        <label className="block space-y-1.5 font-medium">名称
          <Input required autoFocus={!editing} disabled={editing || busy} value={name}
            placeholder="服务器名称" onChange={event => setName(event.target.value)} />
        </label>
        <Options label="连接方式" options={['本地命令', 'URL']} selected="URL" />
        <label className="block space-y-1.5 font-medium">URL
          <Input required autoFocus={editing} disabled={busy} type="url" value={url}
            placeholder="https://" onChange={event => setUrl(event.target.value)} />
        </label>
        <Options label="认证" options={['无', 'Bearer 令牌', 'OAuth']} selected="无" />
        <p className="text-xs leading-5 text-muted-foreground">
          当前仅支持免认证的 HTTPS（Streamable HTTP）。本地命令、令牌、OAuth 和自定义请求头暂不可用。
        </p>
        <label className="flex items-center gap-2 border-t border-border pt-3">
          <input type="checkbox" checked={enabled} disabled={busy} onChange={event => setEnabled(event.target.checked)} />
          启用服务器
        </label>
        {submitted && problems.length > 0 ? (
          <ul role="alert" className="space-y-1 text-xs text-destructive">
            {problems.map(problem => <li key={problem}>{problem}</li>)}
          </ul>
        ) : error && <p role="alert" className="text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}
