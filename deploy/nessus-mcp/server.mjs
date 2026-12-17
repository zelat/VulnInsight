import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { generateMockScanResults } from './mock-data.mjs';

const port = 8791;
const scanId = 'demo-scan';
const report = {
  ...generateMockScanResults('192.0.2.10', 'basic-network-scan'),
  scan_id: scanId,
  simulated: true,
};
const textResult = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

function createMockServer() {
  const mcp = new McpServer({ name: 'vulninsight-nessus-mock', version: '1.0.0' });
  mcp.registerTool('list_scans', {
    description: '列出只读的 Nessus 模拟报告。',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, async () => textResult({
    scans: [{ id: scanId, status: report.status, simulated: true }],
  }));
  mcp.registerTool('get_scan_results', {
    description: '根据列表中的 ID 读取 Nessus 模拟报告。',
    inputSchema: z.object({ scan_id: z.string().max(64) }),
    annotations: { readOnlyHint: true },
  }, async ({ scan_id }) => scan_id === scanId
    ? textResult(report)
    : { isError: true, content: [{ type: 'text', text: '模拟报告不存在' }] });
  return mcp;
}

if (process.argv.includes('--stdio')) {
  await createMockServer().connect(new StdioServerTransport());
} else {
  const handler = createMcpHandler(createMockServer, {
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
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"ok","mode":"mock"}');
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
      console.error('Nessus mock MCP request failed', error.name);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  server.listen(port, '0.0.0.0', () => console.log(`Nessus mock MCP listening on ${port}`));
  const shutdown = () => server.close(() => handler.close());
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
