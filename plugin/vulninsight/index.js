import { projectWorkspaceSync } from './workspaces.js';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const inject = ['connection', 'connection.authentication', 'webServer'];

function resolveSettings(config) {
  const env = process.env;
  const bundled = existsSync(resolve(import.meta.dirname, 'runtime/server/dist/app.js'));
  const root = resolve(import.meta.dirname, bundled ? 'runtime' : '../..');
  const data = bundled
    ? resolve(env.DSH_HOME || resolve(homedir(), '.dsh'), 'vulninsight')
    : resolve(root, 'server/data');
  const portalDb = config.portalDb || env.VI_PORTAL_DB || resolve(data, 'vulnsight.db');
  const workspaceRoot = config.workspaceRoot || env.VI_WORKSPACE_ROOT || resolve(data, 'workspaces');
  const contextModule = config.contextModule || env.VI_CONTEXT_MODULE || resolve(root, 'server/dist/project-context.js');
  const contextLoader = config.contextLoader || env.VI_CONTEXT_LOADER || '';
  const external = config.portalOrigin || env.VI_PORTAL_ORIGIN;
  const portalOrigin = external ? new URL(external).origin : null;
  return {
    root,
    portalDb,
    workspaceRoot,
    contextModule: contextModule.startsWith('file:') ? contextModule : pathToFileURL(resolve(contextModule)).href,
    contextLoader,
    portalOrigin,
    // The dedicated VulnInsight profile owns login and the root redirect. A
    // general DSH profile keeps its own authentication unless explicitly asked.
    auth: typeof config.portalAuth === 'boolean' ? config.portalAuth : Boolean(env.VI_PORTAL_ORIGIN),
  };
}

// Only the DSH HTTP router can admit a request. Never trust identity headers
// or expose a second listener that could bypass the host's session checks.
async function mountPortal(ctx, settings, db) {
  if (!existsSync(resolve(settings.root, 'web/dist/index.html'))) {
    throw new Error('VulnInsight frontend missing. Run npm run build:plugin and install plugin/dist/vulninsight.');
  }
  const { createApp } = await import(pathToFileURL(resolve(settings.root, 'server/dist/app.js')).href);
  const admitted = new WeakSet();
  const account = db.prepare(`
    SELECT u.id, u.username, u.is_admin FROM portal_sessions s JOIN portal_users u ON u.id = s.user_id
    WHERE s.workbench_hash = ? AND s.expires_at > ?
  `);
  const portal = createApp({
    dbPath: settings.portalDb, workspaceRoot: settings.workspaceRoot,
    isDshOwner: req => admitted.has(req),
    resolveDshUser: req => {
      const cookie = req.headers.cookie?.match(/(?:^|;\s*)vi_workbench=([a-f0-9]{64})(?:;|$)/);
      if (!cookie) return undefined;
      const hash = createHash('sha256').update(cookie[1]).digest('hex');
      return account.get(hash, Date.now());
    },
  });
  ctx.effect(() => () => portal.close());
  const path = '/vulninsight/portal';
  settings.portalOrigin = path + '/';
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path, auth: 'required',
    handler(req, res, peer) {
      if (peer?.principal?.kind !== 'owner') return res.writeHead(403).end();
      const url = new URL(req.url, 'http://localhost');
      req.url = (url.pathname.slice(path.length) || '/') + url.search;
      admitted.add(req);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', 'frame-ancestors \'self\'');
      portal.app(req, res);
    },
  }));
}

