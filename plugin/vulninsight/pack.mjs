import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import manifest from './package.json' with { type: 'json' };

const source = resolve(import.meta.dirname, '../..');
const plugin = import.meta.dirname;
const cwd = mkdtempSync(resolve(tmpdir(), 'vulninsight-build-'));
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
try {
  for (const file of ['package.json', 'server/package.json', 'server/src', 'server/resources',
    'server/tsconfig.json', 'web/package.json', 'web/src', 'web/tsconfig.json',
    'web/vite.config.ts', 'web/index.html', 'skills/vuln-patch-mg']) {
    cpSync(resolve(source, file), resolve(cwd, file), { recursive: true });
  }
  symlinkSync(resolve(source, 'node_modules'), resolve(cwd, 'node_modules'), 'dir');
  for (const file of [...manifest.files, 'package.json', 'build.mjs']) {
    cpSync(resolve(plugin, file), resolve(cwd, 'plugin/vulninsight', file), { recursive: true });
  }
  run('npm', 'run', 'build', '-w', 'server');
  run('npm', 'run', 'build', '-w', 'web', '--', '--base=./');
  run(process.execPath, 'plugin/vulninsight/build.mjs');
  mkdirSync(resolve(source, 'plugin/dist'), { recursive: true });
  run('npm', 'pack', './plugin/dist/vulninsight', '--pack-destination', resolve(source, 'plugin/dist'), '--silent');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
