import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TEMPLATE_VERSION = '1.0';
export const TEMPLATE_MARKER = '<!-- vuln-patch-mg:coverage-report-template:v1.0 -->';
export const TEMPLATE_PATH = fileURLToPath(new URL('../assets/补丁覆盖与阻塞报告模板.md', import.meta.url));

const HEADING_RULES = [
  ['基本信息', /^##\s+基本信息\s*$/m],
  ['补丁覆盖范围', /^##\s+补丁覆盖范围\s*$/m],
  ['一、覆盖总体', /^###\s+一、覆盖总体\s*$/m],
  ['二、已修复软件包清单（目标版本 → 补丁版本）', /^###\s+二、已修复软件包清单（目标版本 → 补丁版本）\s*$/m],
  ['三、覆盖的 USN 安全公告清单', /^###\s+三、覆盖的 USN 安全公告清单\s*$/m],
  ['四、覆盖的组件/路径', /^###\s+四、覆盖的组件\/路径\s*$/m],
  ['阻塞点说明', /^##\s+阻塞点说明\s*$/m],
  ['一、内核（未覆盖）', /^###\s+一、内核（未覆盖）\s*$/m],
  ['二、系统安全更新缺口', /^###\s+二、系统安全更新缺口[^\n]*$/m],
  ['三、应用自带组件', /^###\s+三、应用自带组件[^\n]*$/m],
  ['四、其他发现', /^###\s+四、其他发现[^\n]*$/m],
  ['风险评估', /^##\s+风险评估\s*$/m],
  ['一、残留风险等级', /^###\s+一、残留风险等级\s*$/m],
  ['二、影响范围', /^###\s+二、影响范围\s*$/m],
  ['三、结论', /^###\s+三、结论\s*$/m],
];

const TABLE_RULES = [
  ['基本信息表头', /\|\s*项目\s*\|\s*内容\s*\|/],
  ['软件包清单表头', /\|\s*软件包\s*\|\s*目标已安装版本\s*\|\s*补丁版本\s*\|\s*架构\s*\|/],
  ['USN 清单表头', /\|\s*插件 ID\s*\|\s*级别\s*\|\s*公告\s*\|\s*覆盖状态\s*\|/],
  ['未覆盖 USN 表头', /\|\s*插件 ID\s*\|\s*级别\s*\|\s*公告\s*\|\s*未覆盖原因\s*\|/],
  ['应用组件统计表头', /\|\s*类别\s*\|\s*插件数\s*\|\s*严重\s*\|\s*高危\s*\|\s*中危\s*\|\s*阻断级实例\s*\|\s*典型发现示例\s*\|/],
];

const BASIC_INFO_KEYS = [
  '项目 / 产品', '版本', '测试目标', '目标系统', '初扫任务', '初扫时间',
  '初扫结果', '补丁归档', '补丁 SHA-256', '补丁大小', 'Platform', '制包/试装日期',
];

export function loadTemplate() {
  return readFileSync(TEMPLATE_PATH, 'utf8');
}

export function templateSchema(template = loadTemplate()) {
  const scalars = new Set();
  const loops = new Map();
  const loopPattern = /\{\{#([A-Z0-9_]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
  let rest = template.replace(loopPattern, (_, key, body) => {
    const fields = new Set();
    for (const match of body.matchAll(/\{\{([A-Za-z0-9_.]+)\}\}/g)) fields.add(match[1]);
    loops.set(key, [...fields]);
    return '';
  });
  for (const match of rest.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)) scalars.add(match[1]);
  return { scalars: [...scalars], loops: Object.fromEntries(loops) };
}

function renderLoopBody(body, item, label, index) {
  if (typeof item === 'string' || typeof item === 'number') {
    const rendered = body.replace(/\{\{\.\}\}/g, String(item));
    if (/\{\{[^}]+\}\}/.test(rendered)) throw Error(`${label}[${index}] 缺少对象字段，无法填充表格行`);
    return rendered;
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw Error(`${label}[${index}] 必须为对象或文本`);
  }
  return body.replace(/\{\{([A-Za-z0-9_.]+)\}\}/g, (_, field) => {
    const value = item[field];
    if (value === undefined || value === null || typeof value === 'object') {
      throw Error(`${label}[${index}].${field} 缺失或类型无效`);
    }
    if (String(value).trim() === '') throw Error(`${label}[${index}].${field} 不能为空`);
    return String(value);
  });
}

export function renderCoverageReport(data, template = loadTemplate()) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('报告数据必须为 JSON 对象');
  if (!template.trimStart().startsWith(TEMPLATE_MARKER)) throw Error('报告模板缺少标准模板标识');
  const loopPattern = /\{\{#([A-Z0-9_]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
  let text = template.replace(loopPattern, (_, key, body) => {
    const rows = data[key];
    if (!Array.isArray(rows)) throw Error(`占位符 {{${key}}} 必须提供数组`);
    return rows.map((item, index) => renderLoopBody(body, item, key, index)).join('');
  });
  if (/\{\{[#/][^}]+\}\}/.test(text)) throw Error('模板存在未闭合或无效的循环占位符');
  text = text.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, key) => {
    const value = data[key];
    if (value === undefined || value === null || typeof value === 'object') {
      throw Error(`占位符 {{${key}}} 缺少对应数据`);
    }
    if (String(value).trim() === '') throw Error(`占位符 {{${key}}} 数据不能为空`);
    return String(value);
  });
  if (/\{\{[^}]+\}\}/.test(text)) throw Error('模板仍包含未解析的变量占位符');
  const validation = validateCoverageReport(text);
  if (!validation.valid) throw Error('渲染结果不符合标准模板：' + validation.errors.join('；'));
  return {
    text: text.endsWith('\n') ? text : text + '\n',
    sha256: createHash('sha256').update(text.endsWith('\n') ? text : text + '\n').digest('hex'),
    templateVersion: TEMPLATE_VERSION,
    schema: templateSchema(template),
  };
}

export function validateCoverageReport(value) {
  const content = String(value ?? '').trim();
  const errors = [];
  if (!content) return { valid: false, errors: ['补丁覆盖与阻塞报告内容为空'] };
  if (!content.startsWith(TEMPLATE_MARKER)) errors.push('报告未使用标准模板 vuln-patch-mg/补丁覆盖与阻塞报告 v1.0 生成');
  if (/\{\{[^}]+\}\}/.test(content)) errors.push('报告仍包含未解析的模板变量占位符');
  if (!/^#\s+\S[^\n]*补丁覆盖与阻塞报告\s*$/m.test(content)) errors.push('缺少标准一级标题（需以“补丁覆盖与阻塞报告”结尾）');
  for (const [name, pattern] of HEADING_RULES) {
    if (!pattern.test(content)) errors.push(`缺少标准章节“${name}”`);
  }
  for (const [name, pattern] of TABLE_RULES) {
    if (!pattern.test(content)) errors.push(`缺少标准表格“${name}”`);
  }
  for (const key of BASIC_INFO_KEYS) {
    if (!new RegExp('^\\|\\s*' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\|', 'm').test(content)) {
      errors.push(`基本信息缺少“${key}”`);
    }
  }
  for (const marker of ['## 补丁覆盖范围', '## 阻塞点说明', '## 风险评估']) {
    if (!content.includes(marker)) errors.push(`缺少核心章节“${marker.slice(3)}”`);
  }
  return { valid: errors.length === 0, errors, templateVersion: content.startsWith(TEMPLATE_MARKER) ? TEMPLATE_VERSION : null };
}

function isMain() {
  return process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isMain()) {
  const [action, input, output] = process.argv.slice(2);
  try {
    if (action === 'schema') {
      console.log(JSON.stringify({
        template: TEMPLATE_PATH,
        version: TEMPLATE_VERSION,
        marker: TEMPLATE_MARKER,
        schema: templateSchema(),
        requiredSections: HEADING_RULES.map(([name]) => name),
        requiredTables: TABLE_RULES.map(([name]) => name),
      }, null, 2));
    } else if (action === 'render') {
      if (!input) throw Error('用法：node coverage-report.mjs render <数据JSON> [输出Markdown]');
      const data = JSON.parse(readFileSync(input, 'utf8'));
      const result = renderCoverageReport(data);
      const target = resolve(output || `补丁覆盖与阻塞报告-${data.VERSION}.md`);
      mkdirSync(dirname(target), { recursive: true });
      const temporary = target + '.tmp-' + randomUUID();
      writeFileSync(temporary, result.text, { flag: 'wx', mode: 0o600 });
      renameSync(temporary, target);
      console.log(JSON.stringify({
        output: target,
        name: basename(target),
        sha256: result.sha256,
        bytes: Buffer.byteLength(result.text, 'utf8'),
        templateVersion: result.templateVersion,
      }, null, 2));
    } else if (action === 'validate') {
      if (!input) throw Error('用法：node coverage-report.mjs validate <报告Markdown>');
      const result = validateCoverageReport(readFileSync(input, 'utf8'));
      console.log(JSON.stringify(result, null, 2));
      if (!result.valid) process.exitCode = 1;
    } else {
      throw Error('支持的操作：schema、render、validate');
    }
  } catch (error) {
    console.error(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  }
}
