import { isDeepStrictEqual } from 'node:util';

export function shanghaiDay(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
}

function previousDay(day: string) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function formatLike(raw: unknown, day: string) {
  if (typeof raw !== 'string') throw new Error('策略日期格式不支持');
  const [year, month, date] = day.split('-');
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return day;
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(raw)) return day.replaceAll('-', '/');
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return [month, date, year].join('/');
  throw new Error('无法识别策略日期格式');
}

const PUBLICATION_FIELDS = ['vuln_publication_date', 'vulnerability_publication_date', 'plugin_publication_date'];
const MODIFICATION_FIELDS = ['plugin_modification_date', 'vuln_modification_date', 'vulnerability_modification_date'];

// Only edit existing upper bounds. A strict "less than" excludes the given date.
function patchPolicyCutoffs(original: unknown, day: string) {
  const encoded = typeof original === 'string';
  const value = encoded ? JSON.parse(original) : structuredClone(original);
  const filters = Array.isArray(value) ? value : value?.filters;
  if (!Array.isArray(filters)) throw new Error('无法识别策略 4 的动态插件过滤器');
  const next = new Date(day + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  const tomorrow = next.toISOString().slice(0, 10);
  const seen = new Set<string>();
  for (const rule of filters) {
    const field = rule.attribute ?? rule.filter ?? rule.field ?? rule.name;
    let which: string;
    if (PUBLICATION_FIELDS.includes(field)) which = 'published';
    else if (MODIFICATION_FIELDS.includes(field)) which = 'modified';
    else continue;
    const op = String(rule.operator ?? rule.quality ?? rule.op ?? '').toLowerCase();
    const strict = ['lt', 'date-lt', '<', 'less than'].includes(op);
    if (!strict && !['lte', 'date-lte', '<=', 'less than or equal'].includes(op)) continue;
    if (seen.has(which)) throw new Error('策略 4 存在多个同类截止日期，无法唯一定位');
    seen.add(which);
    rule.value = formatLike(rule.value, strict ? tomorrow : day);
  }
  if (seen.size === 0) throw new Error('策略 4 缺少可识别的漏洞发布或修改截止日期');
  return { value: encoded ? JSON.stringify(value) : value, kinds: [...seen].sort() };
}

export function patchCutoffs(original: unknown, day: string) {
  return patchPolicyCutoffs(original, day).value;
}

type DynamicPlugins = { joinOperator?: string; filters?: Array<Record<string, unknown>>; [key: string]: unknown };
type Policy = { uuid?: string; template_uuid?: string; 'dynamic-plugins'?: DynamicPlugins };
export async function updatePreviousDayCutoff(read: () => Promise<Policy>, write: (body: unknown) => Promise<unknown>) {
  const today = shanghaiDay();
  const cutoff = previousDay(today);
  const policy = await read();
  const uuid = policy.uuid ?? policy.template_uuid;
  const dynamicPlugins = policy['dynamic-plugins'];
  if (!uuid || !dynamicPlugins || !Array.isArray(dynamicPlugins.filters)) {
    throw new Error('策略 4 未返回可编辑的动态插件设置');
  }
  const { value: updated, kinds } = patchPolicyCutoffs(dynamicPlugins, cutoff);
  const changed = !isDeepStrictEqual(updated, dynamicPlugins);
  if (changed) await write({ uuid, dynamicPluginFilters: updated });
  const current = await read();
  if (today !== shanghaiDay() || (current.uuid ?? current.template_uuid) !== uuid ||
      !isDeepStrictEqual(current['dynamic-plugins'], updated)) {
    throw new Error('日期已跨天或策略回读不一致，请复核策略 4');
  }
  return {
    policy_id: 4,
    published_through: kinds.includes('published') ? cutoff : null,
    modified_through: kinds.includes('modified') ? cutoff : null,
    updated_cutoffs: kinds,
    verified: true,
    changed
  };
}

export const updateToday = updatePreviousDayCutoff;
