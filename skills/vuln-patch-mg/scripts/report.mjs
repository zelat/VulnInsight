import { readFileSync } from 'node:fs';
import { basename, dirname, extname } from 'node:path';

const template = readFileSync(new URL('../assets/漏洞扫描分析报告.html', import.meta.url), 'utf8');
const labels = { critical: '严重', high: '高危', medium: '中危', low: '低危', info: '信息' };
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');

function table(headers, rows) {
  if (!rows.length) return '<p class="small">无对应记录</p>';
  const cells = (tag, row) => row.map(v => '<' + tag + '>' + escape(v) + '</' + tag + '>').join('');
  return '<div class="box"><table><thead><tr>' + cells('th', headers) + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + cells('td', row) + '</tr>').join('') + '</tbody></table></div>';
}

function field(text, key) {
  return text.match(new RegExp('^\\s*' + key + '\\s*:\\s*(.+)$', 'im'))?.[1].trim() ?? '';
}

function groups(rows, key) {
  return Object.entries(Object.groupBy(rows, row => row[key]));
}

function distributions(data, key, label) {
  return table([label, '严重', '高危', '中危', '合计', '路径数'], groups(data, key).map(([name, rows]) =>
    [name, ...['c', 'h', 'm', 't'].map(k => rows.reduce((n, row) => n + row[k], 0)), rows.length]));
}

export function render(meta, findings) {
  const counts = Object.fromEntries(Object.keys(labels).map(key => [key, 0]));
  const paths = new Map();
  const packages = [], other = [];
  for (const item of findings) {
    if (!Object.hasOwn(labels, item.severity) || !Number.isSafeInteger(item.count) || item.count < 1 ||
        !item.plugin_id || !item.name) throw Error('插件、等级或实例数不完整');
    counts[item.severity] += item.count;
    const advice = item.remediation || item.solution || '请核对插件修复说明';
    const row = [labels[item.severity], item.plugin_id, item.name, item.count, advice];
    if (/Ubuntu Local Security Checks|\bUSN-\d+/i.test(item.plugin_family + ' ' + item.name)) {
      packages.push(row);
      continue;
    }
    const output = item.plugin_output || '';
    const locations = new Set([...output.matchAll(/^\s*(?:Path|WAR file path)\s*:\s*(.+)$/gim)].map(m => m[1].trim()));
    if (!locations.size) other.push(row);
    if (!['critical', 'high', 'medium'].includes(item.severity)) continue;
    for (const p of locations) {
      const k = item.component_type || extname(p).slice(1) || '其他组件';
      const component = item.component || basename(p);
      const entry = paths.get(p) ?? {
        p, k, r: item.unit || dirname(p), f: k + '||' + component,
        c: 0, h: 0, m: 0, plugins: new Map(), suggestions: new Set(),
        ver: field(output, 'Installed version'), fix: field(output, 'Fixed version'),
      };
      if (!entry.plugins.has(item.plugin_id)) entry[item.severity[0]]++;
      entry.plugins.set(item.plugin_id, item.name);
      entry.suggestions.add(advice);
      paths.set(p, entry);
    }
  }
  const data = [...paths.values()].map(({ plugins, suggestions, ...d }) => ({
    ...d, t: plugins.size, nplug: plugins.size, top: [...plugins.values()].join('、'),
  })).sort((a, b) => b.c - a.c || b.h - a.h || b.m - a.m);
  const advice = Object.create(null);
  const components = groups(data, 'f').map(([key, rows]) => {
    const steps = [...new Set(rows.flatMap(row => [...paths.get(row.p).suggestions]))];
    advice[key] = { steps };
    return [rows[0].k, key.split('||')[1], rows.length, steps.join('；')];
  });
  const kinds = [...new Set(data.map(d => d.k))];
  const headers = ['级别', '插件 ID', '插件', '实例', '修复建议'];
  const total = Object.values(counts).reduce((n, v) => n + v, 0);
  const title = meta.target + ' 漏洞扫描分析报告 · ' + meta.phase;
  const values = {
    title: escape(title),
    subtitle: escape('Nessus · 策略 4 · 扫描 ' + meta.scanId + ' · ' + meta.startedAt + ' — ' + meta.finishedAt),
    metadata: escape('漏洞发布日期和修改日期截至 ' + meta.day + '（含） · ' + meta.coverage +
      '。等级按 Nessus 实例计数，路径按中危及以上插件与路径去重。无路径证据的发现单独列出。'),
    cards: Object.entries(labels).map(([key, label], i) =>
      '<div class="sevcard c' + (4 - i) + '"><div class="k">' + label + '</div><div class="v">' +
      counts[key] + '</div><div class="d">插件 ' + findings.filter(v => v.severity === key).length + '</div></div>').join('') +
      '<div class="sevcard ctot"><div class="k">合计</div><div class="v">' + total + '</div></div>',
    summary: table(['等级', '实例数', '占比'], Object.entries(labels).map(([key, label]) =>
      [label, counts[key], (100 * counts[key] / (total || 1)).toFixed(1) + '%'])),
    units: distributions(data, 'r', '部署单元'), types: distributions(data, 'k', '类型'),
    matrix: table(['部署单元', ...kinds], groups(data, 'r').map(([unit, rows]) =>
      [unit, ...kinds.map(kind => rows.filter(r => r.k === kind).reduce((n, r) => n + r.t, 0))])),
    components: table(['类型', '组件', '路径数', '修复建议'], components),
    packages: table(headers, packages), other: table(headers, other),
    count: data.length, data: json(data), advice: json(advice),
    priority: table(['顺序', '路径', '处置建议'], data.map((d, i) => [i + 1, d.p, advice[d.f].steps.join('；')])),
  };
  const html = template.replace(/{{(\w+)}}/g, (_, key) => values[key]);
  const metadata = json({ ...meta, severity: counts });
  return { html: html.replace('</head>', () => '<script type="application/json" id="vuln-patch-mg">' + metadata + '</script></head>'),
    blocking: counts.critical + counts.high + counts.medium };
}
