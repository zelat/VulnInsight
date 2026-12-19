// DSH's browser module loader provides its own React instance.
window.__ModuleLoader__.load({
  id: '@vulnsight/projects',
  factory(require) {
    const { createElement: h, Fragment, useEffect, useRef, useState } = require('react');
    const panels = [
      { route: 'admin', label: 'Dashboard', path: 'M3 3h7v10H3z M14 3h7v6h-7z M3 17h7v4H3z M14 13h7v8h-7z' },
      { route: 'projects', label: '项目管理', path: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M8 12v4m4-4v2m4-2v3' },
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
            '项目资料和已配置的测试环境账号、密码将发送给模型，并写入会话历史。')),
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

    function apply(ctx) {
      // A new project can be registered on demand before the DSH client
      // receives its workspace stream update. Never fall back to the last cwd.
      async function openProject(projectId, lastSession, signal) {
        const projects = await projectWorkspaces(signal);
        const target = projects.find(project => project.projectId === projectId);
        if (!target) throw new Error('项目目录不可用');
        while (!signal.aborted) {
          const registry = ctx.workspaces.list.getSnapshot();
          const sessions = ctx.sessions.list.getSnapshot();
          const workspace = registry.items.find(item => item.workspaceId === target.workspaceId);
          if (workspace && registry.phase === 'ready' && sessions.phase === 'ready') {
            const rows = conversations(workspace, registry, sessions);
            const recent = rows.find(row => row.id === lastSession) ?? rows.find(row => !row.blank) ?? rows[0];
            const id = recent?.id ?? await ctx.uiWorkspace.connectWorkspace(workspace.workspaceId);
            signal.throwIfAborted();
            return { workspaceId: workspace.workspaceId, id };
          }
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        signal.throwIfAborted();
      }

      async function submitNativePrompt(getSessionId, prompt) {
        const deadline = Date.now() + 6000;
        const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
        let sessionId = getSessionId();
        while (!sessionId && Date.now() < deadline) {
          await delay(25);
          sessionId = getSessionId();
        }
        if (!sessionId) throw new Error('原生对话框尚未就绪');
        const conversation = ctx.conversation;
        const input = conversation?.input;
        if (!input) throw new Error('原生对话框输入服务不可用');
        let shell = null;
        while (!shell && Date.now() < deadline) {
          if (ctx.sessions.binding(sessionId)) {
            try {
              shell = typeof input.shell === 'function'
                ? input.shell(sessionId)
                : input.for(ctx.sessions.scope(sessionId));
            } catch {
              shell = null;
            }
          }
          if (!shell) await delay(25);
        }
        if (!shell) throw new Error('原生对话框输入框尚未就绪');
        shell.setDraft(prompt);
        shell.submit('queue', 'click');
      }

      function ProjectChat({ chat, slot, runtime, remember, activeSession, visible }) {
        const { useWorkspaces, useSessions, SessionProvider, renderSlot } = runtime;
        const registry = useWorkspaces(state => state);
        const sessions = useSessions(state => state);
        const workspace = registry.items.find(item => item.workspaceId === chat.workspaceId);
        const rows = workspace ? conversations(workspace, registry, sessions) : [];
        const [id, setId] = useState(chat.id);
        const [reference, setReference] = useState(null);
        const [creating, setCreating] = useState(false);
        const [failed, setFailed] = useState(false);
        useEffect(() => {
          const session = ctx.sessions.retain(id, { source: 'vulninsight', facets: { conversation: true } });
          setReference({ id, session });
          remember.current = id;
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
            setId(await ctx.uiWorkspace.connectWorkspace(chat.workspaceId));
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
            }, rows.filter(row => !row.blank || row.id === id).map(row =>
              h('option', { key: row.id, value: row.id, disabled: row.id === id },
                row.title || (row.blank ? '新对话' : row.displayTitle)))),
            h('button', {
              type: 'button', 'aria-label': '新建项目对话', disabled: creating,
              style: { ...control, whiteSpace: 'nowrap' }, onClick: newSession,
            }, '＋ 新建对话'),
            failed && h('span', { role: 'alert' }, '新建失败，请重试')),
          reference?.id === id && h(SessionProvider, { key: id, session: reference.session },
            renderSlot(slot, {})));
      }

<<<<<<< HEAD:harness/client.js
      function selectDefaultPanel() {
        try {
          if (ctx.layout?.panelInfo.getSnapshot().activePanelId === null) {
            ctx.layout.selectPanel('vulnsight-admin');
          }
        } catch {
          // The main panel entry may not be registered yet; the admin
          // registration below calls this again once the slot is available.
        }
      }

      // Remove the built-in New Session button from the workbench sidebar.
      ctx.slots.inject('sidebar.session.action', () => ctx.slots.register({
        name: 'sidebar.session.action', id: 'vulnsight-hide-new-session',
      }, () => null));
      if (typeof document !== 'undefined') {
        const style = document.createElement('style');
        style.textContent = 'div:has(> [data-slot="sidebar.session.action"]) { display: none !important; }';
        document.head.appendChild(style);
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => style.remove(), 'vulnsight: hide new session row');
        }
      }

      ctx.slots.inject('sidebar.workspaces', () =>
        ctx.slots.register({ name: 'sidebar.workspaces', priority: -10 }, () => null));
      ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, BrandMark));
      ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name' }, BrandName));
