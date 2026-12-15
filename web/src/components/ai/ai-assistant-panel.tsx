import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, RefreshCw, Send, Sparkles, SquarePen, X } from 'lucide-react';
import {
  ApiError,
  fetchAiStatus,
  streamChat,
} from '../../lib/api';
import type { AiStatus } from '../../lib/types';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
}

interface AiAssistantPanelProps {
  open: boolean;
  onClose: () => void;
}

const SUGGESTED_PROMPTS = [
  '总结当前项目整体风险与关键结论',
  '分析延期项目的主要原因并给出处置建议',
  '哪个团队负载最高？给出资源调配建议',
  '列出本周需要重点关注的到期项目',
];

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function AiAssistantPanel({ open, onClose }: AiAssistantPanelProps) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const next = await fetchAiStatus();
      setStatus(next);
    } catch (err) {
      setStatusError(err instanceof ApiError ? err.message : '无法获取 DSH 配置状态');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadStatus();
  }, [open, loadStatus]);

  useEffect(() => {
    const element = listRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, pendingId]);

  const configured = Boolean(status?.configured);

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending || !configured) return;
    const userId = newId();
    const assistantId = newId();
    setMessages((current) => [
      ...current,
      { id: userId, role: 'user', content: text },
      { id: assistantId, role: 'assistant', content: '' },
    ]);
    setInput('');
    setSending(true);
    setPendingId(assistantId);
    let streamed = '';
    try {
      const result = await streamChat(text, sessionId, (delta) => {
        streamed += delta;
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantId ? { ...message, content: streamed } : message,
          ),
        );
      });
      const finalText = result.reply || streamed || '（模型未返回内容）';
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId ? { ...message, content: finalText } : message,
        ),
      );
      if (result.sessionId) setSessionId(result.sessionId);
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

  const handleNewChat = () => {
    if (sending) return;
    setMessages([]);
    setSessionId(null);
    setInput('');
  };

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/40 xl:hidden"
          onClick={onClose}
          aria-hidden
        />
      )}
      <aside
        aria-label="AI 助手"
        className={cn(
          'fixed inset-y-0 right-0 z-50 flex w-[min(100vw,400px)] flex-col border-l border-border bg-card text-card-foreground shadow-2xl transition-transform duration-200 xl:static xl:z-auto xl:w-[380px] xl:shrink-0 xl:shadow-none',
          open ? 'translate-x-0' : 'translate-x-full xl:hidden',
        )}
      >
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border px-4">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Sparkles className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold leading-tight">AI 助手</div>
            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {status?.configured
                ? `DeepSeek Harness · ${status.provider}/${status.model}`
                : 'DeepSeek Harness'}
            </div>
          </div>
          <Button
            variant="ghost"
            size="iconSm"
            onClick={handleNewChat}
            disabled={sending || messages.length === 0}
            aria-label="新对话"
            title="新对话"
          >
            <SquarePen className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="iconSm" onClick={onClose} aria-label="关闭 AI 助手" title="关闭">
            <X className="h-4 w-4" />
          </Button>
        </div>

        {statusLoading && !status && (
          <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            正在检查 DSH 运行时配置…
          </div>
        )}

        {statusError && (
          <div className="flex items-start gap-2 border-b border-border bg-destructive/10 px-4 py-2.5 text-xs text-destructive">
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
          <div className="border-b border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-300">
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

        <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col">
              <div className="flex flex-col items-center px-2 pt-4 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h3 className="mt-3 text-sm font-semibold">让 AI 解读当前项目看板</h3>
                <p className="mt-1.5 max-w-[260px] text-xs leading-relaxed text-muted-foreground">
                  对话开始时会自动注入最新项目快照（状态分布、延期项目、团队负载），并由 DeepSeek Harness 调用 dsh 完成分析。
                </p>
              </div>
              <div className="mt-5 space-y-1.5">
                <div className="px-1 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
                  试试这样问
                </div>
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={!configured || sending}
                    onClick={() => void sendMessage(prompt)}
                    className="w-full rounded-lg border border-border bg-background/60 px-3 py-2 text-left text-xs leading-relaxed text-foreground transition-colors hover:border-primary/30 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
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
                  ? '询问项目状态、延期风险、团队负载…'
                  : '配置 DSH 后可开始对话'
              }
              className="max-h-32 min-h-[44px] w-full resize-none border-0 bg-transparent p-0 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            />
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">Enter 发送 · Shift+Enter 换行</span>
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
      </aside>
    </>
  );
}
