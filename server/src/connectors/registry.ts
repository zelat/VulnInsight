import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serverDir } from '../config.js';

export interface JsonSchema {
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  format?: string;
  examples?: unknown[];
  'ui:placeholder'?: string;
  'ui:widget'?: string;
  [key: string]: unknown;
}

export interface ConnectorCapability {
  name: string;
  targetTypes?: string[];
  inputs?: string[];
  produces?: string[];
  inputsSchema?: JsonSchema;
}

export interface ConnectorDefinition {
  name: string;
  slug: string;
  version: string;
  image: string;
  author?: string;
  pricingTier?: string[];
  shortDescription?: string;
  description?: string;
  homepage?: string;
  repositoryUrl?: string;
  supportUrl?: string;
  capabilities: ConnectorCapability[];
  agentTool?: boolean;
  configSchema?: JsonSchema;
  resourceDefaults?: Partial<ResourceDefaults>;
  logo?: string;
  [key: string]: unknown;
}

export interface ResourceDefaults {
  cpu: string;
  memory: string;
  timeoutSeconds: number;
}

export interface ConnectorManifest {
  generatedAt?: string;
  connectors: ConnectorDefinition[];
}

export const DEFAULT_RESOURCE_DEFAULTS: ResourceDefaults = {
  cpu: '500m',
  memory: '512Mi',
  timeoutSeconds: 600,
};

const CPU_PATTERN = /^[0-9]+(\.[0-9]+)?m?$/;
const MEMORY_PATTERN = /^[0-9]+(Mi|Gi|Ki|M|G|K)?$/;

export interface ValidationResult {
  ok: boolean;
  value: Record<string, unknown>;
  errors: string[];
}

function cloneDefault(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => cloneDefault(item));
  if (value && typeof value === 'object') return { ...(value as Record<string, unknown>) };
  return value;
}

function typeName(value: unknown): string {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  return typeof value;
}

