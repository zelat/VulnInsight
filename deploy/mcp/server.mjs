import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';

const port = Number(process.env.MCP_HTTP_PORT || 8790);
const host = process.env.MCP_HTTP_HOST || '127.0.0.1';
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: process.env.TZ || 'Asia/Shanghai',
  dateStyle: 'medium', timeStyle: 'long',
});

function createDemoServer() {
  const mcp = new McpServer({ name: 'vulninsight-mcp-demo', version: '1.0.0' });
  mcp.registerTool('echo', {
    description: '返回输入的文本。',
    inputSchema: z.object({ text: z.string().max(4096) }),
  }, async ({ text }) => ({ content: [{ type: 'text', text }] }));
  mcp.registerTool('current_time', {
    description: '返回服务所在时区的当前时间。',
    inputSchema: z.object({}),
  }, async () => ({ content: [{ type: 'text', text: clock.format(new Date()) }] }));
  return mcp;
}

const handler = createMcpHandler(createDemoServer, {
  responseMode: 'json',
  maxRequestBodySize: 64 * 1024,
});

const server = createServer(async (req, res) => {
  try {
    const authority = req.headers.host || '';
    if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(authority) ||
        (req.headers.origin !== undefined && req.headers.origin !== `http://${authority}`)) {
      return res.writeHead(403).end();
    }
    if (req.url === '/health' && req.method === 'GET') {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"ok"}');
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
    console.error('MCP request failed', error.name);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.listen(port, host, () => console.log(`MCP demo listening on port ${port}`));
function shutdown() {
  server.close(() => handler.close());
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
