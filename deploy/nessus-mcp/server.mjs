import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { generateMockScanResults } from './mock-data.ts';
import { createNessusReports, NessusReadError } from './nessus-reports.mjs';

let reports;
try {
  reports = createNessusReports();
} catch (error) {
  console.error(error instanceof NessusReadError ? error.message : 'Nessus MCP 配置无效');
  process.exit(1);
}

const port = 8791;
const mode = reports ? 'readonly' : 'mock';
const scanId = 'demo-scan';
const report = {
  ...generateMockScanResults('192.0.2.10', 'basic-network-scan'),
  scan_id: scanId,
  simulated: true,
};
const textResult = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

const mockReports = {
  list: () => ({ scans: [{ id: scanId, status: report.status, simulated: true }] }),
  summary: id => {
    if (id !== scanId) throw new NessusReadError('模拟报告不存在');
    return report;
  },
};
const source = reports ?? mockReports;

async function runTool(run) {
  try {
    return textResult(await run());
  } catch (error) {
    const text = error instanceof NessusReadError ? error.message : '无法读取扫描汇总';
    return { isError: true, content: [{ type: 'text', text }] };
  }
}

function createReportServer() {
  const mcp = new McpServer({
    name: reports ? 'vulninsight-nessus-reports' : 'vulninsight-nessus-mock',
    version: '1.0.0',
  });
  mcp.registerTool('list_scans', {
    description: '列出可查看的 Nessus 扫描记录和状态。',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, () => runTool(() => source.list()));
  mcp.registerTool('get_scan_results', {
    description: '根据扫描列表中的 ID 读取报告汇总。',
    inputSchema: z.object({ scan_id: z.string().max(64) }),
    annotations: { readOnlyHint: true },
  }, ({ scan_id }) => runTool(() => source.summary(scan_id)));
  return mcp;
}

if (process.argv.includes('--stdio')) {
  await createReportServer().connect(new StdioServerTransport());
} else {
  const handler = createMcpHandler(createReportServer, {
    responseMode: 'json',
    maxRequestBodySize: 64 * 1024,
  });

  const server = createServer(async (req, res) => {
    try {
      const authority = req.headers.host || '';
      if (!/^(localhost|127\.0\.0\.1|nessus-mcp)(:\d{1,5})?$/i.test(authority) ||
          (req.headers.origin !== undefined && req.headers.origin !== `http://${authority}`)) {
        return res.writeHead(403).end();
      }
      if (req.url === '/health' && req.method === 'GET') {
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'ok', mode }));
      }
      if (req.url !== '/mcp') return res.writeHead(404).end();
      if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();

      const request = new Request(`http://${authority}/mcp`, {
        method: 'POST', headers: req.headers, body: Readable.toWeb(req), duplex: 'half',
      });
      const response = await handler.fetch(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) await pipeline(Readable.fromWeb(response.body), res);
      else res.end();
    } catch (error) {
      console.error('Nessus MCP request failed', error.name);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  server.listen(port, '0.0.0.0', () => console.log(`Nessus MCP listening on ${port} (${mode})`));
  const shutdown = () => server.close(() => handler.close());
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
