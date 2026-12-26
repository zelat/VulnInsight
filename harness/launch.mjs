import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { config } from 'dotenv';

const root = resolve(import.meta.dirname, '..');
const env = {};
config({ path: [resolve(root, 'server/.env'), resolve(root, '.env')], processEnv: env, quiet: true });
const setting = key => process.env[key] ?? env[key];
const home = resolve(root, setting('DSH_WEB_HOME') || 'server/data/dsh-web');
const workspace = resolve(home, 'workspace');
const port = Number(setting('DSH_WEB_PORT') || 3080);
const dev = process.argv.includes('--dev');
const portal = dev ? 5173 : Number(setting('PORT') || 8787);
for (const value of [port, portal]) {
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Invalid port');
}

if (port === portal || port === Number(setting('PORT') || 8787)) {
  throw new Error('DSH_WEB_PORT must be distinct from the portal and API ports');
}
mkdirSync(home, { recursive: true, mode: 0o700 });
// The plugin is loaded only in the project profile, leaving web and sdk unchanged.
const overlay = resolve(home, 'profiles/vulnsight');
mkdirSync(overlay, { recursive: true, mode: 0o700 });
const manifest = resolve(overlay, 'package.json');
if (!existsSync(manifest)) {
  writeFileSync(manifest, JSON.stringify({
    name: 'dsh-profile-vulnsight', private: true,
    dependencies: { '@vulnsight/projects': 'file:./projects' },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
  }, null, 2) + '\n');
}
const skills = resolve(home, 'skills');
mkdirSync(skills, { recursive: true });
const patchSkill = resolve(skills, 'vuln-patch-mg.md');
if (!existsSync(patchSkill)) {
  symlinkSync(resolve(root, 'skills/vuln-patch-mg/SKILL.md'), patchSkill, 'file');
}
const userPatch = resolve(overlay, 'cordis.patch.yml');
if (!existsSync(userPatch)) writeFileSync(userPatch, '[]\n');
const plugin = resolve(overlay, 'projects');
const scope = resolve(overlay, 'node_modules/@vulnsight');
mkdirSync(scope, { recursive: true });
mkdirSync(plugin, { recursive: true });
if (!existsSync(resolve(scope, 'projects'))) symlinkSync(plugin, resolve(scope, 'projects'), 'junction');
mkdirSync(workspace, { recursive: true });
for (const file of ['index.js', 'workspaces.js', 'package.json']) {
  copyFileSync(resolve(import.meta.dirname, file), resolve(plugin, file));
}
const client = readFileSync(resolve(import.meta.dirname, 'client.js'), 'utf8');
writeFileSync(resolve(plugin, 'client.js'), client.replace('__PORTAL_PORT__', String(portal)));

const database = resolve(root, 'server', setting('DB_PATH') || 'data/vulnsight.db');
const api = 'http://127.0.0.1:' + Number(setting('PORT') || 8787);
const deadline = Date.now() + 30000;
while (true) {
  try {
    const response = await fetch(api + '/api/health', { signal: AbortSignal.timeout(1000) });
    if (response.ok && existsSync(database)) break;
  } catch { /* API is still starting. */ }
  if (Date.now() > deadline) throw new Error('VulnInsight API or session database unavailable');
  await delay(250);
}
const childEnv = {
  ...process.env, DSH_HOME: home,
  NESSUS_MCP_URL: setting('NESSUS_MCP_URL') || 'http://127.0.0.1:' + (setting('NESSUS_MCP_PORT') || '8791') + '/mcp', VI_PORTAL_DB: database,
  VI_CONTEXT_MODULE: pathToFileURL(resolve(root, dev ? 'server/src/project-context.ts' : 'server/dist/project-context.js')).href,
  VI_CONTEXT_LOADER: dev ? import.meta.resolve('tsx/esm/api') : '',
  VI_WORKSPACE_ROOT: resolve(root, 'server', setting('WORKSPACE_ROOT')?.trim() || 'data/workspaces'),
  DSH_WEB_PORT: String(port),
};
const portalOrigin = setting('VI_PORTAL_ORIGIN')?.trim();
if (portalOrigin) childEnv.VI_PORTAL_ORIGIN = portalOrigin;
const trustedHosts = [...new Set([
  ...(setting('DSH_TRUSTED_HOSTS') || '').split(/[\s,]+/).filter(Boolean),
  ...(portalOrigin ? [new URL(portalOrigin).hostname] : []),
])];
for (const key of ['DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL']) {
  if (setting(key)) childEnv[key] = setting(key);
}
const autoMcp = (setting('NESSUS_MCP_AUTO_REGISTER') || 'false').trim().toLowerCase();
const autoRegisterNessusMcp = ['1', 'true', 'yes', 'on'].includes(autoMcp);
const patches = [resolve(import.meta.dirname, 'cordis.patch.yml')];
if (autoRegisterNessusMcp) patches.push(resolve(import.meta.dirname, 'nessus-mcp.patch.yml'));
const child = spawn(process.execPath, [
  resolve(root, 'node_modules/@deepseek-ai/dsh/lib/bin.js'),
  'vulnsight', ...patches.flatMap(patch => ['--patch', patch]),
  '--host', '127.0.0.1', '--port', String(port), '--no-open',
  ...(trustedHosts.length ? ['--trusted-host', ...trustedHosts] : []),
], { cwd: workspace, env: childEnv, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
