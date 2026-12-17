import assert from 'node:assert/strict';

const response = await fetch('http://127.0.0.1:8791/health', { signal: AbortSignal.timeout(3000) });
assert.equal(response.status, 200);
const { status, mode } = await response.json();
assert.equal(status, 'ok');
assert.ok(mode === 'mock' || mode === 'readonly');
