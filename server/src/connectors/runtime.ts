import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import type { ConnectorCapability, ConnectorDefinition, ResourceDefaults } from './registry.js';

const here = dirname(fileURLToPath(import.meta.url));
const defaultProtoPath = resolve(here, '../../resources/connectors/connector.proto');

export type ConnectorSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface ConnectorFinding {
  name: string;
  severity: ConnectorSeverity;
  tags: string[];
  references: string[];
  cveId: string[];
  cweId: string[];
  cvssScore: number;
  cvssMetrics: string;
  epssScore: number;
  vprScore: number;
  solution: string;
  matchedAt: string;
  host: string;
  ip: string;
  description: string;
  synopsis: string;
  ports: string[];
  filePath: string;
  lineStart: number;
  lineEnd: number;
  commit: string;
  packageName: string;
  installedVersion: string;
  fixedVersion: string;
  fingerprint: string;
}

export interface ConnectorRunRequest {
  jobId: string;
  connector: ConnectorDefinition;
  capability: ConnectorCapability;
  config: Record<string, unknown>;
  inputs: Record<string, unknown>;
  profileName: string;
}

export interface ConnectorRunResult {
  findings: ConnectorFinding[];
  startedAt: string;
  finishedAt: string;
  warnings: string[];
}

export type ConnectorRunErrorCode = 'failed' | 'timeout' | 'canceled' | 'unavailable';

export class ConnectorRunError extends Error {
  readonly code: ConnectorRunErrorCode;
  constructor(message: string, code: ConnectorRunErrorCode = 'failed') {
    super(message);
    this.name = 'ConnectorRunError';
    this.code = code;
  }
}

export interface ConnectorRuntimeOptions {
  dockerBin?: string;
  /** Host/IP connector containers dial back to. Defaults to host.docker.internal. */
  grpcAdvertiseHost?: string;
  /** Fixed gRPC listen port (0 = ephemeral). */
  grpcPort?: number;
  protoPath?: string;
  maxFindings?: number;
  now?: () => Date;
}

interface PendingExecution {
  executionId: string;
  jobId: string;
  tool: string;
  token: string;
  image: string;
  category: string;
  traceId: string;
  inputs: Record<string, string>;
  config: Record<string, unknown>;
  containerName: string;
  findings: ConnectorFinding[];
  warnings: string[];
  settled: boolean;
  call?: grpc.ServerDuplexStream<unknown, unknown>;
  timer?: NodeJS.Timeout;
  child?: ChildProcess;
  logTail: string;
  startedAt: string;
  resolve: (result: ConnectorRunResult) => void;
  reject: (error: Error) => void;
}

interface RawFinding {
  name?: string;
  severity?: string;
  tags?: string[];
  references?: string[];
  cveId?: string[];
  cweId?: string[];
  cvssScore?: number;
  cvssMetrics?: string;
  epssScore?: number;
  vprScore?: number;
  solution?: string;
  matchedAt?: string;
  host?: string;
  ip?: string;
  description?: string;
  synopsis?: string;
  ports?: string[];
  filePath?: string;
  lineStart?: number;
  lineEnd?: number;
  commit?: string;
  packageName?: string;
  installedVersion?: string;
  fixedVersion?: string;
  fingerprint?: string;
}

const MAX_LOG_TAIL = 8000;

export function normalizeSeverity(value: unknown): ConnectorSeverity {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (key === 'critical' || key === '严重' || key === '致命') return 'critical';
  if (key === 'high' || key === '高危' || key === '高') return 'high';
  if (key === 'medium' || key === 'moderate' || key === '中危' || key === '中') return 'medium';
  if (key === 'low' || key === '低危' || key === '低') return 'low';
  return 'info';
}