function validateValue(
  schema: JsonSchema,
  value: unknown,
  path: string,
  errors: string[],
): unknown {
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path} 必须是 ${schema.enum.map((item) => String(item)).join(' / ')} 之一`);
    return value;
  }
  const expected = schema.type;
  if (expected === 'string') {
    if (typeof value !== 'string') {
      errors.push(`${path} 必须是字符串`);
      return value;
    }
    if (schema.format === 'uri' && value.trim()) {
      try {
        const parsed = new URL(value);
        if (!parsed.protocol) throw new Error('no protocol');
      } catch {
        errors.push(`${path} 必须是有效的 URL`);
      }
    }
    return value;
  }
  if (expected === 'boolean') {
    if (typeof value !== 'boolean') {
      errors.push(`${path} 必须是布尔值`);
    }
    return value;
  }
  if (expected === 'number' || expected === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`${path} 必须是数字`);
    } else if (expected === 'integer' && !Number.isInteger(value)) {
      errors.push(`${path} 必须是整数`);
    }
    return value;
  }
  if (expected === 'array') {
    if (!Array.isArray(value)) {
      errors.push(`${path} 必须是数组`);
      return value;
    }
    if (schema.items) {
      return value.map((item, index) =>
        validateValue(schema.items!, item, `${path}[${index}]`, errors),
      );
    }
    return value;
  }
  if (expected === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`${path} 必须是对象`);
      return value;
    }
    return validateObject(schema, value as Record<string, unknown>, path, errors);
  }
  return value;
}

function validateObject(
  schema: JsonSchema,
  raw: Record<string, unknown>,
  label: string,
  errors: string[],
): Record<string, unknown> {
  const properties = schema.properties ?? {};
  const output: Record<string, unknown> = {};
  for (const [key, propSchema] of Object.entries(properties)) {
    const rawValue = raw[key];
    if (rawValue === undefined) {
      if (propSchema.default !== undefined) {
        output[key] = cloneDefault(propSchema.default);
      }
      continue;
    }
    output[key] = validateValue(propSchema, rawValue, `${label}.${key}`, errors);
  }
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(raw)) {
      if (!(key in properties)) {
        errors.push(`${label}.${key} 不是受支持的配置项`);
      }
    }
  }
  for (const key of schema.required ?? []) {
    const value = output[key];
    const missing =
      value === undefined ||
      value === null ||
      (typeof value === 'string' && value.trim() === '');
    if (missing) {
      const title = properties[key]?.title;
      errors.push(`缺少必填项：${title ? `${title} (${key})` : key}`);
    }
  }
  return output;
}

export function validateAgainstSchema(
  schema: JsonSchema | undefined,
  raw: unknown,
  label: string,
): ValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, value: {}, errors: [`${label} 必须是对象`] };
  }
  const value = validateObject(schema ?? { type: 'object' }, raw as Record<string, unknown>, label, errors);
  return { ok: errors.length === 0, value, errors };
}

export function schemaDefaults(schema: JsonSchema | undefined): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(schema?.properties ?? {})) {
    if (prop.default !== undefined) result[key] = cloneDefault(prop.default);
  }
  return result;
}

export function schemaSecretKeys(schema: JsonSchema | undefined): string[] {
  const keys: string[] = [];
  for (const [key, prop] of Object.entries(schema?.properties ?? {})) {
    if (prop['ui:widget'] === 'password') keys.push(key);
  }
  return keys;
}

export function parseResourceDefaults(entry: ConnectorDefinition): ResourceDefaults {
  const raw = entry.resourceDefaults;
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_RESOURCE_DEFAULTS };
  const cpu =
    typeof raw.cpu === 'string' && CPU_PATTERN.test(raw.cpu)
      ? raw.cpu
      : DEFAULT_RESOURCE_DEFAULTS.cpu;
  const memory =
    typeof raw.memory === 'string' && MEMORY_PATTERN.test(raw.memory)
      ? raw.memory
      : DEFAULT_RESOURCE_DEFAULTS.memory;
  const timeoutSeconds =
    typeof raw.timeoutSeconds === 'number' &&
    Number.isInteger(raw.timeoutSeconds) &&
    raw.timeoutSeconds > 0
      ? raw.timeoutSeconds
      : DEFAULT_RESOURCE_DEFAULTS.timeoutSeconds;
  return { cpu, memory, timeoutSeconds };
}

/** Registry backed by the oasm-connectors manifest (a curated subset for this portal). */
export class ConnectorRegistry {
  private readonly connectors = new Map<string, ConnectorDefinition>();
  private readonly defaults = new Map<string, ResourceDefaults>();
  readonly warnings: string[] = [];

  constructor(manifestPath?: string) {
    const file =
      manifestPath ??
      process.env.CONNECTOR_MANIFEST?.trim() ??
      resolve(serverDir, 'resources/connectors/manifest.json');
    if (!existsSync(file)) {
      this.warnings.push(`Connector manifest not found at ${file}`);
      return;
    }
    let manifest: ConnectorManifest;
    try {
      manifest = JSON.parse(readFileSync(file, 'utf8')) as ConnectorManifest;
    } catch {
      this.warnings.push(`Connector manifest at ${file} contains invalid JSON`);
      return;
    }
    if (!Array.isArray(manifest.connectors) || manifest.connectors.length === 0) {
      this.warnings.push(`Connector manifest at ${file} has no connectors`);
      return;
    }
    for (const entry of manifest.connectors) {
      if (!entry || typeof entry.slug !== 'string' || !entry.slug.trim()) continue;
      if (!entry.image || !entry.name) continue;
      if (!Array.isArray(entry.capabilities)) entry.capabilities = [];
      this.connectors.set(entry.slug, entry);
      this.defaults.set(entry.slug, parseResourceDefaults(entry));
    }
  }

  list(): ConnectorDefinition[] {
    return Array.from(this.connectors.values());
  }

  get(slug: string): ConnectorDefinition | undefined {
    return this.connectors.get(slug);
  }

  getResourceDefaults(slug: string): ResourceDefaults {
    return this.defaults.get(slug) ?? { ...DEFAULT_RESOURCE_DEFAULTS };
  }

  getCapability(slug: string, name?: string): ConnectorCapability | undefined {
    const connector = this.get(slug);
    if (!connector) return undefined;
    if (!name) return connector.capabilities[0];
    return connector.capabilities.find((capability) => capability.name === name);
  }

  validateConfig(slug: string, raw: unknown): ValidationResult {
    const connector = this.get(slug);
    if (!connector) return { ok: false, value: {}, errors: ['连接器不存在'] };
    return validateAgainstSchema(connector.configSchema, raw, 'config');
  }

  validateInputs(slug: string, capabilityName: string | undefined, raw: unknown): ValidationResult {
    const capability = this.getCapability(slug, capabilityName);
    if (!capability) return { ok: false, value: {}, errors: ['连接器能力不存在'] };
    return validateAgainstSchema(capability.inputsSchema, raw, 'inputs');
  }

  secretKeys(slug: string): string[] {
    return schemaSecretKeys(this.get(slug)?.configSchema);
  }
}
