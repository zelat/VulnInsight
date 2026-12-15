#!/usr/bin/env node
// Test double for the Docker CLI used by ConnectorRuntime tests.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args[0] === 'rm') process.exit(0);
if (args[0] !== 'run') process.exit(1);

const env = { ...process.env };
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '-e' && args[i + 1]) {
    const kv = args[i + 1];
    const index = kv.indexOf('=');
    if (index > 0) env[kv.slice(0, index)] = kv.slice(index + 1);
    i += 1;
  }
}

const here = dirname(fileURLToPath(import.meta.url));
if (env.FAKE_DOCKER_SLEEP === '1') {
  // Simulates a container that keeps running without registering.
  setInterval(() => undefined, 1000);
} else {
  const child = spawn(process.execPath, [join(here, 'fake-connector.mjs')], {
    env,
    stdio: 'inherit',
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}
