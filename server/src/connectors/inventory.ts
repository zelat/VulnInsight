import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Share concurrent reads. Only the catalog's matching entries leave the server.
export function createInventoryReader() {
  let pending: Promise<Set<string> | null> | undefined;
  return () => {
    if (!pending) {
      pending = run(process.env.CONNECTOR_DOCKER_BIN?.trim() || 'docker',
        ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}'],
        { timeout: 3500, maxBuffer: 4 * 1024 * 1024 })
        .then(({ stdout }) => new Set(stdout.trim().split(/\r?\n/)))
        .catch(() => null)
        .finally(() => { pending = undefined; });
    }
    return pending;
  };
}
