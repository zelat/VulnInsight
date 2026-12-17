import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AiService, loadAiConfig } from '../src/ai.js';

test('SDK settings persist, reject stale edits and preserve external rows', async t => {
  const dshHome = mkdtempSync(join(tmpdir(), 'vi-settings-'));
  t.after(() => rmSync(dshHome, { recursive: true, force: true }));
  const profile = join(dshHome, 'profiles/sdk');
  mkdirSync(profile, { recursive: true });
  const path = join(profile, 'cordis.patch.yml');
  writeFileSync(path, '# preserved\n[]\n');
  const ai = new AiService(() => ({ ...loadAiConfig(), dshHome, profile: 'sdk' }));
  const initial = ai.settings();
  const service = { name: 'docs', kind: 'mcp', enabled: false, url: 'https://example.com/mcp' };
  const update = (entry: object) => ai.updateSettings({ ...entry, revision: ai.settings().revision });
  await update(service);
  await update({ ...service, name: 'Docs_2' });
  await assert.rejects(update({ ...service, name: 'docs-2' }), /重复/);
  await assert.rejects(update({ ...service, name: 'a'.repeat(33) }));
  await update({ ...service, name: 'Docs_2', remove: true });
  assert.equal(ai.settings().mcp[0].url, service.url);
  await assert.rejects(ai.updateSettings({ ...service, revision: initial.revision }), /刷新/);
  await update({ ...service, enabled: true });
  assert.equal(ai.settings().mcp[0].enabled, true);
  await assert.rejects(update({ ...service, url: 'https://example.com/?token=value' }));
  await update({ name: 'tool-document', kind: 'plugins', enabled: false });
  assert.equal(ai.settings().plugins.find(p => p.name === 'tool-document')?.enabled, false);
  await update({ ...service, remove: true });
  assert.equal(ai.settings().mcp.length, 0);
  assert.match(readFileSync(path, 'utf8'), /preserved/);
  const skill = { kind: 'skills', name: 'summary', description: '摘要', body: '生成简短摘要' };
  await update(skill);
  assert.equal(ai.settings().skills[0].body, skill.body);
  await update({ ...skill, body: '生成中文摘要' });
  assert.equal(ai.settings().skills[0].body, '生成中文摘要');
  await assert.rejects(update({ ...skill, name: '../other' }));
  await update({ ...skill, remove: true });
  assert.equal(ai.settings().skills.length, 0);
  writeFileSync(path, '- id: mcp-manager\n  config:\n    servers:\n      docs: { transport: stdio, command: private-command }\n');
  assert.doesNotMatch(JSON.stringify(ai.settings()), /private-command/);
  await assert.rejects(update(service));
  const legacy = 'a'.repeat(40);
  writeFileSync(path, '- id: mcp-manager\n  config:\n    servers:\n      ' + legacy +
    ': { transport: streamable-http, url: https://example.com/mcp }\n');
  await update({ ...service, name: legacy, enabled: false });
  assert.equal(ai.settings().mcp[0].enabled, false);
});

test('MCP inventory returns only feature labels for external configuration', t => {
  const dshHome = mkdtempSync(join(tmpdir(), 'vi-privacy-'));
  t.after(() => rmSync(dshHome, { recursive: true, force: true }));
  const profile = join(dshHome, 'profiles/sdk');
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'cordis.patch.yml'), JSON.stringify([{
    id: 'mcp-manager', config: { servers: {
      sample: { headers: { Authorization: 'Bearer private-value', 'private-header': 'private-content' } },
    } },
  }]));
  const result = new AiService(() => ({ ...loadAiConfig(), dshHome, profile: 'sdk' })).settings();
  assert.equal(result.mcp?.[0].external, true);
  assert.deepEqual(result.mcp?.[0].features, ['Bearer 令牌', '请求头']);
  assert.doesNotMatch(JSON.stringify(result), /private-/);
});

test('MCP change history lists the latest 30 changes first', async t => {
  const { Store } = await import('../src/db.js');
  const store = new Store(':memory:');
  t.after(() => store.close());
  for (let i = 0; i < 35; i++) store.recordMcpChange('admin', 'item' + i, '添加', new Date().toISOString());
  const changes = store.recentMcpChanges();
  assert.equal(changes.length, 30);
  assert.equal(changes[0].name, 'item34');
  assert.equal(changes[29].name, 'item5');
});
