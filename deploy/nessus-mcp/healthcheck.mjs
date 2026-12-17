import assert from 'node:assert/strict';

const response = await fetch('http://127.0.0.1:8791/health', { signal: AbortSignal.timeout(10000) });
assert.equal(response.status, 200);
assert.equal((await response.text()).trim(), 'ok');
