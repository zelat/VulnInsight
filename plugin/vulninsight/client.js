// DSH's browser module loader provides its own React instance.
window.__ModuleLoader__.load({
  id: '@vulnsight/projects',
  factory(require) {
    const { createElement: h, Fragment, useEffect, useRef, useState } = require('react');
    const panels = [
      { route: 'projects', label: '项目管理', path: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M8 12v4m4-4v2m4-2v3' },
      { route: 'admin', label: '项目监控看板', path: 'M3 3h7v10H3z M14 3h7v6h-7z M3 17h7v4H3z M14 13h7v8h-7z' },
    ];

    function BrandMark({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none' },
        h('path', { d: 'M12 1 22 5v6c0 6-5.4 10.2-10 12C7.4 21.2 2 17 2 11V5Z', fill: '#3667ed' }),
        h('path', { d: 'm7 8 5 9 5-9', stroke: '#fff', strokeWidth: 2.5, strokeLinejoin: 'round', strokeLinecap: 'round' }));
    }
    function BrandName() {
      return h('span', { style: { font: '700 18px/24px system-ui', letterSpacing: '-.6px', whiteSpace: 'nowrap' } }, 'VulnInsight');
    }

    async function projectWorkspaces(signal) {
      const response = await fetch('/vulninsight/workspaces', { signal });
      if (!response.ok) throw new Error('无法读取项目目录');
      return response.json();
    }

    function conversations(workspace, registry, sessions) {
      return workspace.sessionIds.map(id => sessions.byId[id])
        .filter(row => row && row.cwd === workspace.path && !registry.archivedSessionIds.includes(row.id)
          && row.origin !== 'subagent' && row.origin !== 'side')
        .sort((a, b) => b.updatedAt - a.updatedAt);
    }

    function ChatView({ renderSlot, useSession }) {
      const blank = useSession(session => session.blank && !session.promptAttempted && !session.running);
      return h(Fragment, null,
        blank && h('div', {
          style: { margin: 'auto', padding: 16, textAlign: 'center', maxWidth: 440 },
        },
          h('strong', { style: { fontSize: 18, fontWeight: 600 } }, '开始项目对话'),
          h('p', { style: { margin: '8px 0 0', fontSize: 13, lineHeight: 1.6, opacity: 0.7 } },
            '项目快照不包含 SSH 凭据字段。请勿在对话中填写密码。')),
        renderSlot('conversation.session', { view: 'chat' }));
    }

    function ProjectConversation({ renderFactorySlot }) {
      // The project fixes the workspace. Keep the composer in the transcript
      // even for a blank session, without the home page's workspace picker.
      return renderFactorySlot('conversation.content', {
        variant: 'embedded', phase: 'active', hero: false,
      }, { slots: { views: ChatView } });
    }

    function bakedPortalOrigin() {
      // prepare.mjs substitutes the literal for the dedicated launch profile.
      const port = '__PORTAL_PORT__';
      if (!/^\d+$/.test(port)) return null;
      const origin = new URL(location.origin);
      origin.port = port;
      return origin.origin;
    }

    function parseFileResource(address) {
      const prefix = 'dsh-resource://file/';
      if (typeof address !== 'string' || !address.startsWith(prefix)) return null;
      try {
        const end = address.search(/[?#]/);
        const parts = address.slice(prefix.length, end === -1 ? undefined : end).split('/');
        if (parts[0] !== 'session' || !parts[1] || parts.length < 3) return null;
        return {
          sessionId: decodeURIComponent(parts[1]),
          path: parts.slice(2).map(decodeURIComponent).join('/'),
        };
      } catch {
        return null;
      }
    }

    function fileResourceMime(path) {
      const name = String(path).toLowerCase();
      const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
      return ({
        html: 'text/html;charset=utf-8', htm: 'text/html;charset=utf-8',
        css: 'text/css;charset=utf-8', js: 'text/javascript;charset=utf-8',
        mjs: 'text/javascript;charset=utf-8', json: 'application/json;charset=utf-8',
        xml: 'application/xml;charset=utf-8', svg: 'image/svg+xml',
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
        webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', pdf: 'application/pdf',
        md: 'text/markdown;charset=utf-8', csv: 'text/csv;charset=utf-8',
      })[ext] || 'text/plain;charset=utf-8';
    }

    function openFileFallback(remote, address) {
      const file = parseFileResource(address);
      if (!file || !remote?.workspaceFiles) return false;
      const tab = window.open('', '_blank');
      if (!tab) return false;
      try { tab.opener = null; } catch {}
      remote.workspaceFiles.readBytes(file.sessionId, file.path, {}).then(result => {
        if (!result?.ok) throw new Error(result?.error?.message || '无法读取文件');
        const blob = new Blob([result.value.data], { type: fileResourceMime(file.path) });
        const url = URL.createObjectURL(blob);
        tab.location.href = url;
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      }).catch(error => {
        try {
          tab.document.title = '文件打开失败';
          tab.document.body.textContent = error instanceof Error ? error.message : String(error);
        } catch {}
      });
      return true;
    }

    function installSidebarFileFallback(ctx) {
      const sidebarRight = ctx.sidebarRight;
      const remote = ctx.remote;
      if (!sidebarRight || typeof sidebarRight.openResource !== 'function' || !remote?.workspaceFiles) return;
      const target = Object.prototype.hasOwnProperty.call(sidebarRight, 'openResource')
        ? sidebarRight
        : Object.getPrototypeOf(sidebarRight);
      const original = target.openResource;
      const wrapped = function (address, options) {
        try {
          return original.call(this, address, options);
        } catch (error) {
          if (error && typeof error.message === 'string' &&
              /no session surface is mounted/i.test(error.message) &&
              openFileFallback(remote, address)) return;
          throw error;
        }
      };
      try {
        target.openResource = wrapped;
      } catch {
        return;
      }
      ctx.effect?.(() => () => {
        if (target.openResource === wrapped) target.openResource = original;
      }, 'vulnsight: file links open in a new tab');
    }

    function apply(ctx) {
      installSidebarFileFallback(ctx);
      if (typeof document !== 'undefined') {
        const memberStyle = document.createElement('style');
        memberStyle.textContent = [
          'html[data-vulnsight-role="member"] nav:has(button[aria-label="Dashboard"]) > div:not(:has(button[aria-label="Dashboard"])):not(:has(button[aria-label="项目管理"])) { display: none !important; }',
          'html[data-vulnsight-role="member"] div:has(> [data-slot="sidebar.settings"]), html[data-vulnsight-role="member"] div:has(> [data-slot="sidebar.footer.action"]) { display: none !important; }',
        ].join('\n');
        document.head.appendChild(memberStyle);
        ctx.effect?.(() => {
          let active = true;
          if (typeof fetch === 'function') {
            fetch('/vulninsight/account', { credentials: 'same-origin' })
              .then(response => response.ok ? response.json() : null)
              .then(account => {
                if (active && account?.isAdmin === false && document.documentElement) {
                  document.documentElement.dataset.vulnsightRole = 'member';
                }
              })
              .catch(() => {});
          }
          return () => {
            active = false;
            memberStyle.remove();
            if (document.documentElement) delete document.documentElement.dataset.vulnsightRole;
          };
        }, 'vulnsight: hide member sidebar entries');
      }
      // A new project can be registered on demand before the DSH client
      // receives its workspace stream update. Never fall back to the last cwd.
      async function versionSessions(chat, signal, sessionId) {
        const { projectId, versionId, embedded } = chat;
        if (!embedded) {
          const key = 'vulninsight.sessions.' + projectId + '/' + versionId;
          const ids = JSON.parse(localStorage.getItem(key) || '[]');
          if (sessionId && !ids.includes(sessionId)) {
            ids.push(sessionId);
            localStorage.setItem(key, JSON.stringify(ids));
          }
          return ids;
        }
        const result = await fetch('/vulninsight/portal/api/user/projects/version-sessions', {
          method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId, versionId, sessionId }),
        });
        if (!result.ok) throw new Error('无法绑定版本会话');
        return (await result.json()).ids;
      }

      async function openProject(projectId, versionId, embedded, signal) {
        const projects = await projectWorkspaces(signal);
        const target = projects.find(project => project.projectId === projectId);
        if (!target) throw new Error('项目目录不可用');
        const chat = { projectId, versionId, embedded, workspaceId: target.workspaceId };
        const ids = versionId ? await versionSessions(chat, signal) : [];
        while (!signal.aborted) {
          const registry = ctx.workspaces.list.getSnapshot();
          const sessions = ctx.sessions.list.getSnapshot();
          const workspace = registry.items.find(item => item.workspaceId === target.workspaceId);
          if (workspace && registry.phase === 'ready' && sessions.phase === 'ready') {
            const rows = conversations(workspace, registry, sessions);
            if (!versionId) {
              const id = rows[0]?.id ?? await ctx.uiWorkspace.connectWorkspace(workspace.workspaceId);
              return { ...chat, id, ids: null };
            }
            // The first live session is reserved for workflow commands. Never
            // borrow a workspace blank, even when another version has no messages.
            const existing = ids.find(id => rows.some(row => row.id === id));
            if (existing) return { ...chat, id: existing, ids };
            const id = await ctx.sessions.create({ workspaceId: workspace.workspaceId });
            signal.throwIfAborted();
            const bound = await versionSessions(chat, signal, id);
            return { ...chat, id: bound.find(item => !ids.includes(item)) ?? id, ids: bound };
          }
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        signal.throwIfAborted();
      }

      function goalCommand(data, goal) {
        const { projectId, versionId, purpose, prompt } = data;
        const marker = '[VulnInsight ' + projectId + '/' + versionId + ']';
        const current = goal && goal.phase !== 'complete';
        if (current && !goal.objective.startsWith(marker + ' ')) {
          throw new Error('当前会话的目标不属于此版本，请在 AI 协作中切换到对应会话或新建对话。');
        }
        if (purpose === 'pause') return current && goal.phase !== 'paused' ? '/goal pause' : null;
        if (current) return '/goal resume';
        if (!prompt.startsWith('/goal ' + marker + ' ')) throw new Error('版本任务缺失，请刷新后重试。');
        return prompt;
      }

      async function submitNativePrompt(activeSession, data, signal, expectedId) {
        const deadline = Date.now() + 8000;
        const input = ctx.conversation?.input;
        if (!input) throw new Error('原生对话框输入服务不可用');
        const delay = () => new Promise(resolve => setTimeout(resolve, 50));
        while (Date.now() < deadline) {
          signal.throwIfAborted();
          const id = activeSession.current;
          const binding = id === expectedId && ctx.sessions.binding(id);
          if (!binding) { await delay(); continue; }
          const face = binding.session.projections.faceOf('goal');
          const state = face.getSnapshot();
          // undefined means the initial projection has not arrived. null means no goal.
          if (state === undefined && !binding.session.getSnapshot().blank) { await delay(); continue; }
          const command = goalCommand(data, state?.goal);
          if (!command) return;
          const shell = input.shell ? input.shell(id) : input.for(ctx.sessions.scope(id));
          if (!shell) { await delay(); continue; }
          shell.setDraft(command);
          shell.submit('queue', 'click');
          while (Date.now() < deadline) {
            await delay();
            signal.throwIfAborted();
            const next = face.getSnapshot()?.goal;
            if (data.purpose === 'pause') {
              if (!next || next.phase === 'paused') return;
            } else if (next && next.objective.startsWith('[VulnInsight ' + data.projectId + '/' + data.versionId + '] ') &&
                       (next.phase === 'active' || next.phase === 'complete')) return;
          }
          throw new Error('DSH 未确认目标状态，请检查 AI 协作中的模型配置和会话提示。');
        }
        throw new Error('原生对话框尚未就绪');
      }

      function versionTitle(chat, ids, id) {
        const role = id === chat.id ? '版本流程' : 'AI 协作 ' + (ids.filter(item => item !== chat.id).indexOf(id) + 1);
        return [chat.versionNumber, role, chat.projectName].filter(Boolean).join(' · ');
      }

      const renaming = new Map();
      async function syncTitle(id, title) {
        if (renaming.has(id)) return renaming.get(id);
        const task = ctx.sessions.using(id, { source: 'workspaceOperation' }, async reference => {
          const current = ctx.sessions.list.getSnapshot().byId[id];
          if (!current || current.title === title) return;
          const key = 'vulninsight.title.' + id;
          // Keep any explicit DSH user rename, including on a later version edit.
          if (current.title && current.title !== localStorage.getItem(key)) return;
          const result = await reference.binding.session.rename(title);
          if (!result.ok) throw new Error(result.error.message);
          localStorage.setItem(key, result.value?.title || title);
        });
        renaming.set(id, task);
        try { await task; } finally { renaming.delete(id); }
      }

      function ProjectChat({ chat, slot, runtime, activeSession, visible }) {
        const { useWorkspaces, useSessions, SessionProvider, renderSlot } = runtime;
        const registry = useWorkspaces(state => state);
        const sessions = useSessions(state => state);
        const workspace = registry.items.find(item => item.workspaceId === chat.workspaceId);
        const rows = workspace ? conversations(workspace, registry, sessions) : [];
        const [ids, setIds] = useState(chat.ids);
        const [id, setId] = useState(chat.id);
        const [reference, setReference] = useState(null);
        const [titleFailed, setTitleFailed] = useState(false);
        const available = ids?.filter(item => rows.some(row => row.id === item)).join(',') || '';
        useEffect(() => {
          if (!ids || !available || !chat.versionNumber) return;
          let mounted = true;
          setTitleFailed(false);
          for (const item of available.split(',')) {
            syncTitle(item, versionTitle(chat, ids, item)).catch(() => {
              if (mounted) setTitleFailed(true);
            });
          }
          return () => { mounted = false; };
        }, [available, ids, chat]);
        const [creating, setCreating] = useState(false);
        const [failed, setFailed] = useState(false);
        useEffect(() => {
          const session = ctx.sessions.retain(id, { source: 'vulninsight', facets: { conversation: true } });
          setReference({ id, session });
          activeSession.current = id;
          return () => {
            if (activeSession.current === id) activeSession.current = null;
            session.release();
          };
        }, [id]);
        async function newSession() {
          setCreating(true);
          setFailed(false);
          try {
            const next = await ctx.sessions.create({ workspaceId: chat.workspaceId });
            if (chat.versionId) setIds(await versionSessions(chat, undefined, next));
            setId(next);
          } catch {
            setFailed(true);
          } finally {
            setCreating(false);
          }
        }
        const control = {
          fontSize: 13, color: 'inherit', background: 'var(--dsw-alias-bg-l2, Canvas)', height: 30,
          border: '1px solid var(--dsw-alias-border-l3, #8884)', borderRadius: 8, cursor: 'pointer', padding: '0 9px',
        };
        return h('section', {
          'aria-label': '项目对话',
          style: { display: visible ? 'flex' : 'none', flex: 1, flexDirection: 'column', minHeight: 260 },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px' } },
            h('select', {
              'aria-label': 'AI 协作会话', value: id, title: '切换项目会话', disabled: creating,
              style: { ...control, minWidth: 0, maxWidth: 300, textOverflow: 'ellipsis' },
              onChange: event => { setId(event.target.value); setFailed(false); },
            }, rows.filter(row => ids ? ids.includes(row.id) : !row.blank || row.id === id).map(row =>
              h('option', { key: row.id, value: row.id, disabled: row.id === id },
                row.title || (ids ? versionTitle(chat, ids, row.id) : row.blank ? '新对话' : row.displayTitle)))),
            h('button', {
              type: 'button', 'aria-label': '新建项目对话', disabled: creating,
              style: { ...control, whiteSpace: 'nowrap' }, onClick: newSession,
            }, '＋ 新建对话'),
            titleFailed && h('span', { role: 'alert' }, 'DSH 会话名称同步失败'),
            failed && h('span', { role: 'alert' }, '新建失败，请重试')),
          reference?.id === id && h(SessionProvider, { key: id, session: reference.session },
            renderSlot(slot, {})));
      }

      if (bakedPortalOrigin()) {
        ctx.slots.inject('sidebar.workspaces', () =>
          ctx.slots.register({ name: 'sidebar.workspaces', priority: -10 }, () => null));
        ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, BrandMark));
        ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name' }, BrandName));
      }
      for (const [index, panel] of panels.entries()) {
        const id = 'vulnsight-' + panel.route;
        function Icon({ size }) {
          return h('svg', {
            width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
            stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round', strokeLinecap: 'round',
            'aria-hidden': true,
          }, h('path', { d: panel.path }));
        }
        const slot = id + '.conversation';
        function ProjectPanel(runtime) {
          const colorScheme = runtime.useTheme(snapshot => snapshot.active.colorScheme);
          const [portalOrigin, setPortalOrigin] = useState(bakedPortalOrigin());
          const [portalFailed, setPortalFailed] = useState(false);
          const frame = useRef(null);
          const activeSession = useRef(null);
          const [chat, setChat] = useState(null);
          const [height, setHeight] = useState(0);
          useEffect(() => {
            if (portalOrigin) return;
            const controller = new AbortController();
            fetch('/vulninsight/config', { signal: controller.signal, credentials: 'same-origin' })
              .then(response => response.ok ? response.json() : Promise.reject(new Error('无法读取 VulnInsight 门户配置')))
              .then(data => {
                if (typeof data?.portalOrigin === 'string') setPortalOrigin(new URL(data.portalOrigin, location.origin).href);
                else setPortalFailed(true);
              })
              .catch(error => {
                if (error.name !== 'AbortError') setPortalFailed(true);
              });
            return () => controller.abort();
          }, [portalOrigin]);
          useEffect(() => {
            if (!portalOrigin) return;
            const targetOrigin = new URL(portalOrigin).origin;
            let pending;
            function close() {
              pending?.request.abort();
              pending = undefined;
              setChat(null);
              setHeight(0);
            }
            function receive(event) {
              if (event.origin !== targetOrigin || event.source !== frame.current?.contentWindow) return;
              const data = event.data;
              if (data === 'vulninsight:logout') return location.replace('/');
              if (typeof data?.requestId !== 'string' || typeof data.projectId !== 'string') return;
              if (data.type === 'vulninsight:open-chat') {
                close();
                const request = new AbortController();
                const versionId = data.versionId || '';
                pending = { request, requestId: data.requestId, projectId: data.projectId, versionId, sent: new Set() };
                const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
                const reply = type => event.source.postMessage({
                  type, projectId: data.projectId, requestId: data.requestId,
                }, targetOrigin);
                openProject(data.projectId, versionId, portalOrigin === location.origin + '/vulninsight/portal/', signal).then(target => {
                  if (request.signal.aborted) return;
                  target.versionNumber = data.versionNumber;
                  target.projectName = data.projectName;
                  pending.target = target;
                  setChat({ ...target, requestId: data.requestId });
                  reply('vulninsight:chat-ready');
                }).catch(() => {
                  if (!request.signal.aborted) reply('vulninsight:chat-error');
                });
              } else if (pending?.requestId === data.requestId && pending.projectId === data.projectId) {
                if (data.type === 'vulninsight:submit-prompt') {
                  if (!pending.target || !pending.versionId || pending.versionId !== data.versionId) return;
                  const { promptId, prompt, projectId, requestId } = data;
                  if (typeof promptId !== 'string' || typeof prompt !== 'string' || !prompt.startsWith('/goal ') ||
                      pending.sent.has(promptId)) return;
                  pending.sent.add(promptId);
                  const { signal } = pending.request;
                  const reply = (type, error) => {
                    if (!signal.aborted) event.source.postMessage({ type, projectId, requestId, promptId, error }, targetOrigin);
                  };
                  if (activeSession.current && activeSession.current !== pending.target.id) {
                    activeSession.current = null;
                    setChat({ ...pending.target, requestId, reset: promptId });
                  }
                  submitNativePrompt(activeSession, data, signal, pending.target.id).then(
                    () => reply('vulninsight:prompt-submitted'),
                    error => reply('vulninsight:prompt-error', error.message),
                  );
                }
                if (data.type === 'vulninsight:cancel-chat') close();
                if (data.type === 'vulninsight:chat-layout' && Number.isFinite(data.height)) {
                  setHeight(Math.max(0, data.height));
                }
              }
            }
            window.addEventListener('message', receive);
            const iframe = frame.current;
            if (!iframe) return () => window.removeEventListener('message', receive);
            iframe.addEventListener('load', close);
            return () => {
              pending?.request.abort();
              iframe.removeEventListener('load', close);
              window.removeEventListener('message', receive);
            };
          }, [portalOrigin]);
          const src = portalOrigin ? new URL(portalOrigin) : null;
          if (src) {
            src.searchParams.set('shell', 'dsh');
            src.searchParams.set('hostPort', location.port);
            src.searchParams.set('projectChat', 'native');
            src.hash = '/' + panel.route;
          }
          // Keep the same portal frame mounted. Its header and tabs size the
          // first row, and the native DSH transcript scrolls in the second.
          const visible = chat && height > 0;
          return h('div', { style: {
            display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0,
            height: '100%', overflowY: 'auto',
          } },
            src ? h('iframe', {
              ref: frame, title: panel.label, src: src.href, referrerPolicy: 'no-referrer',
              style: { colorScheme, display: 'block', width: '100%', border: 0, minHeight: 0,
                flex: visible ? '0 0 ' + height + 'px' : '1 1 auto' },
            }) : h('div', { role: portalFailed ? 'alert' : 'status', style: {
              margin: 'auto', padding: 16, fontSize: 13, opacity: 0.7, textAlign: 'center',
            } }, portalFailed ? '无法读取 VulnInsight 门户配置，请检查插件配置。' : '正在连接 VulnInsight 服务…'),
            chat && h(ProjectChat, { key: chat.reset || chat.requestId, chat, slot, runtime, activeSession, visible }));
        }
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: id, children: { [slot]: { kind: 'single', scope: 'session' } },
        }, ProjectPanel));
        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot }, ProjectConversation));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id, order: index - 20, label: panel.label,
        }, Icon));
      }
    }
    return {
      inject: [
        'slots', 'theme', 'uiWorkspace', 'workspaces', 'sessions', 'conversation',
        'sidebarRight', 'remote', 'remote.workspaceFiles',
      ],
      apply,
    };
  },
  meta: () => ({}),
});
