import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import manifest from './package.json' with { type: 'json' };

// Each DSH profile gets its own portal port. Keep the source package unchanged.
export function preparePlugin(directory, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid portal port');
  mkdirSync(directory, { recursive: true });
  for (const file of ['package.json', ...manifest.files]) {
    const source = resolve(import.meta.dirname, file);
    const target = resolve(directory, file);
    mkdirSync(dirname(target), { recursive: true });
    if (file === 'client.js') {
      const client = readFileSync(source, 'utf8');
      writeFileSync(target, client.replace('__PORTAL_PORT__', String(port)));
    } else {
      cpSync(source, target, { recursive: true });
    }
  }
}
