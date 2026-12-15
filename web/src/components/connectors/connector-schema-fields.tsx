import type { ConnectorSchemaProperty } from '../../lib/types';
import { cn } from '../../lib/utils';

export type SchemaFormState = Record<string, string | boolean | string[]>;

const OPTION_LABELS: Record<string, string> = {
  vuln: '漏洞',
  misconfig: '配置问题',
  secret: '密钥泄露',
  license: '许可证',
  info: '信息',
  low: '低危',
  medium: '中危',
  high: '高危',
  critical: '严重',
  domain: '域名',
  ip: 'IP',
  cidr: 'CIDR',
  git_org: 'Git 仓库',
};

function isStringArrayField(prop: ConnectorSchemaProperty): boolean {
  return prop.type === 'array' && prop.items?.type !== undefined && !prop.items.enum;
}

function isEnumArrayField(prop: ConnectorSchemaProperty): boolean {
  return prop.type === 'array' && Array.isArray(prop.items?.enum);
}

export function schemaEntries(
  schema: ConnectorSchemaProperty | undefined,
): Array<[string, ConnectorSchemaProperty]> {
  return Object.entries(schema?.properties ?? {});
}

export function buildInitialSchemaState(
  schema: ConnectorSchemaProperty | undefined,
  existing?: Record<string, unknown>,
): SchemaFormState {
  const state: SchemaFormState = {};
  for (const [key, prop] of schemaEntries(schema)) {
    const raw = existing && key in existing ? existing[key] : prop.default;
    if (prop.type === 'boolean') {
      state[key] = typeof raw === 'boolean' ? raw : Boolean(prop.default ?? false);
    } else if (isEnumArrayField(prop)) {
      const list = Array.isArray(raw) ? raw.map(String) : [];
      state[key] = list;
    } else if (isStringArrayField(prop)) {
      state[key] = Array.isArray(raw) ? raw.map(String).join(', ') : '';
    } else if (prop.type === 'array') {
      const list = Array.isArray(raw) ? raw.map(String) : [];
      state[key] = list.join(', ');
    } else if (raw !== undefined && raw !== null) {
      state[key] = String(raw);
    } else {
      state[key] = '';
    }
  }
  return state;
}

export function buildSchemaPayload(
  schema: ConnectorSchemaProperty | undefined,
  state: SchemaFormState,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, prop] of schemaEntries(schema)) {
    const value = state[key];
    if (prop.type === 'boolean') {
      payload[key] = Boolean(value);
      continue;
    }
    if (isEnumArrayField(prop)) {
      payload[key] = Array.isArray(value) ? value.map(String) : [];
      continue;
    }
    if (isStringArrayField(prop) || prop.type === 'array') {
      const text = Array.isArray(value) ? value.join(', ') : String(value ?? '');
      payload[key] = text
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean);
      continue;
    }
    const text = typeof value === 'string' ? value.trim() : value === undefined ? '' : String(value);
    if (prop.type === 'number' || prop.type === 'integer') {
      if (text === '') continue;
      payload[key] = Number(text);
      continue;
    }
    payload[key] = text;
  }
  return payload;
}

export function validateRequiredFields(
  schema: ConnectorSchemaProperty | undefined,
  state: SchemaFormState,
): string | null {
  const required = schema?.required ?? [];
  for (const key of required) {
    const value = state[key];
    if (
      value === undefined ||
      value === '' ||
      (typeof value === 'string' && value.trim() === '') ||
      (Array.isArray(value) && value.length === 0)
    ) {
      const title = schema?.properties?.[key]?.title ?? key;
      return `请填写：${title}`;
    }
  }
  return null;
}

interface SchemaFieldsProps {
  schema: ConnectorSchemaProperty | undefined;
  state: SchemaFormState;
  onChange: (key: string, value: string | boolean | string[]) => void;
  configuredSecrets?: string[];
  idPrefix?: string;
}

export function SchemaFields({
  schema,
  state,
  onChange,
  configuredSecrets = [],
  idPrefix = 'schema',
}: SchemaFieldsProps) {
  const required = new Set(schema?.required ?? []);
  const entries = schemaEntries(schema);
  if (entries.length === 0) return null;

  return (
    <div className="space-y-3.5">
      {entries.map(([key, prop]) => {
        const id = `${idPrefix}-${key}`;
        const title = prop.title ?? key;
        const isRequired = required.has(key);
        const description = prop.description;
        const placeholder =
          prop['ui:placeholder'] ??
          (typeof prop.examples?.[0] === 'string' ? (prop.examples[0] as string) : '');
        const value = state[key];

        if (prop.type === 'boolean') {
          return (
            <div key={key} className="flex items-start gap-2.5">
              <input
                id={id}
                type="checkbox"
                checked={Boolean(value)}
                onChange={(event) => onChange(key, event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
              />
              <div className="min-w-0">
                <label htmlFor={id} className="cursor-pointer text-[13px] font-medium">
                  {title}
                </label>
                {description && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{description}</p>
                )}
              </div>
            </div>
          );
        }

        if (isEnumArrayField(prop)) {
          const selected = Array.isArray(value) ? value : [];
          const options = (prop.items?.enum ?? []).map(String);
          return (
            <div key={key} className="space-y-1.5">
              <div className="text-[13px] font-medium">
                {title}
                {isRequired && <span className="ml-0.5 text-destructive">*</span>}
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={title}>
                {options.map((option) => {
                  const active = selected.includes(option);
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onChange(
                          key,
                          active ? selected.filter((item) => item !== option) : [...selected, option],
                        )
                      }
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-xs transition-colors',
                        active
                          ? 'border-primary/40 bg-primary/10 font-medium text-primary'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {OPTION_LABELS[option] ?? option}
                    </button>
                  );
                })}
              </div>
              {description && (
                <p className="text-[11px] text-muted-foreground">{description}</p>
              )}
            </div>
          );
        }

        const isPassword = prop['ui:widget'] === 'password';
        const secretSaved =
          isPassword && configuredSecrets.includes(key) && (value === '' || value === undefined);
        const isArrayText = isStringArrayField(prop) || prop.type === 'array';
        const inputValue = Array.isArray(value) ? value.join(', ') : String(value ?? '');
        return (
          <div key={key} className="space-y-1.5">
            <label htmlFor={id} className="block text-[13px] font-medium">
              {title}
              {isRequired && <span className="ml-0.5 text-destructive">*</span>}
            </label>
            <input
              id={id}
              type={isPassword ? 'password' : 'text'}
              value={inputValue}
              placeholder={
                secretSaved
                  ? '已保存，留空保持不变'
                  : isArrayText
                    ? placeholder || '多个值用逗号分隔'
                    : placeholder || '请输入'
              }
              autoComplete={isPassword ? 'new-password' : 'off'}
              onChange={(event) => onChange(key, event.target.value)}
              className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            />
            {description && <p className="text-[11px] text-muted-foreground">{description}</p>}
          </div>
        );
      })}
    </div>
  );
}
