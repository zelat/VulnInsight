const severityLabels = ['info', 'low', 'medium', 'high', 'critical'];
const knownStatuses = new Set([
  'aborted', 'canceled', 'completed', 'empty', 'error', 'imported', 'initializing',
  'paused', 'pausing', 'pending', 'processing', 'publishing', 'queued', 'resuming',
  'running', 'stopped', 'stopping',
]);
const safeStatus = value => knownStatuses.has(value) ? value : 'unknown';
const maxResponseBytes = 8 * 1024 * 1024;

export class NessusReadError extends Error {}

async function readJson(response) {
  if (!response.body) throw new NessusReadError('Nessus 返回了空响应');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxResponseBytes) throw new NessusReadError('Nessus 响应超过读取上限');
    text += decoder.decode(chunk, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

export function createNessusReports(env = process.env, request = fetch) {
  const url = env.NESSUS_URL?.trim();
  const accessKey = env.NESSUS_ACCESS_KEY?.trim();
  const secretKey = env.NESSUS_SECRET_KEY?.trim();
  if (!url && !accessKey && !secretKey) return null;
  if (!url || !accessKey || !secretKey) {
    throw new NessusReadError('请同时配置 NESSUS_URL、NESSUS_ACCESS_KEY、NESSUS_SECRET_KEY');
  }
  let base;
  try {
    base = new URL(url);
  } catch {
    throw new NessusReadError('NESSUS_URL 无效');
  }
  if (base.protocol !== 'https:' || base.username || base.password ||
      base.pathname !== '/' || base.search || base.hash) {
    throw new NessusReadError('NESSUS_URL 必须为 HTTPS 服务地址，且不含凭据、路径或参数');
  }
  if (![accessKey, secretKey].every(key => /^[a-zA-Z0-9_-]+$/.test(key))) {
    throw new NessusReadError('Nessus API 密钥格式无效');
  }
  const headers = {
    Accept: 'application/json',
    'X-ApiKeys': `accessKey=${accessKey}; secretKey=${secretKey}`,
  };

  async function get(path) {
    try {
      const response = await request(new URL(path, base), {
        method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) {
          throw new NessusReadError('Nessus 拒绝访问，请检查 API 密钥和报告查看权限');
        }
        if (response.status === 404) throw new NessusReadError('Nessus 未找到请求的扫描记录');
        throw new NessusReadError(`Nessus 查询失败（HTTP ${response.status}）`);
      }
      return await readJson(response);
    } catch (error) {
      if (error instanceof NessusReadError) throw error;
      throw new NessusReadError('无法读取 Nessus 响应，请检查 HTTPS 连接、证书和服务状态');
    }
  }

  return {
    async list() {
      const data = await get('/scans');
      if (data?.scans === null) return { scans: [], truncated: false, simulated: false };
      if (!Array.isArray(data?.scans)) throw new NessusReadError('Nessus 返回的扫描列表格式不受支持');
      const scans = [];
      for (const scan of data.scans) {
        if (!Number.isSafeInteger(scan?.id) || scan.id <= 0) continue;
        if (scans.length === 100) return { scans, truncated: true, simulated: false };
        scans.push({ id: String(scan.id), status: safeStatus(scan.status) });
      }
      return { scans, truncated: false, simulated: false };
    },
    async summary(id) {
      const scanId = Number(id);
      if (!/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(scanId)) {
        throw new NessusReadError('请使用扫描列表中的数字 ID');
      }
      const data = await get(`/scans/${scanId}`);
      const findings = data?.vulnerabilities;
      const summary = Array.isArray(findings)
        ? Object.fromEntries(severityLabels.map(label => [label, 0]))
        : null;
      if (summary) {
        for (const finding of findings) {
          const severity = finding?.severity;
          if (!Number.isInteger(severity)) continue;
          const label = severityLabels[severity];
          if (label) summary[label] += 1;
        }
      }
      return {
        scan_id: String(scanId),
        status: safeStatus(data?.info?.status),
        plugins_by_severity: summary,
        simulated: false,
      };
    },
  };
}