function toFinding(raw: RawFinding): ConnectorFinding {
  return {
    name: String(raw.name ?? '').slice(0, 500),
    severity: normalizeSeverity(raw.severity),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String).slice(0, 50) : [],
    references: Array.isArray(raw.references) ? raw.references.map(String).slice(0, 50) : [],
    cveId: Array.isArray(raw.cveId) ? raw.cveId.map(String).slice(0, 50) : [],
    cweId: Array.isArray(raw.cweId) ? raw.cweId.map(String).slice(0, 50) : [],
    cvssScore: Number(raw.cvssScore) || 0,
    cvssMetrics: String(raw.cvssMetrics ?? ''),
    epssScore: Number(raw.epssScore) || 0,
    vprScore: Number(raw.vprScore) || 0,
    solution: String(raw.solution ?? ''),
    matchedAt: String(raw.matchedAt ?? ''),
    host: String(raw.host ?? ''),
    ip: String(raw.ip ?? ''),
    description: String(raw.description ?? ''),
    synopsis: String(raw.synopsis ?? ''),
    ports: Array.isArray(raw.ports) ? raw.ports.map(String).slice(0, 50) : [],
    filePath: String(raw.filePath ?? ''),
    lineStart: Number(raw.lineStart) || 0,
    lineEnd: Number(raw.lineEnd) || 0,
    commit: String(raw.commit ?? ''),
    packageName: String(raw.packageName ?? ''),
    installedVersion: String(raw.installedVersion ?? ''),
    fixedVersion: String(raw.fixedVersion ?? ''),
    fingerprint: String(raw.fingerprint ?? ''),
  };
}

function cpuToDocker(cpu: string): string {
  if (cpu.endsWith('m')) {
    const millis = Number(cpu.slice(0, -1));
    if (Number.isFinite(millis) && millis > 0) return String(millis / 1000);
  }
  return cpu;
}

function envKeyForInput(name: string): string {
  return `INPUT_${name.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase()}`;
}

function stringifyInput(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value ?? '');
}

function appendTail(current: string, chunk: Buffer): string {
  const next = current + chunk.toString('utf8');
  return next.length > MAX_LOG_TAIL ? next.slice(next.length - MAX_LOG_TAIL) : next;
}

const GRPC_MAX_MESSAGE_BYTES = 32 * 1024 * 1024;

interface LoadedProto {
  service: grpc.ServiceDefinition;
}

