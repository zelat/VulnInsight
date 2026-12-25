#!/usr/bin/env node
// 离线安全补丁包标准（Ubuntu）构建与校验工具
// 规范文档：references/补丁包交付规范.md
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = resolve(SCRIPT_DIR, '..');
const TEMPLATE_DIR = join(SKILL_DIR, 'assets', 'patch-scripts');
const PATCH_TYPES = ['cumulative', 'security-only', 'hotfix'];
const ARCHS = ['amd64', 'arm64'];
const REQUIRED_FILES = [
  'manifest.json',
  'manifest.sig',
  'SHA256SUMS',
  'README.md',
  'release-note.md',
  'scripts/precheck.sh',
  'scripts/backup.sh',
  'scripts/install.sh',
  'scripts/verify.sh',
  'scripts/rollback.sh',
  'security/cve-list.json',
  'security/sbom.json',
  'security/advisory.json',
  'metadata/source-versions.json',
  'metadata/target-packages.list',
  'policy/compatibility-matrix.json',
  'policy/service-restart.json',
  'policy/rollback-policy.json',
];
const REQUIRED_MANIFEST_FIELDS = [
  'patch_id', 'patch_name', 'patch_type', 'baseline', 'target_version',
  'os_family', 'os_name', 'os_version', 'architecture', 'package_manager',
  'package_dir', 'repo_dir', 'supported_products', 'source_versions_file',
  'target_packages_file', 'checksum_file', 'checksum_file_sha256',
  'reboot_required', 'rollback_supported', 'package_count', 'fixed_cve_count',
  'release_date',
];
const CHECKSUM_DIRS = ['packages', 'repo', 'scripts', 'security', 'metadata'];

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function walkFiles(root, rel = '') {
  const dir = join(root, rel);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const childRel = rel ? `${rel}/${name}` : name;
    const full = join(root, childRel);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkFiles(root, childRel));
    else if (st.isFile()) out.push(childRel.replaceAll(sep, '/'));
  }
  return out;
}

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function findPackageRoot(dir) {
  if (existsSync(join(dir, 'manifest.json'))) return dir;
  const entries = readdirSync(dir).filter((n) => !n.startsWith('.') && n !== '__MACOSX');
  const dirs = entries.map((n) => join(dir, n)).filter((p) => {
    try { return statSync(p).isDirectory(); } catch { return false; }
  });
  if (dirs.length === 1 && existsSync(join(dirs[0], 'manifest.json'))) return dirs[0];
  return dir;
}

