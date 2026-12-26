import { projectWorkspaceSync } from './workspaces.js';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// Load the same snapshot builder as the portal. Scope the TypeScript loader
// to this import in development so it does not affect other DSH plugins.
const { createWorkbenchContext } = process.env.VI_CONTEXT_LOADER
  ? await (await import(process.env.VI_CONTEXT_LOADER)).tsImport(process.env.VI_CONTEXT_MODULE, import.meta.url)
  : await import(process.env.VI_CONTEXT_MODULE);

export const inject = ['connection', 'connection.authentication', 'webServer'];

// Only the portal issues these opaque, HttpOnly session cookies. The Web host
// has read-only access to the session registry and receives no portal login password.
export function apply(ctx) {
  const db = new DatabaseSync(process.env.VI_PORTAL_DB, { readOnly: true });
  const projectContext = createWorkbenchContext(db, process.env.VI_WORKSPACE_ROOT);
  ctx.inject(['systemPrompt', 'workingDirectory', 'workspaceRegistry'], scope => {
    return scope.systemPrompt.context({
      name: 'vulninsight:project',
      order: 105,
      interpolate: false,
      text({ agent, session = agent?.session }) {
        if (!session || scope.workingDirectory.environment(session)) return '';
        const cwd = scope.workingDirectory.get(session);
        const workspace = scope.workspaceRegistry.list().find(item => item.path === cwd);
        if (!workspace?.sessionIds.includes(session.id)) return '';
        try {
          const snapshot = projectContext(cwd, session.id);
          if (!snapshot) return '';
          return '处理漏洞流程时请读取并遵循 vuln-patch-mg skill（workspace.patchSkillDir/SKILL.md），严格按当前版本资料、目标和进度执行。\n' + snapshot;
        } catch {
          scope.logger.warn('Project context temporarily unavailable');
          return 'VulnInsight 当前项目资料暂时不可用，请勿沿用旧快照。';
        }
      },
    });
  });
  const portalOrigin = process.env.VI_PORTAL_ORIGIN?.trim().replace(/\/$/, '');
  const portalPort = Number(process.env.PORT || 8787);
  function loginLocation(request) {
    if (portalOrigin) return portalOrigin + '/?workbench=1';
    const host = request.headers.host || '';
    const hostname = host.replace(/:\d+$/, '') || '127.0.0.1';
    return `http://${hostname}:${portalPort}/?workbench=1`;
  }
  const lookup = db.prepare(`
    SELECT s.user_id, u.is_admin FROM portal_sessions s JOIN portal_users u ON u.id = s.user_id
    WHERE s.workbench_hash = ? AND s.expires_at > ?
  `);
  const peers = new Map();
  function valid(hash) {
    return Boolean(lookup.get(hash, Date.now()));
  }
  function session(request) {
    const cookie = request.headers.cookie?.match(/(?:^|;\s*)vi_workbench=([a-f0-9]{64})(?:;|$)/);
    if (!cookie) return;
    const hash = createHash('sha256').update(cookie[1]).digest('hex');
    if (valid(hash)) return hash;
  }
  ctx.connection.authentication.register({
    authenticate(request) {
      const hash = session(request);
      if (!hash) return;
      const current = peers.get(hash);
      if (current && !current.signal.aborted) return current;
      const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } });
      peers.set(hash, peer);
      return peer;
    },
  });
  ctx.on('webserver/request', async (req, res, next) => {
    if (req.method === 'GET' && req.url?.split('?')[0] === '/' && !session(req)) {
      res.writeHead(303, { Location: loginLocation(req), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end();
      return;
    }
    await next();
  });
  ctx.on('webserver/entry-url', (base, entries) => {
    entries.push({ label: 'VulnInsight', url: base, open: true });
  });
  ctx.inject(['workspaceRegistry'], scope => {
    const sync = projectWorkspaceSync(db, scope.workspaceRegistry, process.env.VI_WORKSPACE_ROOT);
    let running;
    const refresh = () => running ??= sync().catch(error => {
      scope.logger.warn('Project workspace sync failed', error);
    }).finally(() => { running = undefined; });
    scope.on('webserver/request', async (req, res, next) => {
      const path = req.url?.split('?')[0];
      if (req.method !== 'GET' || (path !== '/vulninsight/workspaces' && path !== '/vulninsight/account')) return next();
      res.setHeader('Cache-Control', 'no-store');
      const hash = session(req);
      const account = hash && lookup.get(hash, Date.now());
      if (!account) {
        res.writeHead(401).end();
        return;
      }
      if (path === '/vulninsight/account') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ isAdmin: Boolean(account.is_admin) }));
        return;
      }
      const entries = await refresh();
      if (!entries) {
        res.writeHead(503).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(entries.map(({ projectId, workspaceId }) => ({ projectId, workspaceId }))));
    });
    refresh();
    const interval = setInterval(refresh, 2000);
    scope.effect(() => async () => {
      clearInterval(interval);
      await running;
    });
  });

  // Revoke long-lived transports too, even if the tab makes no further requests.
  const timer = setInterval(() => {
    for (const [hash, peer] of peers) {
      if (peer.signal.aborted || !valid(hash)) {
        peers.delete(hash);
        void peer.dispose().catch(() => ctx.logger.warn('Workbench peer disposal failed'));
      }
    }
  }, 2000);
  ctx.effect(() => async () => {
    clearInterval(timer);
    db.close();
    await Promise.allSettled([...peers.values()].map(peer => peer.dispose()));
  });
}