function loadConnectorProto(protoPath: string): LoadedProto {
  const definition = protoLoader.loadSync(protoPath, {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  const loaded = grpc.loadPackageDefinition(definition) as unknown as {
    connector: { ConnectorService: { service: grpc.ServiceDefinition } };
  };
  return { service: loaded.connector.ConnectorService.service };
}

/**
 * Minimal connector worker compatible with the oasm-connectors gRPC protocol.
 * It hosts the worker-side streaming service, runs connector containers with
 * Docker, feeds them ExecuteJob messages and collects streamed findings.
 */
export class ConnectorRuntime {
  private readonly dockerBin: string;
  private readonly advertiseHost: string;
  private readonly requestedPort: number;
  private readonly protoPath: string;
  private readonly maxFindings: number;
  private readonly nowFn: () => Date;
  private readonly pending = new Map<string, PendingExecution>();
  private server: grpc.Server | null = null;
  private serverPort = 0;
  private starting: Promise<number> | null = null;
  private closed = false;

  constructor(options: ConnectorRuntimeOptions = {}) {
    this.dockerBin = options.dockerBin ?? process.env.CONNECTOR_DOCKER_BIN?.trim() ?? 'docker';
    this.advertiseHost =
      options.grpcAdvertiseHost ??
      process.env.CONNECTOR_GRPC_HOST?.trim() ??
      'host.docker.internal';
    const envPort = Number(process.env.CONNECTOR_GRPC_PORT ?? '');
    this.requestedPort =
      options.grpcPort ?? (Number.isInteger(envPort) && envPort >= 0 ? envPort : 0);
    this.protoPath = options.protoPath ?? defaultProtoPath;
    this.maxFindings = options.maxFindings ?? 10_000;
    this.nowFn = options.now ?? (() => new Date());
  }

  private ensureServer(): Promise<number> {
    if (this.closed) return Promise.reject(new ConnectorRunError('连接器运行器已关闭', 'unavailable'));
    if (this.serverPort > 0) return Promise.resolve(this.serverPort);
    if (this.starting) return this.starting;
    this.starting = new Promise<number>((resolvePort, rejectPort) => {
      let service: grpc.ServiceDefinition;
      try {
        service = loadConnectorProto(this.protoPath).service;
      } catch (error) {
        rejectPort(
          new ConnectorRunError(
            `加载连接器协议失败：${error instanceof Error ? error.message : String(error)}`,
            'unavailable',
          ),
        );
        return;
      }
      const server = new grpc.Server({
        'grpc.max_receive_message_length': GRPC_MAX_MESSAGE_BYTES,
        'grpc.max_send_message_length': GRPC_MAX_MESSAGE_BYTES,
      });
      const connectImpl = (call: grpc.ServerDuplexStream<unknown, unknown>) => {
        this.handleStream(call);
      };
      server.addService(service, { connect: connectImpl });
      const address = `0.0.0.0:${this.requestedPort}`;
      server.bindAsync(address, grpc.ServerCredentials.createInsecure(), (error, port) => {
        if (error) {
          rejectPort(new ConnectorRunError(`启动连接器 gRPC 服务失败：${error.message}`, 'unavailable'));
          return;
        }
        this.server = server;
        this.serverPort = port;
        resolvePort(port);
      });
    }).catch((error) => {
      this.starting = null;
      throw error;
    });
    return this.starting;
  }

  private write(stream: grpc.ServerDuplexStream<unknown, unknown>, message: unknown): void {
    try {
      stream.write(message);
    } catch {
      // Stream may already be closed; execution finish/child exit handles failure.
    }
  }

  private handleStream(call: grpc.ServerDuplexStream<unknown, unknown>): void {
    let currentExecutionId: string | null = null;
    call.on('data', (raw: unknown) => {
      const msg = raw as {
        register?: { token?: string; executionId?: string; jobId?: string; tool?: string };
        result?: { executionId?: string; findings?: RawFinding[]; isError?: boolean; data?: Buffer };
        done?: { executionId?: string; error?: string };
      };
      if (msg.register) {
        const register = msg.register;
        const pending = register.executionId ? this.pending.get(register.executionId) : undefined;
        if (
          !pending ||
          pending.settled ||
          pending.call ||
          register.token !== pending.token ||
          register.tool !== pending.tool
        ) {
          this.write(call, { registerAck: { accepted: false, reason: 'invalid execution token' } });
          call.end();
          return;
        }
        pending.call = call;
        currentExecutionId = pending.executionId;
        this.write(call, { registerAck: { accepted: true, reason: '' } });
        this.write(call, {
          execute: {
            executionId: pending.executionId,
            jobId: pending.jobId,
            tool: pending.tool,
            image: pending.image,
            traceId: pending.traceId,
            inputs: pending.inputs,
            config: { oasm_config: JSON.stringify(pending.config) },
            category: pending.category,
          },
        });
        return;
      }
      if (msg.result) {
        const pending = msg.result.executionId ? this.pending.get(msg.result.executionId) : undefined;
        if (!pending || pending.settled) return;
        if (msg.result.isError && msg.result.data) {
          const warning = Buffer.from(msg.result.data).toString('utf8').slice(0, 1000);
          if (warning) pending.warnings.push(warning);
          return;
        }
        const list = Array.isArray(msg.result.findings) ? msg.result.findings : [];
        for (const item of list) {
          if (pending.findings.length >= this.maxFindings) {
            pending.warnings.push(`发现数量超出上限 ${this.maxFindings}，后续结果已忽略`);
            break;
          }
          pending.findings.push(toFinding(item));
        }
        return;
      }
      if (msg.done) {
        const pending = msg.done.executionId ? this.pending.get(msg.done.executionId) : undefined;
        if (!pending || pending.settled) return;
        const errorText = typeof msg.done.error === 'string' ? msg.done.error.trim() : '';
        if (errorText) {
          this.settle(pending, { ok: false, message: `连接器执行失败：${errorText}` });
        } else {
          const finishedAt = this.nowFn().toISOString();
          this.settle(pending, {
            ok: true,
            result: {
              findings: pending.findings,
              startedAt: pending.startedAt,
              finishedAt,
              warnings: pending.warnings,
            },
          });
        }
      }
    });
    call.on('error', (error: Error) => {
      if (!currentExecutionId) return;
      const pending = this.pending.get(currentExecutionId);
      if (!pending || pending.settled) return;
      this.settle(pending, { ok: false, message: `连接器连接中断：${error.message}` });
    });
  }

  private settle(
    pending: PendingExecution,
    outcome:
      | { ok: true; result: ConnectorRunResult }
      | { ok: false; message: string; code?: ConnectorRunErrorCode },
  ): void {
    if (pending.settled) return;
    pending.settled = true;
    if (pending.timer) clearTimeout(pending.timer);
    this.pending.delete(pending.executionId);
    try {
      pending.call?.end();
    } catch {
      // ignore
    }
    this.killContainer(pending.containerName);
    try {
      pending.child?.kill('SIGTERM');
    } catch {
      // ignore
    }
    if (outcome.ok) {
      pending.resolve(outcome.result);
    } else {
      pending.reject(new ConnectorRunError(outcome.message, outcome.code ?? 'failed'));
    }
  }

  private killContainer(containerName: string): void {
    try {
      const child = spawn(this.dockerBin, ['rm', '-f', containerName], {
        stdio: 'ignore',
        detached: false,
      });
      child.on('error', () => undefined);
      child.unref();
    } catch {
      // ignore
    }
  }

  private buildDockerArgs(pending: PendingExecution, defaults: ResourceDefaults, advertise: string): string[] {
    const args = [
      'run',
      '--rm',
      '--name',
      pending.containerName,
      '--read-only',
      '--tmpfs',
      '/tmp:rw,size=1g',
      '--pids-limit',
      '1024',
      '--security-opt',
      'no-new-privileges',
      '--add-host',
      'host.docker.internal:host-gateway',
      '--cpus',
      cpuToDocker(defaults.cpu),
      '--memory',
      defaults.memory,
      '-e',
      `WORKER_GRPC_ADDR=${advertise}`,
      '-e',
      `WORKER_TOKEN=${pending.token}`,
      '-e',
      `EXECUTION_ID=${pending.executionId}`,
      '-e',
      `JOB_ID=${pending.jobId}`,
      '-e',
      `TOOL=${pending.tool}`,
      '-e',
      `TRACE_ID=${pending.traceId}`,
      '-e',
      'HOME=/tmp',
      '-e',
      'XDG_CACHE_HOME=/tmp/.cache',
      '-e',
      'WORKER_EGRESS_PROXY=off',
      '-e',
      `OASM_CONFIG=${JSON.stringify(pending.config)}`,
    ];
    for (const [key, value] of Object.entries(pending.inputs)) {
      args.push('-e', `${envKeyForInput(key)}=${value}`);
    }
    // Trivy keeps its databases in a shared persisted volume (see its Dockerfile).
    if (pending.tool === 'trivy' || pending.image.includes('connector-trivy')) {
      args.push('-v', 'vulnsight-connector-trivy-cache:/var/cache/oasm-trivy');
    }
    args.push(pending.image);
    return args;
  }

  /**
   * Start a connector execution. The returned promise resolves once the
   * connector stream reports Done; failures and timeouts reject with a
   * ConnectorRunError.
   */
  runJob(request: ConnectorRunRequest): { executionId: string; promise: Promise<ConnectorRunResult> } {
    const executionId = request.jobId || randomUUID();
    const startedAt = this.nowFn().toISOString();
    let resolveFn!: (result: ConnectorRunResult) => void;
    let rejectFn!: (error: Error) => void;
    const promise = new Promise<ConnectorRunResult>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const inputs: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.inputs ?? {})) {
      if (value === undefined || value === null) continue;
      inputs[key] = stringifyInput(value);
    }
    const token = randomBytes(24).toString('hex');
    const containerName = `vulnsight-connector-${executionId.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40)}`;
    const pending: PendingExecution = {
      executionId,
      jobId: request.jobId,
      tool: request.connector.slug,
      token,
      image: request.connector.image,
      category: request.capability.name,
      traceId: randomUUID(),
      inputs,
      config: request.config,
      containerName,
      findings: [],
      warnings: [],
      settled: false,
      logTail: '',
      startedAt,
      resolve: resolveFn,
      reject: rejectFn,
    };
    this.pending.set(executionId, pending);

    void this.ensureServer()
      .then((port) => {
        if (pending.settled) return;
        if (this.closed) {
          this.settle(pending, { ok: false, message: '连接器运行器已关闭', code: 'unavailable' });
          return;
        }
        const defaults = {
          ...(request.connector.resourceDefaults as Partial<ResourceDefaults> | undefined),
        };
        const resourceDefaults: ResourceDefaults = {
          cpu:
            typeof defaults.cpu === 'string' && /^[0-9]+(\.[0-9]+)?m?$/.test(defaults.cpu)
              ? defaults.cpu
              : '500m',
          memory:
            typeof defaults.memory === 'string' && /^[0-9]+(Mi|Gi|Ki|M|G|K)?$/.test(defaults.memory)
              ? defaults.memory
              : '512Mi',
          timeoutSeconds:
            typeof defaults.timeoutSeconds === 'number' &&
            Number.isInteger(defaults.timeoutSeconds) &&
            defaults.timeoutSeconds > 0
              ? defaults.timeoutSeconds
              : 600,
        };
        const advertise = `${this.advertiseHost}:${port}`;
        const args = this.buildDockerArgs(pending, resourceDefaults, advertise);
        let child: ChildProcess;
        try {
          child = spawn(this.dockerBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (error) {
          this.settle(pending, {
            ok: false,
            message: `启动连接器容器失败：${error instanceof Error ? error.message : String(error)}`,
            code: 'unavailable',
          });
          return;
        }
        pending.child = child;
        child.stderr?.on('data', (chunk: Buffer) => {
          pending.logTail = appendTail(pending.logTail, chunk);
        });
        child.stdout?.on('data', (chunk: Buffer) => {
          pending.logTail = appendTail(pending.logTail, chunk);
        });
        child.on('error', (error: NodeJS.ErrnoException) => {
          if (pending.settled) return;
          const message =
            error.code === 'ENOENT'
              ? `无法执行 ${this.dockerBin}，请确认已安装 Docker 或在后端配置中设置 CONNECTOR_DOCKER_BIN`
              : `启动连接器容器失败：${error.message}`;
          this.settle(pending, { ok: false, message, code: 'unavailable' });
        });
        child.on('exit', (code, signal) => {
          if (pending.settled) return;
          const tail = pending.logTail.trim();
          const detail = tail ? `：${tail.slice(-1200)}` : '';
          this.settle(pending, {
            ok: false,
            message: `连接器进程提前退出（${signal ?? `退出码 ${code}`}）${detail}`,
          });
        });
        pending.timer = setTimeout(() => {
          if (pending.settled) return;
          this.settle(pending, {
            ok: false,
            message: `连接器执行超时（超过 ${resourceDefaults.timeoutSeconds} 秒）`,
            code: 'timeout',
          });
        }, resourceDefaults.timeoutSeconds * 1000);
      })
      .catch((error) => {
        if (pending.settled) return;
        this.settle(pending, {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
          code: 'unavailable',
        });
      });

    return { executionId, promise };
  }

  cancel(executionId: string): boolean {
    const pending = this.pending.get(executionId);
    if (!pending || pending.settled) return false;
    try {
      pending.call?.write({ cancel: { executionId } });
    } catch {
      // ignore
    }
    this.settle(pending, { ok: false, message: '任务已取消', code: 'canceled' });
    return true;
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const pending of Array.from(this.pending.values())) {
      this.settle(pending, { ok: false, message: '服务正在关闭', code: 'canceled' });
    }
    const server = this.server;
    this.server = null;
    this.serverPort = 0;
    this.starting = null;
    if (server) {
      await new Promise<void>((resolveClose) => {
        server.tryShutdown(() => resolveClose());
        setTimeout(resolveClose, 500).unref();
      });
    }
  }
}
