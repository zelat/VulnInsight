import { harnessSettings } from './harness-settings.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DeepSeekHarness,
  type DeepSeekHarnessOptions,
  type HarnessNotification,
} from '@deepseek-ai/dsh-sdk-client';
import { serverDir } from './config.js';

export interface AiConfig {
  dshHome: string;
  dshBin: string;
  profile: string;
  provider: string;
  model: string;
  reasoningEffort: string;
  maxTokens?: number;
  apiKey: string;
  baseUrl: string;
  workspace: string;
  initializeTimeoutMs?: number;
}

export interface AiStatus {
  configured: boolean;
  missing: string[];
  profile: string;
  provider: string;
  model: string;
  dshHomeConfigured: boolean;
  dshBinConfigured: boolean;
  apiKeyProvided: boolean;
  hint?: string;
}

export interface AiChatInput {
  message: string;
  sessionId?: string;
  context?: string;
  systemPrompt?: string;
  workspace?: string;
  rawPrompt?: boolean;
  shouldCancel?: () => boolean;
  onDelta?: (text: string) => void;
}

export interface AiControlInput {
  sessionId: string;
  message: string;
  workspace?: string;
}

export interface AiChatResult {
  sessionId: string;
  reply: string;
  finishReason: string | null;
}

function positiveInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function loadAiConfig(): AiConfig {
  const env = process.env;
  const config: AiConfig = {
    dshHome: env.DSH_HOME?.trim() || '',
    dshBin: env.DSH_BIN?.trim() || '',
    profile: env.DSH_PROFILE?.trim() || 'sdk',
    provider: env.DSH_PROVIDER?.trim() || 'deepseek-official',
    model: env.DSH_MODEL?.trim() || 'deepseek-v4-flash',
    reasoningEffort: env.DSH_REASONING_EFFORT?.trim() || '',
    maxTokens: positiveInt(env.DSH_MAX_TOKENS),
    apiKey: env.DEEPSEEK_API_KEY?.trim() || '',
    baseUrl: env.DEEPSEEK_BASE_URL?.trim() || '',
    workspace: env.DSH_WORKSPACE?.trim() || resolve(serverDir, 'data/ai-workspace'),
    initializeTimeoutMs: positiveInt(env.DSH_INITIALIZE_TIMEOUT_MS) ?? 30_000,
  };
  return config;
}

export function missingAiConfig(config: AiConfig): string[] {
  const missing: string[] = [];
  if (!config.dshHome) missing.push('DSH_HOME');
  return missing;
}

const SYSTEM_PROMPT = [
  '你是「VulnSight 项目监控看板」内置的 AI 分析助手，服务对象是项目管理员。',
  '请严格基于下方提供的看板数据快照回答，使用简体中文，结论先行，必要时使用列表并给出可执行建议。',
  '不要编造快照中不存在的数据；数据不足时请明确说明。',
].join('\n');

export function buildChatPrompt(
  context: string | undefined,
  message: string,
  systemPrompt: string = SYSTEM_PROMPT,
  contextLabel = '看板数据快照',
  messageLabel = '管理员问题',
): string {
  const snapshot = context || '（暂无快照数据）';
  return `${systemPrompt}\n\n【${contextLabel}】\n${snapshot}\n\n【${messageLabel}】\n${message}`;
}

/** Pull streamed assistant text deltas out of the SDK's session.event notifications. */
function extractDeltaText(notification: HarnessNotification, sessionId: string): string {
  if (notification.method !== 'session.event') return '';
  const params = notification.params as {
    sessionId?: unknown;
    event?: { type?: unknown; data?: { chunk?: { type?: unknown; text?: unknown } } };
  };
  if (params.sessionId !== sessionId) return '';
  const event = params.event;
  if (!event || event.type !== 'assistant/chunk') return '';
  const chunk = event.data?.chunk;
  if (!chunk || chunk.type !== 'text-delta' || typeof chunk.text !== 'string') return '';
  return chunk.text;
}

