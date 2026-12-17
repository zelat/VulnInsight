import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isSeq, parseDocument } from 'yaml';
import type { AiConfig } from './ai.js';

const plugins = ['skill-office', 'tool-document', 'creation-recommendations', 'plugin-recommendations'];
const validName = /^[a-z][a-z0-9-]{0,47}$/;
const serverName = /^[A-Za-z0-9_-]{1,32}$/;
const serverKey = (name: string) => name.toLowerCase().replaceAll('-', '_');
export class SettingsError extends Error {}
function check(ok: unknown, message = '配置格式不正确'): asserts ok {
  if (!ok) throw new SettingsError(message);
}

function write(path: string, text: string) {
  const temp = path + '.' + randomUUID();
  writeFileSync(temp, text, { flag: 'wx', mode: 0o600 });
  renameSync(temp, path);
}

function publicUrl(value: unknown) {
  check(typeof value === 'string' && value.length <= 2048 && URL.canParse(value), '请输入有效的 HTTPS 地址');
  const url = new URL(value);
  check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
    !value.includes('$'), '仅支持无凭据、无查询参数的 HTTPS 地址');
  return url.href;
}

export function harnessSettings(config: AiConfig, change?: unknown) {
  const { dshHome, profile, provider, model } = config;
  check(dshHome && profile === 'sdk', '请先配置 DSH_HOME 并使用 sdk 配置档案');
  const patch = join(dshHome, 'profiles', profile, 'cordis.patch.yml');
  check(existsSync(patch) && lstatSync(patch).isFile(), '未找到 SDK 配置文件，请先初始化 Harness');
  const source = readFileSync(patch, 'utf8');
  const doc = parseDocument(source);
  check(!doc.errors.length && isSeq(doc.contents), '配置文件无法解析，请检查 cordis.patch.yml');
  const rows = doc.toJS();
  const index = (id: string) => rows.findLastIndex((row: {id?: string}) => row?.id === id);
  const mi = index('mcp-manager');
  const servers = rows[mi]?.config?.servers ?? {};
  check(typeof servers === 'object' && !Array.isArray(servers));
  const mcp = Object.entries(servers).map(([name, entry]) => {
    const item = entry as Record<string, unknown>;
    let url = '';
    // External entries can carry private headers or command arguments. Never serialize them.
    if (item?.transport === 'streamable-http' && (serverName.test(name) || validName.test(name)) &&
        Object.keys(item).every(k => ['transport','enabled','url'].includes(k))) {
      try { url = publicUrl(item.url); } catch { /* external configuration */ }
    }
    const features: string[] = [];
    if (item?.transport === 'stdio') features.push('本地命令');
    if (item?.transport === 'streamable-http') features.push('Streamable HTTP');
    if (item?.oauth) features.push('OAuth');
    if (item?.headers && typeof item.headers === 'object') {
      const headers = Object.entries(item.headers);
      if (headers.some(([key, value]) => key.toLowerCase() === 'authorization' &&
        typeof value === 'string' && /^Bearer /i.test(value))) features.push('Bearer 令牌');
      if (headers.length) features.push('请求头');
    }
    return { name, url, features, enabled: item?.enabled !== false, external: !url };
  });
  const dir = join(dshHome, 'skills');
  if (existsSync(dir)) check(lstatSync(dir).isDirectory());
  const hash = createHash('sha256').update(source);
  const skills = (existsSync(dir) ? readdirSync(dir).sort() : []).flatMap(file => {
    const match = /^vi-([a-z][a-z0-9-]{0,47})\.md$/.exec(file);
    if (!match) return [];
    const path = join(dir, file);
    check(lstatSync(path).isFile());
    const raw = readFileSync(path, 'utf8');
    hash.update(file).update(raw);
    const parts = /^---\nname: vi-[a-z0-9-]+\ndescription: ("[^\n]*")\n---\n([\s\S]*)$/.exec(raw);
    if (!parts) return [];
    return [{ name: match[1], description: JSON.parse(parts[1]) as string, body: parts[2] }];
  });
  const revision = hash.digest('hex');
  const extensions = plugins.map(name => ({ name, enabled: !rows[index(name)]?.disabled }));
  if (change === undefined) return { profile, provider, model, revision, mcp, skills, plugins: extensions };

  check(change && typeof change === 'object');
  const { kind, name, enabled, remove, description, body, url, revision: previous } = change as Record<string, unknown>;
  check(previous === revision, '配置已变更，请刷新后重试');
  check(typeof name === 'string', '名称不可用');
  if (kind === 'mcp') {
    // Existing entries may use the previous 48-character limit.
    check(serverName.test(name) || (Object.hasOwn(servers, name) && validName.test(name)),
      '名称限 1 至 32 个字母、数字、短横线或下划线');
    if (!Object.hasOwn(servers, name)) {
      check(!['__proto__', 'prototype', 'constructor', '__jsExpr'].includes(name), '名称不可用');
      check(!mcp.some(item => serverKey(item.name) === serverKey(name)), '服务器名称重复');
    }
  } else {
    check(validName.test(name) && name !== 'constructor', '名称需以小写字母开头，最多 48 位，仅允许小写字母、数字和短横线');
  }
  if (kind === 'skills') {
    const path = join(dir, 'vi-' + name + '.md');
    check(!existsSync(path) || skills.some(s => s.name === name), '该名称已被其他技能使用');
    if (remove === true) {
      check(skills.some(s => s.name === name));
      unlinkSync(path);
    } else {
      check(typeof description === 'string' && description.trim() && description.length <= 300 &&
        typeof body === 'string' && body.trim() && body.length <= 32000, '请填写技能说明和指令，最多 300 和 32000 字');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      write(path, '---\nname: vi-' + name + '\ndescription: ' + JSON.stringify(description.trim()) + '\n---\n' + body);
    }
  } else {
    if (kind === 'plugins') {
      check(plugins.includes(name) && typeof enabled === 'boolean');
      const i = index(name);
      if (i < 0) doc.add(doc.createNode({ id: name, disabled: !enabled }));
      else doc.setIn([i, 'disabled'], !enabled);
    } else {
      check(kind === 'mcp' && !mcp.some(x => x.name === name && x.external), '外部配置请在原文件中管理');
      if (remove === true) {
        check(Object.hasOwn(servers, name));
        doc.deleteIn([mi, 'config', 'servers', name]);
      } else {
        check(typeof enabled === 'boolean');
        const entry = { transport: 'streamable-http', url: publicUrl(url), enabled };
        if (mi < 0) doc.add(doc.createNode({ id: 'mcp-manager', config: { servers: { [name]: entry } } }));
        else doc.setIn([mi, 'config', 'servers', name], doc.createNode(entry));
      }
    }
    write(patch, doc.toString());
  }
  return { saved: true };
}