=======
      if (bakedPortalOrigin()) {
        ctx.slots.inject('sidebar.workspaces', () =>
          ctx.slots.register({ name: 'sidebar.workspaces', priority: -10 }, () => null));
        ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, BrandMark));
        ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name' }, BrandName));
      }
>>>>>>> origin/main:plugin/vulninsight/client.js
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
          const lastSession = useRef(null);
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
              activeSession.current = null;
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
                pending = { request, requestId: data.requestId };
                const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
                const reply = type => event.source.postMessage({
                  type, projectId: data.projectId, requestId: data.requestId,
                }, targetOrigin);
                openProject(data.projectId, lastSession.current, signal).then(target => {
                  if (request.signal.aborted) return;
                  setChat({ ...target, requestId: data.requestId });
                  reply('vulninsight:chat-ready');
                }).catch(() => {
                  if (!request.signal.aborted) reply('vulninsight:chat-error');
                });
              } else if (pending?.requestId === data.requestId) {
                if (data.type === 'vulninsight:cancel-chat') close();
                if (data.type === 'vulninsight:chat-layout' && Number.isFinite(data.height)) {
                  setHeight(Math.max(0, data.height));
                }
                if (data.type === 'vulninsight:submit-prompt') {
                  if (typeof data.prompt !== 'string' || typeof data.promptId !== 'string') return;
                  const source = event.source;
                  const reply = (type, extra = {}) => source.postMessage({
                    type,
                    projectId: data.projectId,
                    requestId: data.requestId,
                    promptId: data.promptId,
                    ...extra,
                  }, src.origin);
                  submitNativePrompt(() => activeSession.current, data.prompt).then(
                    () => reply('vulninsight:prompt-submitted'),
                    error => reply('vulninsight:prompt-error', {
                      error: error instanceof Error ? error.message : String(error),
                    }),
                  );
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
<<<<<<< HEAD:harness/client.js
            }),
            chat && h(ProjectChat, {
              key: chat.requestId, chat, slot, runtime, remember: lastSession,
              activeSession, visible,
            }));
=======
            }) : h('div', { role: portalFailed ? 'alert' : 'status', style: {
              margin: 'auto', padding: 16, fontSize: 13, opacity: 0.7, textAlign: 'center',
            } }, portalFailed ? '无法读取 VulnInsight 门户配置，请检查插件配置。' : '正在连接 VulnInsight 服务…'),
            chat && h(ProjectChat, { key: chat.requestId, chat, slot, runtime, remember: lastSession, visible }));
>>>>>>> origin/main:plugin/vulninsight/client.js
        }
        ctx.slots.inject('main', () => {
          const dispose = ctx.slots.register({
            name: 'main', key: id, children: { [slot]: { kind: 'single', scope: 'session' } },
          }, ProjectPanel);
          if (panel.route === 'admin') selectDefaultPanel();
          return dispose;
        });
        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot }, ProjectConversation));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id, order: index - 20, label: panel.label,
        }, Icon));
      }
    }
    return { inject: ['slots', 'theme', 'layout', 'uiWorkspace', 'workspaces', 'sessions', 'conversation'], apply };
  },
  meta: () => ({}),
});
