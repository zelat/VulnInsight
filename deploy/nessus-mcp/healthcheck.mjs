import assert from 'node:assert/strict';

const response = await fetch('http://127.0.0.1:8791/health', { signal: AbortSignal.timeout(3000) });
assert.equal(response.status, 200);
assert.deepEqual(await response.json(), { status: 'ok', mode: 'mock' });