export function validatePackage(targetPath, options = {}) {
  const errors = [];
  const warnings = [];
  let tempDir = null;
  try {
    const abs = resolve(targetPath);
    if (!existsSync(abs)) {
      return { valid: false, errors: [`路径不存在：${targetPath}`], warnings, manifest: null };
    }
    let root = abs;
    if (statSync(abs).isFile()) {
      tempDir = mkdtempSync(join(tmpdir(), 'patch-standard-'));
      try {
        run('tar', ['-xzf', abs, '-C', tempDir]);
      } catch (error) {
        return { valid: false, errors: [`无法解压补丁包（需为 tar.gz）：${error.message}`], warnings, manifest: null };
      }
      root = findPackageRoot(tempDir);
    } else {
      root = findPackageRoot(abs);
    }

    // 1. 必备文件/目录检查
    for (const rel of REQUIRED_FILES) {
      const full = join(root, rel);
      if (!existsSync(full) || !statSync(full).isFile()) errors.push(`缺少必备文件：${rel}`);
      else if (statSync(full).size === 0) errors.push(`文件为空：${rel}`);
    }
    const debDir = join(root, 'packages', 'deb');
    const debFiles = existsSync(debDir) ? readdirSync(debDir).filter((n) => n.endsWith('.deb')) : [];
    if (debFiles.length === 0) errors.push('缺少 packages/deb/*.deb 补丁包文件');
    const repoDir = join(root, 'repo', 'deb');
    if (!existsSync(join(repoDir, 'Release'))) errors.push('缺少 repo/deb/Release 仓库元数据');
    if (!existsSync(join(repoDir, 'Packages')) && !existsSync(join(repoDir, 'Packages.gz'))) {
      errors.push('缺少 repo/deb/Packages 或 Packages.gz 仓库索引');
    }

    // 2. manifest 检查
    let manifest = null;
    const manifestPath = join(root, 'manifest.json');
    if (existsSync(manifestPath)) {
      try {
        manifest = readJson(manifestPath);
      } catch (error) {
        errors.push(`manifest.json 不是合法 JSON：${error.message}`);
      }
    }
    if (manifest) {
      for (const field of REQUIRED_MANIFEST_FIELDS) {
        if (!(field in manifest)) errors.push(`manifest.json 缺少字段：${field}`);
      }
      if (!/^UBT-[A-Z0-9]+-[A-Z0-9]+$/.test(String(manifest.patch_id || ''))) {
        errors.push('manifest.patch_id 必须符合 UBT-* 编号规范（如 UBT-B001-P004）');
      }
      if (!PATCH_TYPES.includes(manifest.patch_type)) {
        errors.push(`manifest.patch_type 非法：${manifest.patch_type}`);
      }
      if (manifest.os_family !== 'deb') errors.push('manifest.os_family 必须为 deb');
      if (!isNonEmptyString(manifest.os_name) || !isNonEmptyString(manifest.os_version)) {
        errors.push('manifest.os_name/os_version 不能为空');
      }
      if (!ARCHS.includes(manifest.architecture)) {
        errors.push(`manifest.architecture 非法：${manifest.architecture}`);
      }
      if (manifest.package_manager !== 'apt') errors.push('manifest.package_manager 必须为 apt');
      if (manifest.package_dir !== 'packages/deb') errors.push('manifest.package_dir 必须为 packages/deb');
      if (manifest.repo_dir !== 'repo/deb') errors.push('manifest.repo_dir 必须为 repo/deb');
      if (!Array.isArray(manifest.supported_products) || manifest.supported_products.length === 0) {
        errors.push('manifest.supported_products 必须为非空数组');
      }
      if (manifest.source_versions_file !== 'metadata/source-versions.json') {
        errors.push('manifest.source_versions_file 必须为 metadata/source-versions.json');
      }
      if (manifest.target_packages_file !== 'metadata/target-packages.list') {
        errors.push('manifest.target_packages_file 必须为 metadata/target-packages.list');
      }
      if (manifest.checksum_file !== 'SHA256SUMS') errors.push('manifest.checksum_file 必须为 SHA256SUMS');
      if (typeof manifest.reboot_required !== 'boolean') errors.push('manifest.reboot_required 必须为布尔值');
      if (typeof manifest.rollback_supported !== 'boolean') errors.push('manifest.rollback_supported 必须为布尔值');
      if (!isNonEmptyString(manifest.release_date) || !/^\d{4}-\d{2}-\d{2}$/.test(manifest.release_date)) {
        errors.push('manifest.release_date 必须为 YYYY-MM-DD');
      }
      const sumsPath = join(root, 'SHA256SUMS');
      if (existsSync(sumsPath) && typeof manifest.checksum_file_sha256 === 'string') {
        const actual = sha256File(sumsPath);
        if (actual !== manifest.checksum_file_sha256) {
          errors.push(`manifest.checksum_file_sha256 与 SHA256SUMS 不匹配（期望 ${manifest.checksum_file_sha256}，实际 ${actual}）`);
        }
      }
      const expectedDir = `${manifest.patch_id}-${String(manifest.patch_type || '').toUpperCase()}`;
      const rootName = basename(root);
      if (rootName !== expectedDir) {
        errors.push(`补丁包根目录必须命名为 ${expectedDir}，当前为 ${rootName}`);
      }
    }

    // 3. 包清单检查
    let packageCount = 0;
    const targetList = join(root, 'metadata', 'target-packages.list');
    if (existsSync(targetList)) {
      const lines = readFileSync(targetList, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      for (const line of lines) {
        const parts = line.split('|');
        if (parts.length !== 3 || parts.some((p) => !p.trim())) {
          errors.push(`target-packages.list 行格式错误（应为 name|arch|version）：${line}`);
          continue;
        }
        if (!ARCHS.includes(parts[1])) errors.push(`target-packages.list 架构非法：${line}`);
        packageCount += 1;
      }
      if (packageCount === 0) errors.push('target-packages.list 不能为空');
      if (manifest && manifest.package_count !== packageCount) {
        errors.push(`manifest.package_count=${manifest.package_count} 与 target-packages.list 包数 ${packageCount} 不一致`);
      }
      if (debFiles.length > 0 && debFiles.length !== packageCount) {
        errors.push(`packages/deb 中 deb 数量 ${debFiles.length} 与 target-packages.list 包数 ${packageCount} 不一致`);
      }
    }

    // 4. SHA256SUMS 完整性检查
    const sumsPath = join(root, 'SHA256SUMS');
    if (existsSync(sumsPath)) {
      const listed = new Map();
      for (const raw of readFileSync(sumsPath, 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        const m = line.match(/^([0-9a-f]{64})\s+\*?(.+)$/);
        if (!m) {
          errors.push(`SHA256SUMS 行格式错误：${line}`);
          continue;
        }
        const rel = m[2].trim().replace(/^\.\//, '');
        if (rel.startsWith('/') || rel.split('/').includes('..')) {
          errors.push(`SHA256SUMS 包含非法路径：${rel}`);
          continue;
        }
        listed.set(rel, m[1]);
      }
      for (const [rel, expected] of listed) {
        const full = join(root, rel);
        if (!existsSync(full) || !statSync(full).isFile()) {
          errors.push(`SHA256SUMS 列出的文件不存在：${rel}`);
          continue;
        }
        const actual = sha256File(full);
        if (actual !== expected) errors.push(`文件校验和不匹配：${rel}`);
      }
      for (const dirName of CHECKSUM_DIRS) {
        for (const rel of walkFiles(root, dirName)) {
          if (!listed.has(rel)) errors.push(`SHA256SUMS 未覆盖受保护文件：${rel}`);
        }
      }
    }

    // 5. manifest 签名检查
    const sigPath = join(root, 'manifest.sig');
    if (existsSync(sigPath)) {
      const sig = readFileSync(sigPath);
      const text = sig.toString('utf8').trim().toLowerCase();
      if (sig.length === 0 || text === 'unsigned' || text.includes('placeholder')) {
        errors.push('manifest.sig 不是有效签名（禁止占位/空签名）');
      } else {
        const pubKey = options.publicKey || process.env.PATCH_PUBLIC_KEY || '';
        if (pubKey && existsSync(manifestPath)) {
          try {
            run('openssl', ['dgst', '-sha256', '-verify', pubKey, '-signature', sigPath, manifestPath]);
          } catch {
            errors.push('manifest.sig 验签失败（与 manifest.json 或公钥不匹配）');
          }
        } else {
          warnings.push('未提供公钥（PATCH_PUBLIC_KEY / --public-key），仅校验 manifest.sig 存在且非占位');
        }
      }
    }

    // 6. 安全元数据检查
    let cveCount = 0;
    const cvePath = join(root, 'security', 'cve-list.json');
    if (existsSync(cvePath)) {
      try {
        const cve = readJson(cvePath);
        if (manifest && cve.patch_id !== manifest.patch_id) errors.push('security/cve-list.json 的 patch_id 与 manifest 不一致');
        if (cve.os_family !== 'deb') errors.push('security/cve-list.json 的 os_family 必须为 deb');
        if (!Array.isArray(cve.vulnerabilities)) errors.push('security/cve-list.json 缺少 vulnerabilities 数组');
        else {
          cveCount = cve.vulnerabilities.length;
          cve.vulnerabilities.forEach((v, idx) => {
            if (!isNonEmptyString(v.cve_id)) errors.push(`cve-list 第 ${idx + 1} 项缺少 cve_id`);
            if (!isNonEmptyString(v.severity)) errors.push(`cve-list 第 ${idx + 1} 项缺少 severity`);
            if (!isNonEmptyString(v.status)) errors.push(`cve-list 第 ${idx + 1} 项缺少 status`);
          });
        }
        if (manifest && manifest.fixed_cve_count !== cveCount) {
          errors.push(`manifest.fixed_cve_count=${manifest.fixed_cve_count} 与 cve-list 数量 ${cveCount} 不一致`);
        }
      } catch (error) {
        errors.push(`security/cve-list.json 解析失败：${error.message}`);
      }
    }
    for (const rel of ['security/advisory.json', 'security/sbom.json']) {
      const p = join(root, rel);
      if (existsSync(p)) {
        try {
          const data = readJson(p);
          if (!data || typeof data !== 'object') errors.push(`${rel} 必须为 JSON 对象`);
        } catch (error) {
          errors.push(`${rel} 解析失败：${error.message}`);
        }
      }
    }
    const sbomPath = join(root, 'security', 'sbom.json');
    if (existsSync(sbomPath)) {
      try {
        const sbom = readJson(sbomPath);
        if (!Array.isArray(sbom.components)) errors.push('security/sbom.json 缺少 components 数组');
      } catch { /* 上面已记录 */ }
    }

    // 7. source-versions 检查
    const srcPath = join(root, 'metadata', 'source-versions.json');
    if (existsSync(srcPath)) {
      try {
        const src = readJson(srcPath);
        if (manifest) {
          if (src.os_family !== 'deb') errors.push('metadata/source-versions.json 的 os_family 必须为 deb');
          if (src.baseline !== manifest.baseline) errors.push('metadata/source-versions.json 的 baseline 与 manifest 不一致');
          if (src.target_version !== manifest.target_version) errors.push('metadata/source-versions.json 的 target_version 与 manifest 不一致');
        }
        if (!Array.isArray(src.supported_sources) || src.supported_sources.length === 0) {
          errors.push('metadata/source-versions.json 的 supported_sources 必须为非空数组');
        }
      } catch (error) {
        errors.push(`metadata/source-versions.json 解析失败：${error.message}`);
      }
    }

    // 8. policy 检查
    for (const rel of ['policy/compatibility-matrix.json', 'policy/service-restart.json', 'policy/rollback-policy.json']) {
      const p = join(root, rel);
      if (existsSync(p)) {
        try {
          const data = readJson(p);
          if (!data || typeof data !== 'object' || Array.isArray(data)) errors.push(`${rel} 必须为 JSON 对象`);
        } catch (error) {
          errors.push(`${rel} 解析失败：${error.message}`);
        }
      }
    }

    // 9. 脚本检查
    for (const name of ['precheck', 'backup', 'install', 'verify', 'rollback']) {
      const rel = `scripts/${name}.sh`;
      const p = join(root, rel);
      if (!existsSync(p)) continue;
      const content = readFileSync(p, 'utf8');
      if (content.includes('__PATCH_')) errors.push(`${rel} 仍包含未渲染的模板占位符`);
      if (!/^#!.*bash/m.test(content)) errors.push(`${rel} 缺少 bash shebang`);
      try {
        run('bash', ['-n', p]);
      } catch (error) {
        errors.push(`${rel} 语法检查失败：${String(error.stderr || error.message).trim()}`);
      }
      try {
        if ((statSync(p).mode & 0o111) === 0) warnings.push(`${rel} 未设置可执行权限`);
      } catch { /* ignore */ }
      if (name === 'install') {
        if (/\bapt(-get)?\s+(dist-)?upgrade\b/.test(content)) {
          errors.push('scripts/install.sh 禁止使用 apt-get upgrade/dist-upgrade');
        }
      }
    }

    // 10. release-note 关键信息
    if (manifest && existsSync(join(root, 'release-note.md'))) {
      const note = readFileSync(join(root, 'release-note.md'), 'utf8');
      if (!note.includes(manifest.patch_id || '')) warnings.push('release-note.md 未包含补丁编号 patch_id');
    }

    return { valid: errors.length === 0, errors, warnings, manifest, packageCount };
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
}

function stableStringifyDate(date) {
  return date;
}

function extractControlFields(debPath) {
  const text = run('dpkg-deb', ['-f', debPath]);
  const fields = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^[A-Za-z0-9-]+:/.test(line)) {
      const idx = line.indexOf(':');
      current = { key: line.slice(0, idx), value: line.slice(idx + 1).trim() };
      fields.push(current);
    } else if (current && /^\s+/.test(line)) {
      current.value += `\n${line}`;
    }
  }
  return fields;
}

function buildReadme(manifest, advisories) {
  const ad = advisories.map((a) => a.advisory_id).filter(Boolean).join('、') || '见 release-note.md';
  return `# OS 离线安全补丁包使用说明

## 1. 适用范围
- 补丁编号：${manifest.patch_id}
- 目标操作系统：${manifest.os_name} ${manifest.os_version}
- CPU 架构：${manifest.architecture}
- 操作系统家族：${manifest.os_family}（包管理：${manifest.package_manager}）
- 适用产品版本：${manifest.supported_products.join('、')}

## 2. 前置条件
- 已确认目标系统版本、架构与 supported_products 匹配；
- 已获取可信发布渠道提供的校验值及签名公钥；
- 已阅读 release-note.md 与 policy/ 下的兼容性、重启和回滚策略。

## 3. 安装前准备
1. 使用标准命令核对 SHA256SUMS 与 manifest.json 摘要；
2. 使用企业公钥验证 manifest.sig；
3. 确认维护窗口、服务停机范围和备份策略；
4. 先执行 scripts/precheck.sh 与 scripts/backup.sh。

## 4. 磁盘空间要求
- /boot：至少 512MB 可用空间（可按内核补丁体积按 1.5 倍调整）；
- /：至少 1GB 可用空间；
- /var：至少 512MB 可用空间。

## 5. 业务停机要求
- 按需在维护窗口内暂停受影响服务或业务流量；
- 内核或 libc/libssl 等基础组件升级可能要求重启，重启策略见 policy/service-restart.json。

## 6. 安装步骤
\`\`\`bash
cd ${manifest.patch_id}-${String(manifest.patch_type).toUpperCase()}
sha256sum -c SHA256SUMS
# 使用企业公钥验证 manifest.sig 后：
bash scripts/precheck.sh
bash scripts/backup.sh
bash scripts/install.sh
bash scripts/verify.sh
\`\`\`

## 7. 成功判断
- scripts/verify.sh 输出 verification_status 为 passed；
- 目标软件包版本与 metadata/target-packages.list 完全一致；
- 无失败服务、无未完成 dpkg 事务、无异常 .dpkg-dist；
- 如存在 reboot_pending，按重启策略完成重启并再次验证。

## 8. 失败处理
- 保留 /var/log/vulnsight-patch-install.log 与 scripts/verify.sh 输出；
- 执行 dpkg --configure -a 修复中断事务后再评估重试；
- 无法恢复时按回滚步骤执行。

## 9. 回滚步骤
1. 软件包降级回滚：\`bash scripts/rollback.sh <backup_dir>\`；
2. 快照/分区回滚：按 policy/rollback-policy.json 与基础设施快照恢复；
3. 回滚完成后执行 scripts/verify.sh 复核并恢复业务。

## 10. 技术支持联系方式
- 发布安全公告：${ad}
- 联系方式：${manifest.support_contact || '运维平台/值守联系人'}
`;
}

function buildReleaseNote(manifest, vulnerabilities, advisories, config) {
  const countBy = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
  for (const v of vulnerabilities) {
    const sev = String(v.severity || 'unknown').toLowerCase();
    if (sev in countBy) countBy[sev] += 1;
    else countBy.unknown += 1;
  }
  const advisoryIds = [...new Set([
    ...vulnerabilities.map((v) => v.advisory_id).filter(Boolean),
    ...advisories.map((a) => a.advisory_id).filter(Boolean),
  ])].join('、') || '无';
  const updatedComponents = config.updated_components?.length
    ? config.updated_components
    : [...new Set(vulnerabilities.flatMap((v) => v.fixed_packages || []).map((p) => String(p).replace(/[=|].*$/, '')))];
  const knownIssues = config.known_issues?.length ? config.known_issues.join('；') : '无';
  const alternatives = config.alternative_patches?.length
    ? config.alternative_patches.join('、')
    : (manifest.rollback_supported ? '可通过已缓存的旧版本包或系统快照回滚；替代补丁来源见 metadata/source-versions.json' : '无');
  return `# 补丁发布说明（Release Note）

| 项目 | 内容 |
| --- | --- |
| 补丁编号 | ${manifest.patch_id} |
| 补丁名称 | ${manifest.patch_name} |
| 平台 | ${manifest.os_name} ${manifest.os_version} / ${manifest.architecture} / ${manifest.os_family} |
| 补丁类型 | ${manifest.patch_type} |
| 发布日期 | ${manifest.release_date} |
| 适用产品版本 | ${manifest.supported_products.join('、')} |
| 来源基线 | ${manifest.baseline} |
| 目标版本 | ${manifest.target_version} |

## 修复漏洞概览
共修复 ${vulnerabilities.length} 个漏洞：Critical ${countBy.critical}、High ${countBy.high}、Medium ${countBy.medium}、Low ${countBy.low}、Unknown ${countBy.unknown}。

## 更新组件范围
${updatedComponents.length ? updatedComponents.map((c) => `- ${c}`).join('\n') : '- 详见 metadata/target-packages.list'}

## 安全公告依据
- ${advisoryIds}
- 完整漏洞清单：security/cve-list.json
- 软件物料清单：security/sbom.json

## 安装与重启要求
- 维护窗口：${config.maintenance_window || '建议业务低峰期，预计 10-30 分钟'}
- 是否要求重启：${manifest.reboot_required ? '是' : '否'}
- 重启/服务级重启策略：policy/service-restart.json

## 已知问题
${knownIssues}

## 替代补丁信息
${alternatives}
`;
}

function substituteTemplate(template, values) {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.replaceAll(`__${key}__`, value);
  }
  return out;
}

export function buildPackage(stageDir, configPath, outputPath, options = {}) {
  const config = readJson(configPath);
  const patchId = config.patch_id;
  if (!/^UBT-[A-Z0-9]+-[A-Z0-9]+$/.test(String(patchId || ''))) {
    throw new Error('配置 patch_id 必须符合 UBT-* 编号规范（如 UBT-B001-P004）');
  }
  const patchType = String(config.patch_type || 'cumulative').toLowerCase();
  if (!PATCH_TYPES.includes(patchType)) throw new Error(`patch_type 非法：${patchType}`);
  const arch = config.architecture;
  if (!ARCHS.includes(arch)) throw new Error(`architecture 非法：${arch}`);

  const stageDebDir = join(stageDir, 'packages', 'deb');
  const debs = existsSync(stageDebDir)
    ? readdirSync(stageDebDir).filter((n) => n.endsWith('.deb')).sort()
    : [];
  if (debs.length === 0) throw new Error(`未找到 deb 包：${stageDebDir}`);

  const releaseDirName = `${patchId}-${patchType.toUpperCase()}`;
  const workRoot = mkdtempSync(join(tmpdir(), 'patch-build-'));
  const root = join(workRoot, releaseDirName);

  try {
    for (const d of ['packages/deb', 'repo/deb', 'scripts', 'security', 'metadata', 'policy']) {
      mkdirSync(join(root, d), { recursive: true });
    }
    for (const deb of debs) copyFileSync(join(stageDebDir, deb), join(root, 'packages', 'deb', deb));

    // 解析 deb 生成 target-packages.list 与离线仓库索引
    const packages = [];
    for (const deb of debs) {
      const file = join(root, 'packages', 'deb', deb);
      const fields = extractControlFields(file);
      const map = Object.fromEntries(fields.map((f) => [f.key, f.value]));
      const pkg = map.Package;
      const ver = map.Version;
      const pkgArch = map.Architecture || arch;
      if (!pkg || !ver) throw new Error(`无法解析 deb 元数据：${deb}`);
      const st = statSync(file);
      packages.push({
        file: deb,
        name: pkg,
        version: ver,
        arch: pkgArch,
        control: fields,
        size: st.size,
        sha256: sha256File(file),
        sha1: createHash('sha1').update(readFileSync(file)).digest('hex'),
        md5: createHash('md5').update(readFileSync(file)).digest('hex'),
      });
    }
    packages.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

    const targetList = packages.map((p) => `${p.name}|${p.arch}|${p.version}`).join('\n') + '\n';
    writeFileSync(join(root, 'metadata', 'target-packages.list'), targetList);

    const stanzas = [];
    for (const p of packages) {
      const lines = [];
      for (const f of p.control) {
        if (['Filename', 'Size', 'SHA256', 'SHA1', 'MD5sum'].includes(f.key)) continue;
        lines.push(`${f.key}: ${f.value}`);
      }
      lines.push(`Filename: packages/deb/${p.file}`);
      lines.push(`Size: ${p.size}`);
      lines.push(`MD5sum: ${p.md5}`);
      lines.push(`SHA1: ${p.sha1}`);
      lines.push(`SHA256: ${p.sha256}`);
      stanzas.push(lines.join('\n'));
    }
    const packagesText = `${stanzas.join('\n\n')}\n`;
    writeFileSync(join(root, 'repo', 'deb', 'Packages'), packagesText);
    const gz = execFileSync('gzip', ['-9', '-n', '-c'], { input: packagesText, maxBuffer: 64 * 1024 * 1024 });
    writeFileSync(join(root, 'repo', 'deb', 'Packages.gz'), gz);
    const releaseDate = new Date();
    const releaseText = [
      `Origin: Ubuntu`,
      `Label: ${patchId}`,
      `Suite: offline`,
      `Version: ${config.target_version}`,
      `Codename: ${config.baseline}`,
      `Date: ${releaseDate.toUTCString()}`,
      `Architectures: ${arch}`,
      `Components: main`,
      `SHA256:`,
      ` ${createHash('sha256').update(packagesText).digest('hex')} ${Buffer.byteLength(packagesText)} Packages`,
      ` ${createHash('sha256').update(gz).digest('hex')} ${gz.length} Packages.gz`,
    ].join('\n') + '\n';
    writeFileSync(join(root, 'repo', 'deb', 'Release'), releaseText);

    // 元数据与策略
    const vulnerabilities = (config.vulnerabilities || []).map((v) => ({
      cve_id: v.cve_id,
      title: v.title || v.description || v.cve_id,
      severity: String(v.severity || 'unknown').toLowerCase(),
      status: v.status || 'fixed',
      advisory_id: v.advisory_id || '',
      component_path: v.component_path || '',
      affected_packages: v.affected_packages || [],
      fixed_packages: v.fixed_packages || [],
      description: v.description || v.title || '',
    }));
    const advisories = config.advisories?.length
      ? config.advisories
      : [...new Set(vulnerabilities.map((v) => v.advisory_id).filter(Boolean))].map((id) => ({
        advisory_id: id,
        title: `安全公告 ${id}`,
        severity: 'high',
        cve_ids: vulnerabilities.filter((v) => v.advisory_id === id).map((v) => v.cve_id),
        url: '',
      }));
    const generatedAt = new Date().toISOString();
    writeFileSync(join(root, 'security', 'cve-list.json'), `${JSON.stringify({
      patch_id: patchId,
      os_family: 'deb',
      generated_at: generatedAt,
      vulnerabilities,
    }, null, 2)}\n`);
    writeFileSync(join(root, 'security', 'advisory.json'), `${JSON.stringify({
      patch_id: patchId,
      os_family: 'deb',
      generated_at: generatedAt,
      advisories,
    }, null, 2)}\n`);
    const sbom = config.sbom || {
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      serialNumber: `urn:uuid:${randomUUID()}`,
      version: 1,
      metadata: {
        timestamp: generatedAt,
        component: { type: 'application', name: patchId, version: config.target_version },
      },
      components: packages.map((p) => ({
        type: 'library',
        name: p.name,
        version: p.version,
        purl: `pkg:deb/ubuntu/${encodeURIComponent(p.name)}@${encodeURIComponent(p.version)}?arch=${encodeURIComponent(p.arch)}`,
      })),
    };
    writeFileSync(join(root, 'security', 'sbom.json'), `${JSON.stringify(sbom, null, 2)}\n`);

    const supportedSources = Array.isArray(config.supported_sources) && config.supported_sources.length
      ? config.supported_sources
      : [config.baseline];
    writeFileSync(join(root, 'metadata', 'source-versions.json'), `${JSON.stringify({
      patch_id: patchId,
      os_family: 'deb',
      baseline: config.baseline,
      target_version: config.target_version,
      supported_sources: supportedSources,
      generated_at: generatedAt,
    }, null, 2)}\n`);

    const policy = config.policy || {};
    writeFileSync(join(root, 'policy', 'compatibility-matrix.json'), `${JSON.stringify(policy.compatibility_matrix || {
      patch_id: patchId,
      os_family: 'deb',
      os_name: config.os_name || 'Ubuntu',
      os_version: config.os_version,
      architecture: arch,
      supported_products: config.supported_products || [],
      package_manager: 'apt',
    }, null, 2)}\n`);
    writeFileSync(join(root, 'policy', 'service-restart.json'), `${JSON.stringify(policy.service_restart || {
      patch_id: patchId,
      reboot_required: Boolean(config.reboot_required),
      auto_restart: false,
      services: [],
      notes: '按实际业务服务清单在维护窗口内执行服务重启',
    }, null, 2)}\n`);
    writeFileSync(join(root, 'policy', 'rollback-policy.json'), `${JSON.stringify(policy.rollback_policy || {
      patch_id: patchId,
      rollback_supported: Boolean(config.rollback_supported ?? true),
      package_rollback_supported: true,
      requires_snapshot: Boolean(config.reboot_required),
      steps: [
        '优先执行 scripts/rollback.sh 进行软件包降级与配置回滚',
        '内核或引导异常时按基础设施快照/分区快照恢复',
        '回滚完成后执行 scripts/verify.sh 并恢复业务验证',
      ],
    }, null, 2)}\n`);

    // manifest 基本信息
    const manifest = {
      patch_id: patchId,
      patch_name: config.patch_name || `${patchId} 离线安全补丁包`,
      patch_type: patchType,
      baseline: config.baseline,
      target_version: config.target_version,
      os_family: 'deb',
      os_name: config.os_name || 'Ubuntu',
      os_version: config.os_version,
      architecture: arch,
      package_manager: 'apt',
      package_dir: 'packages/deb',
      repo_dir: 'repo/deb',
      supported_products: config.supported_products || [],
      source_versions_file: 'metadata/source-versions.json',
      target_packages_file: 'metadata/target-packages.list',
      checksum_file: 'SHA256SUMS',
      checksum_file_sha256: '',
      reboot_required: Boolean(config.reboot_required),
      rollback_supported: Boolean(config.rollback_supported ?? true),
      package_count: packages.length,
      fixed_cve_count: vulnerabilities.length,
      release_date: config.release_date || generatedAt.slice(0, 10),
      support_contact: config.support_contact || '',
    };
    const effectiveManifest = { ...manifest, ...(config.manifest || {}) };
    for (const key of REQUIRED_MANIFEST_FIELDS) {
      if (!(key in effectiveManifest)) throw new Error(`manifest 缺少字段：${key}`);
    }
    effectiveManifest.fixed_cve_count = vulnerabilities.length;
    effectiveManifest.package_count = packages.length;
    effectiveManifest.checksum_file_sha256 = '';
    effectiveManifest.source_versions_file = 'metadata/source-versions.json';
    effectiveManifest.target_packages_file = 'metadata/target-packages.list';
    effectiveManifest.checksum_file = 'SHA256SUMS';

    // README / release-note
    writeFileSync(join(root, 'README.md'), buildReadme(effectiveManifest, advisories));
    writeFileSync(join(root, 'release-note.md'), buildReleaseNote(effectiveManifest, vulnerabilities, advisories, config));

    // 标准脚本（按 manifest 渲染占位符）
    const supportedProducts = (effectiveManifest.supported_products || []).join(' ');
    const osMajor = config.os_major || String(effectiveManifest.os_version || '').match(/\d+\.\d+/)?.[0] || '';
    const scriptValues = {
      PATCH_ID: effectiveManifest.patch_id,
      PATCH_OS_VERSION: effectiveManifest.os_version,
      PATCH_OS_MAJOR: osMajor,
      PATCH_ARCH: effectiveManifest.architecture,
      SUPPORTED_PRODUCTS: supportedProducts,
      REBOOT_REQUIRED: String(Boolean(effectiveManifest.reboot_required)),
      TARGET_VERSION: effectiveManifest.target_version,
      BASELINE: effectiveManifest.baseline,
      BOOT_MIN_MB: String(config.min_boot_mb || 512),
      ROOT_MIN_MB: String(config.min_root_mb || 1024),
      VAR_MIN_MB: String(config.min_var_mb || 512),
    };
    for (const name of ['precheck', 'backup', 'install', 'verify', 'rollback']) {
      const template = readFileSync(join(TEMPLATE_DIR, `${name}.sh`), 'utf8');
      const target = join(root, 'scripts', `${name}.sh`);
      writeFileSync(target, substituteTemplate(template, scriptValues), { mode: 0o755 });
      chmodSync(target, 0o755);
    }

    // SHA256SUMS（覆盖 packages/repo/scripts/security/metadata/policy 及说明文档）
    const sumFiles = [
      ...walkFiles(root, 'packages'),
      ...walkFiles(root, 'repo'),
      ...walkFiles(root, 'scripts'),
      ...walkFiles(root, 'security'),
      ...walkFiles(root, 'metadata'),
      ...walkFiles(root, 'policy'),
      'README.md',
      'release-note.md',
    ];
    const sumsText = sumFiles.sort().map((rel) => `${sha256File(join(root, rel))}  ${rel}`).join('\n') + '\n';
    writeFileSync(join(root, 'SHA256SUMS'), sumsText);
    effectiveManifest.checksum_file_sha256 = sha256File(join(root, 'SHA256SUMS'));

    // manifest.json + manifest.sig
    writeFileSync(join(root, 'manifest.json'), `${JSON.stringify(effectiveManifest, null, 2)}\n`);
    const signingKey = options.signingKey || config.signing_key || process.env.PATCH_SIGNING_KEY || '';
    if (!signingKey || !existsSync(signingKey)) {
      throw new Error('缺少企业签名私钥：请通过配置 signing_key 或环境变量 PATCH_SIGNING_KEY 提供 PEM 私钥以生成 manifest.sig');
    }
    try {
      run('openssl', ['dgst', '-sha256', '-sign', signingKey, '-out', join(root, 'manifest.sig'), join(root, 'manifest.json')]);
    } catch (error) {
      throw new Error(`manifest.sig 签名失败：${String(error.stderr || error.message).trim()}`);
    }

    // 可选：对离线仓库 Release 做 GPG 签名
    const gpgKey = options.gpgKey || config.gpg_key_id || process.env.PATCH_GPG_KEY_ID || '';
    if (gpgKey) {
      try {
        run('gpg', ['--batch', '--yes', '--local-user', gpgKey, '--digest-algo', 'SHA256',
          '--clearsign', '-o', join(root, 'repo', 'deb', 'InRelease'), join(root, 'repo', 'deb', 'Release')]);
        run('gpg', ['--batch', '--yes', '--local-user', gpgKey, '--digest-algo', 'SHA256',
          '--armor', '--detach-sign', '-o', join(root, 'repo', 'deb', 'Release.gpg'), join(root, 'repo', 'deb', 'Release')]);
      } catch (error) {
        throw new Error(`仓库 Release GPG 签名失败：${String(error.stderr || error.message).trim()}`);
      }
    }

    const out = resolve(outputPath || join(process.cwd(), `${releaseDirName}.tar.gz`));
    mkdirSync(dirname(out), { recursive: true });
    run('tar', ['-czf', out, '-C', workRoot, releaseDirName]);
    const validation = validatePackage(out, { publicKey: options.publicKey || process.env.PATCH_PUBLIC_KEY });
    if (!validation.valid) {
      throw new Error(`生成的补丁包未通过标准校验：\n- ${validation.errors.join('\n- ')}`);
    }
    return {
      output: out,
      root,
      releaseDirName,
      sha256: sha256File(out),
      manifest: validation.manifest,
      warnings: validation.warnings,
    };
  } finally {
    rmSync(workRoot, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const positional = [];
  const options = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = rest[i + 1];
      if (next && !next.startsWith('--')) {
        options[key] = next;
        i += 1;
      } else {
        options[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { command, positional, options };
}

function main() {
  const { command, positional, options } = parseArgs(process.argv.slice(2));
  if (command === 'validate') {
    const target = positional[0];
    if (!target) {
      console.error('用法：node patch-package.mjs validate <补丁包.tar.gz|目录> [--public-key key.pub] [--json]');
      process.exit(2);
    }
    const result = validatePackage(target, { publicKey: options['public-key'] || '' });
    if (options.json || options.json === true) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      if (result.valid) console.log(`[VALID] 符合离线安全补丁包标准：${result.manifest?.patch_id || target}（包数 ${result.packageCount}）`);
      else {
        console.error(`[INVALID] 不符合离线安全补丁包标准：${target}`);
        for (const e of result.errors) console.error(`  - ${e}`);
      }
      for (const w of result.warnings) console.warn(`  [WARN] ${w}`);
    }
    process.exit(result.valid ? 0 : 1);
  }
  if (command === 'build') {
    const stage = options.stage || positional[0];
    const config = options.config || positional[1];
    const output = options.output || positional[2];
    if (!stage || !config) {
      console.error('用法：node patch-package.mjs build --stage <下载目录> --config <patch-standard.json> --output <补丁包.tar.gz> [--sign-key key.pem]');
      process.exit(2);
    }
    try {
      const result = buildPackage(stage, config, output, {
        signingKey: options['sign-key'],
        gpgKey: options['gpg-key'],
        publicKey: options['public-key'],
      });
      console.log(`[BUILD] 已生成标准补丁包：${result.output}`);
      console.log(`[BUILD] sha256=${result.sha256}`);
      console.log(`[BUILD] 目录=${result.releaseDirName} 包数=${result.manifest.package_count} 漏洞数=${result.manifest.fixed_cve_count}`);
      for (const w of result.warnings) console.warn(`[BUILD][WARN] ${w}`);
    } catch (error) {
      console.error(`[BUILD][ERROR] ${error.message}`);
      process.exit(1);
    }
    return;
  }
  console.error('命令：validate | build');
  process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