export class AiService {
  private harnesses = new Map<string, DeepSeekHarness>();
  private activeSessions = new Map<string, string | undefined>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly configLoader: () => AiConfig = loadAiConfig) {}

  status(): AiStatus {
    const config = this.configLoader();
    const missing = missingAiConfig(config);
    return {
      configured: missing.length === 0,
      missing,
      profile: config.profile,
      provider: config.provider,
      model: config.model,
      dshHomeConfigured: Boolean(config.dshHome),
      dshBinConfigured: Boolean(config.dshBin),
      apiKeyProvided: Boolean(config.apiKey),
      ...(missing.length > 0
        ? {
            hint: '请在后端 .env 中配置 DSH_HOME（以及 DSH_BIN / DEEPSEEK_API_KEY），然后重启服务。',
          }
        : {}),
    };
  }

  private ensureHarness(workspaceOverride?: string): DeepSeekHarness {
    const config = this.configLoader();
    const workspace = workspaceOverride || config.workspace;
    const cached = this.harnesses.get(workspace);
    if (cached) return cached;
    mkdirSync(workspace, { recursive: true });

    const options: DeepSeekHarnessOptions = {
      dshHome: config.dshHome,
      ...(config.dshBin ? { dshBin: config.dshBin } : {}),
      profile: config.profile,
      provider: config.provider,
      model: config.model,
      ...(config.reasoningEffort
        ? {
            reasoningEffort: config.reasoningEffort as DeepSeekHarnessOptions['reasoningEffort'],
          }
        : {}),
      ...(config.maxTokens ? { maxTokens: config.maxTokens } : {}),
      cwd: workspace,
      processCwd: workspace,
      initializeTimeoutMs: config.initializeTimeoutMs,
      env: {
        ...process.env,
        ...(config.apiKey ? { DEEPSEEK_API_KEY: config.apiKey } : {}),
        ...(config.baseUrl ? { DEEPSEEK_BASE_URL: config.baseUrl } : {}),
      },
      onUserQuestion: async () => ({ cancelled: true }),
    };
    const harness = new DeepSeekHarness(options);
    this.harnesses.set(workspace, harness);
    return harness;
  }

  /** Serialize turns so one shared runtime handles requests predictably. */
  private async acquire(): Promise<() => void> {
    let release!: () => void;
    const current = new Promise<void>((resolveFn) => {
      release = resolveFn;
    });
    const previous = this.queue;
    this.queue = previous.then(() => current);
    await previous;
    return release;
  }

  async chat(input: AiChatInput): Promise<AiChatResult> {
    const release = await this.acquire();
    const sessionId = input.sessionId ?? `web-${randomUUID().replaceAll('-', '')}`;
    try {
      if (input.shouldCancel?.()) {
        return { sessionId, reply: '', finishReason: 'aborted' };
      }
      const harness = this.ensureHarness(input.workspace);
      let prompt = input.message;
      if (!input.rawPrompt && (!input.sessionId || input.context !== undefined)) {
        prompt = input.workspace
          ? buildChatPrompt(input.context, input.message, input.systemPrompt, '项目资料', '项目成员问题')
          : buildChatPrompt(input.context?.slice(0, 14_000), input.message, input.systemPrompt);
      }
      let streamed = '';
      this.activeSessions.set(sessionId, input.workspace);
      try {
        const result = await harness.run(prompt, {
          sessionId,
          timeZone: 'Asia/Shanghai',
          onNotification: (notification) => {
            if (input.shouldCancel?.()) return;
            const text = extractDeltaText(notification, sessionId);
            if (!text) return;
            streamed += text;
            input.onDelta?.(text);
          },
        });
        if (input.shouldCancel?.()) {
          return { sessionId: result.sessionId, reply: '', finishReason: 'aborted' };
        }
        const reply = result.finalResponse || streamed;
        return {
          sessionId: result.sessionId,
          reply,
          finishReason: result.finishReason,
        };
      } finally {
        if (this.activeSessions.get(sessionId) === input.workspace) {
          this.activeSessions.delete(sessionId);
        }
      }
    } finally {
      release();
    }
  }

  /**
   * Send out-of-band native control input (for example `/goal pause`) to a running session.
   * No-op when no real chat turn is active for the session (for example in mocked tests).
   */
  async controlSession(input: AiControlInput): Promise<{ reply: string; finishReason: string | null } | undefined> {
    if (!this.activeSessions.has(input.sessionId)) return undefined;
    const harness = this.ensureHarness(input.workspace ?? this.activeSessions.get(input.sessionId));
    const result = await harness.run(input.message, {
      sessionId: input.sessionId,
      timeZone: 'Asia/Shanghai',
    });
    return { reply: result.finalResponse, finishReason: result.finishReason };
  }

  settings() {
    return harnessSettings(this.configLoader());
  }

  async updateSettings(change: unknown) {
    const release = await this.acquire();
    try {
      harnessSettings(this.configLoader(), change);
      await this.close();
      return this.settings();
    } finally {
      release();
    }
  }

  async close(): Promise<void> {
    const harnesses = [...this.harnesses.values()];
    this.harnesses.clear();
    for (const harness of harnesses) {
      await harness.close();
    }
  }
}
