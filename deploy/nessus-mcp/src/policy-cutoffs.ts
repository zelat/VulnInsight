import { isDeepStrictEqual } from 'node:util';

export function shanghaiDay(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
}

function formatLike(raw: unknown, day: string) {
  if (typeof raw !== 'string') throw new Error('策略日期格式不支持');
  const [year, month, date] = day.split('-');
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return day;
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(raw)) return day.replaceAll('-', '/');
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return [month, date, year].join('/');
  throw new Error('无法识别策略日期格式');
}

// Only edit existing upper bounds. A strict "less than" excludes the given date.
export function patchCutoffs(original: unknown, day: string) {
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
    if (['vuln_publication_date', 'vulnerability_publication_date'].includes(field)) which = 'published';
    else if (['plugin_modification_date', 'vuln_modification_date'].includes(field)) which = 'modified';
    else continue;
    const op = String(rule.operator ?? rule.quality ?? rule.op).toLowerCase();
    const strict = ['lt', 'date-lt', '<', 'less than'].includes(op);
    if (!strict && !['lte', 'date-lte', '<=', 'less than or equal'].includes(op)) continue;
    if (seen.has(which)) throw new Error('策略 4 存在多个同类截止日期，无法唯一定位');
    seen.add(which);
    rule.value = formatLike(rule.value, strict ? tomorrow : day);
  }
  if (seen.size !== 2) throw new Error('策略 4 缺少可识别的漏洞发布或修改截止日期');
  return encoded ? JSON.stringify(value) : value;
}

type Policy = { uuid?: string; template_uuid?: string; settings?: Record<string, unknown> };
export async function updateToday(read: () => Promise<Policy>, write: (body: unknown) => Promise<unknown>) {
  const today = shanghaiDay();
  const policy = await read();
  const settings = policy.settings;
  const uuid = policy.uuid ?? policy.template_uuid;
  if (!settings || !uuid) throw new Error('策略 4 未返回可编辑的配置');
  const keys = ['dynamic_plugins', 'plugin_filters', 'dynamic_plugin_filters'].filter(key => Object.hasOwn(settings, key));
  if (keys.length !== 1) throw new Error('策略 4 未返回唯一可识别的动态插件设置');
  const key = keys[0];
  const updated = patchCutoffs(settings[key], today);
  const changed = !isDeepStrictEqual(updated, settings[key]);
  if (changed) await write({ uuid, settings: { [key]: updated } });
  const current = await read();
  if (today !== shanghaiDay() || (current.uuid ?? current.template_uuid) !== uuid ||
      !isDeepStrictEqual(current.settings?.[key], updated)) {
    throw new Error('日期已跨天或策略回读不一致，请复核策略 4');
  }
  return { policy_id: 4, published_through: today, modified_through: today, verified: true, changed };
}
