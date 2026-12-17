import assert from 'node:assert/strict';
import test from 'node:test';

const base = `http://127.0.0.1:${Number(process.env.MCP_PORT || 8790)}`;
const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
const post = (message, extra = {}) => fetch(base + '/mcp', {
  method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify({ jsonrpc: '2.0', ...message }),
  signal: AbortSignal.timeout(5000),
});

test('health, MCP handshake, tool discovery and invocation', async () => {
  const health = await fetch(base + '/health', { signal: AbortSignal.timeout(5000) });
  assert.deepEqual(await health.json(), { status: 'ok' });
  const protocolVersion = '2025-06-18';
  let id = 0;
  async function call(method, params) {
    const response = await post({ id: ++id, method, params },
      method === 'initialize' ? {} : { 'MCP-Protocol-Version': protocolVersion });
    assert.equal(response.status, 200);
    // The SDK can answer older Streamable HTTP clients with an SSE message.
    const msg = response.headers.get('content-type')?.startsWith('text/event-stream')
      ? JSON.parse((await response.text()).split(/\r?\n/).find(line => line.startsWith('data:')).slice(5))
      : await response.json();
    assert.equal(msg.id, id);
    assert.equal(msg.error, undefined);
    return msg.result;
  }
  const info = await call('initialize', {
    protocolVersion, capabilities: {}, clientInfo: { name: 'smoke-test', version: '1.0.0' },
  });
  assert.equal(info.protocolVersion, protocolVersion);
  const initialized = await post({ method: 'notifications/initialized' }, { 'MCP-Protocol-Version': protocolVersion });
  assert.equal(initialized.status, 202);
  const { tools } = await call('tools/list', {});
  assert.deepEqual(tools.map(t => t.name).sort(), ['current_time', 'echo']);
  const echo = await call('tools/call', { name: 'echo', arguments: { text: '测试成功' } });
  assert.equal(echo.content[0].text, '测试成功');
  const now = await call('tools/call', { name: 'current_time', arguments: {} });
  assert.ok(!now.isError && now.content[0].text);
});

test('rejects cross-origin browser requests', async () => {
  const response = await post({ id: 1, method: 'tools/list' }, { Origin: 'https://example.org' });
  assert.equal(response.status, 403);
});
