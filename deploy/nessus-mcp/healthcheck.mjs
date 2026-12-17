import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const server = spawn(process.execPath, ['/app/build/index.js'], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout });
const send = message => server.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');

try {
  const getReply = async (iterator, id) => {
    for (let item = await iterator.next(); !item.done; item = await iterator.next()) {
      const message = JSON.parse(item.value);
      if (message.id === id) {
        if (!message.result) throw new Error('MCP returned an error');
        return message.result;
      }
    }
    throw new Error('MCP closed before replying');
  };

  const iterator = lines[Symbol.asyncIterator]();
  send({
    id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'healthcheck', version: '1' } },
  });
  await getReply(iterator, 1);
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  const { tools } = await getReply(iterator, 2);
  if (!tools?.some(tool => tool.name === 'list_scans')) throw new Error('Expected Nessus MCP tools');
} finally {
  lines.close();
  server.kill();
}