function registerPlugin(ctx, db, settings, createWorkbenchContext) {
  const authEnabled = settings.auth;
  const portalOrigin = settings.portalOrigin;
  const projectContext = createWorkbenchContext(db, settings.workspaceRoot);
  ctx.inject(['systemPrompt', 'workingDirectory', 'workspaceRegistry'], scope => {
    return scope.systemPrompt.context({
      name: 'vulninsight:project',
      order: 105,
      interpolate: false,
      text({ agent, session = agent?.session }) {
        if (!session || scope.workingDirectory.host?.(session) || scope.workingDirectory.environment?.(session)) return '';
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
  const login = portalOrigin + '/?workbench=1';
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
  if (authEnabled) {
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
        res.writeHead(303, { Location: login, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end();
        return;
      }
      await next();
    });
    ctx.on('webserver/entry-url', (base, entries) => {
      entries.push({ label: 'VulnInsight', url: base, open: true });
    });
  }
  // The browser resolves the portal origin at runtime so a direct plugin
  // installation does not depend on prepare.mjs rewriting client.js.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/vulninsight/config',
    auth: 'required',
    handler(req, res, peer) {
      if (peer?.principal?.kind !== 'owner') return res.writeHead(403).end();
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ portalOrigin }));
    },
  }));
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/vulninsight/account',
    auth: 'required',
    handler(req, res, peer) {
      if (peer?.principal?.kind !== 'owner') return res.writeHead(403).end();
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      let isAdmin = true;
      if (authEnabled) {
        const hash = session(req);
        const account = hash && lookup.get(hash, Date.now());
        if (!account) return res.writeHead(401).end();
        isAdmin = Boolean(account.is_admin);
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ isAdmin }));
    },
  }));
  ctx.inject(['workspaceRegistry'], scope => {
    const sync = projectWorkspaceSync(db, scope.workspaceRegistry, settings.workspaceRoot);
    let running;
    const refresh = () => running ??= sync().catch(error => {
      scope.logger.warn('Project workspace sync failed', error);
    }).finally(() => { running = undefined; });
    scope.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: '/vulninsight/workspaces',
      auth: 'required',
      async handler(req, res, peer) {
        if (peer?.principal?.kind !== 'owner') return res.writeHead(403).end();
        res.setHeader('Cache-Control', 'no-store');
        if (req.method !== 'GET') {
          res.writeHead(405, { Allow: 'GET' }).end();
          return;
        }
        if (authEnabled) {
          const hash = session(req);
          if (!hash || !lookup.get(hash, Date.now())) {
            res.writeHead(401).end();
            return;
          }
        }
        const entries = await refresh();
        if (!entries) {
          res.writeHead(503).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(entries.map(({ projectId, workspaceId }) => ({ projectId, workspaceId }))));
      },
    }));
    refresh();
    const interval = setInterval(refresh, 2000);
    scope.effect(() => async () => {
      clearInterval(interval);
      await running;
    });
  });

  // Revoke long-lived transports too, even if the tab makes no further requests.
  const timer = authEnabled ? setInterval(() => {
    for (const [hash, peer] of peers) {
      if (peer.signal.aborted || !valid(hash)) {
        peers.delete(hash);
        void peer.dispose().catch(() => ctx.logger.warn('Workbench peer disposal failed'));
      }
    }
  }, 2000) : undefined;
  ctx.effect(() => async () => {
    if (timer) clearInterval(timer);
    db.close();
    await Promise.allSettled([...peers.values()].map(peer => peer.dispose()));
  });
}

// Only the portal issues these opaque, HttpOnly session cookies. In the
// dedicated VulnInsight profile the Web host has read-only access to the
// session registry and receives no portal login password.
export async function apply(ctx, config = {}) {
  const settings = resolveSettings(config);
  // Load the same snapshot builder as the portal. Scope the TypeScript loader
  // to this import in development so it does not affect other DSH plugins.
  const loaded = settings.contextLoader
    ? await (await import(settings.contextLoader)).tsImport(settings.contextModule, import.meta.url)
    : await import(settings.contextModule);
  const { createWorkbenchContext } = loaded;
  if (typeof createWorkbenchContext !== 'function') {
    throw new Error('VulnInsight project context module did not export createWorkbenchContext');
  }
  const db = new DatabaseSync(settings.portalDb, { readOnly: true });
  try {
    if (!settings.portalOrigin) await mountPortal(ctx, settings, db);
    registerPlugin(ctx, db, settings, createWorkbenchContext);
  } catch (error) {
    db.close();
    throw error;
  }
}
