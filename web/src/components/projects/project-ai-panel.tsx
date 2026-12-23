import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  ApiError,
  fetchSessionMessages,
  fetchUserAiStatus,
  streamProjectChat,
} from '../../lib/api';
import type { AiStatus, ProjectSessionDto } from '../../lib/types';
import { cn, formatDateTime } from '../../lib/utils';
import { Button } from '../ui/button';

interface LocalMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
}

interface ProjectAiPanelProps {
  visible: boolean;
  projectId: string;
  versionId: string;
  projectName: string;
  sessions: ProjectSessionDto[];
  onReloadSessions: () => Promise<void>;
}

const SUGGESTED_PROMPTS = [
  '使用 vuln-patch-mg 管理当前版本的漏洞扫描、离线补丁和两次复扫',
  '分析最新扫描报告，按严重程度给出修复优先级',
  '为当前高危漏洞生成补丁制作方案，并说明补丁文件放置位置',
  '检查当前流程阶段，列出下一步验证与发布操作清单',
  '结合测试环境信息，生成一份漏洞验证步骤',
];

function newLocalId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function ProjectAiPanel({
  visible,
  projectId,
  versionId,
  projectName,
  sessions,
  onReloadSessions,
}: ProjectAiPanelProps) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftMode, setDraftMode] = useState(false);
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      setStatus(await fetchUserAiStatus());
    } catch (err) {
      setStatusError(err instanceof ApiError ? err.message : '无法获取 DSH 配置状态');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const loadMessages = useCallback(async (sessionId: string) => {
    setMessagesLoading(true);
    setMessagesError(null);
    try {
      const data = await fetchSessionMessages(sessionId);
      setMessages(
        data.messages.map((message) => ({
          id: `server-${message.id}`,
          role: message.role,
          content: message.content,
        })),
      );
    } catch (err) {
      setMessagesError(err instanceof ApiError ? err.message : '加载会话消息失败');
    } finally {
      setMessagesLoading(false);
    }
  }, []);

  useEffect(() => {
    setActiveId(null);
    setDraftMode(false);
    setMessages([]);
    setMessagesError(null);
    setInput('');
  }, [versionId]);

  useEffect(() => {
    if (activeId && sessions.some((session) => session.id === activeId)) {
      void loadMessages(activeId);
      return;
    }
    if (!activeId && !draftMode && sessions.length > 0) {
      setActiveId(sessions[0]!.id);
      return;
    }
    if (activeId && sessions.length > 0 && !sessions.some((session) => session.id === activeId)) {
      setActiveId(null);
    }
  }, [sessions, activeId, draftMode, loadMessages]);

  useEffect(() => {
    const element = listRef.current;
    if (visible && element) element.scrollTop = element.scrollHeight;
  }, [visible, messages, pendingId]);

  const configured = Boolean(status?.configured);

  const startNewChat = () => {
    if (sending) return;
    setDraftMode(true);
    setActiveId(null);
    setMessages([]);
    setMessagesError(null);
    setInput('');
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending || !configured) return;
    const userId = newLocalId();
    const assistantId = newLocalId();
    const currentSessionId = activeId;
    setMessages((current) => [
      ...current,
      { id: userId, role: 'user', content: text },
      { id: assistantId, role: 'assistant', content: '' },
    ]);
    setInput('');
    setSending(true);
    setPendingId(assistantId);
    setMessagesError(null);
    let streamed = '';
    try {
      const result = await streamProjectChat(projectId, text, currentSessionId, (delta) => {
        streamed += delta;
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantId ? { ...message, content: streamed } : message,
          ),
        );
      }, versionId);
      const finalText = result.reply || streamed || '（模型未返回内容）';
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId ? { ...message, content: finalText } : message,
        ),
      );
      await onReloadSessions();
      if (!currentSessionId && result.sessionId) {
        setDraftMode(false);
        setActiveId(result.sessionId);
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'AI 请求失败，请稍后重试';
      setMessages((current) =>
        current.map((item) =>
          item.id === assistantId
            ? {
                ...item,
                content: streamed ? `${streamed}\n\n[错误] ${message}` : message,
                error: true,
              }
            : item,
        ),
      );
    } finally {
      setSending(false);
      setPendingId(null);
    }
  };

  return (
    <section className="rounded-xl border border-border bg-card text-card-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex shrink-0 h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </span>
            <h2 className="text-sm font-semibold tracking-tight">项目会话</h2>
            {status?.configured && (
              <span className="break-all rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {status.provider}/{status.model}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            对话自动关联当前项目与所选版本，历史记录按版本展示。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={startNewChat} disabled={sending}>
          <Plus className="h-3.5 w-3.5" />
          新对话
        </Button>
      </div>

      {statusLoading && !status && (
        <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-5 py-2.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          正在检查 DSH 运行时配置…
        </div>
      )}

      {statusError && (
        <div className="flex items-start gap-2 border-b border-border bg-destructive/10 px-5 py-2.5 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">无法获取 AI 状态</div>
            <div className="mt-0.5 opacity-90">{statusError}</div>
            <button
              type="button"
              onClick={() => void loadStatus()}
              className="mt-1 font-medium underline underline-offset-2"
            >
              重试
            </button>
          </div>
        </div>
      )}

      {status && !status.configured && (
        <div className="border-b border-amber-500/25 bg-amber-500/10 px-5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium">DSH 运行时尚未配置</div>
              <div className="mt-0.5 leading-relaxed opacity-90">
                缺少：{status.missing.join('、')}。{status.hint}
              </div>
              <button
                type="button"
                onClick={() => void loadStatus()}
                className="mt-1 font-medium underline underline-offset-2"
              >
                重新检查配置
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid min-h-[360px] grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="border-b border-border lg:border-b-0 lg:border-r">
          <div className="px-4 pb-1.5 pt-3 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
            历史会话
          </div>
          <div className="max-h-[220px] space-y-1 overflow-y-auto px-2.5 pb-3 lg:max-h-[440px]">
            {sessions.length === 0 ? (
              <div className="px-1.5 py-3 text-xs leading-relaxed text-muted-foreground">
                还没有会话，输入问题开始与 AI 协作。
              </div>
            ) : (
              sessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => {
                    if (sending) return;
                    setDraftMode(false);
                    setActiveId(session.id);
                    setMessagesError(null);
                  }}
                  disabled={sending}
                  className={cn(
                    'flex w-full flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors',
                    activeId === session.id
                      ? 'border-primary/30 bg-primary/10'
                      : 'border-transparent hover:bg-accent',
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate text-xs font-medium text-foreground">
                      {session.title}
                    </span>
                  </span>
                  <span className="flex items-center justify-between gap-2 pl-5 text-[10px] text-muted-foreground">
                    <span className="truncate">{formatDateTime(session.updatedAt)}</span>
                    <span className="shrink-0 font-mono">{session.messageCount} 条</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-col">
          <div ref={listRef} className="h-[clamp(240px,42dvh,520px)] space-y-3 overflow-y-auto p-4">
            {messagesLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                正在加载会话记录…
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col">
                <div className="flex flex-col items-center px-2 pt-3 text-center">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3 text-sm font-semibold">让 AI 协助推进「{projectName}」</h3>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                    AI 将自动读取项目基础信息、扫描报告解析结果、产物列表与版本历史，并在项目工作区中协助产出报告与补丁文件。
                  </p>
                </div>
                <div className="mx-auto mt-4 grid w-full max-w-xl grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {SUGGESTED_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={!configured || sending}
                      onClick={() => void sendMessage(prompt)}
                      className="rounded-lg border border-border bg-background/60 px-3 py-2 text-left text-xs leading-relaxed text-foreground transition-colors hover:border-primary/30 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message) => {
                if (message.role === 'user') {
                  return (
                    <div key={message.id} className="flex justify-end">
                      <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm leading-relaxed text-primary-foreground">
                        {message.content}
                      </div>
                    </div>
                  );
                }
                const isPending = pendingId === message.id;
                return (
                  <div key={message.id} className="flex items-start gap-2">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <Sparkles className="h-3.5 w-3.5" />
                    </span>
                    <div
                      className={cn(
                        'max-w-[88%] whitespace-pre-wrap break-words rounded-2xl rounded-tl-md border px-3 py-2 text-sm leading-relaxed',
                        message.error
                          ? 'border-destructive/30 bg-destructive/10 text-destructive'
                          : 'border-border bg-muted/50 text-foreground',
                      )}
                    >
                      {message.content}
                      {isPending && !message.content && (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/70 [animation-delay:-0.2s]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/70 [animation-delay:-0.1s]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/70" />
                        </span>
                      )}
                      {isPending && message.content && (
                        <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-foreground/50 align-middle" />
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {messagesError && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{messagesError}</span>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-border p-3">
            <div className="rounded-xl border border-input bg-background p-2 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void sendMessage(input);
                  }
                }}
                rows={2}
                maxLength={8000}
                disabled={!configured || sending || statusLoading}
                placeholder={
                  configured
                    ? '描述你的目标，例如：分析最新扫描报告并给出修复建议…'
                    : '配置 DSH 后可开始对话'
                }
                className="max-h-32 min-h-[44px] w-full resize-none border-0 bg-transparent p-0 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
              />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">Enter 发送 · Shift+Enter 换行</span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="iconSm"
                    onClick={() => void loadStatus()}
                    title="重新检查 DSH 配置"
                    aria-label="重新检查 DSH 配置"
                    disabled={statusLoading}
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', statusLoading && 'animate-spin')} />
                  </Button>
                  <Button
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    loading={sending}
                    disabled={!configured || sending || !input.trim()}
                    onClick={() => void sendMessage(input)}
                  >
                    {!sending && <Send className="h-3.5 w-3.5" />}
                    发送
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
