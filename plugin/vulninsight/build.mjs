import { build } from 'esbuild';
import { cpSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from './package.json' with { type: 'json' };

const output = resolve(import.meta.dirname, '../dist/vulninsight');
// Runtime contains only generated files. Persistent state is outside the package.
rmSync(resolve(output, 'runtime'), { recursive: true, force: true });
for (const file of manifest.files) {
  cpSync(resolve(import.meta.dirname, file), resolve(output, file), { recursive: true });
}
for (const path of ['web/dist', 'server/resources', 'skills/vuln-patch-mg']) {
  cpSync(path, resolve(output, 'runtime', path), { recursive: true });
}
await build({
  entryPoints: ['server/dist/app.js', 'server/dist/project-context.js'],
  outdir: resolve(output, 'runtime/server/dist'),
  platform: 'node', target: 'node22', format: 'esm', bundle: true, splitting: true,
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
writeFileSync(resolve(output, 'package.json'), JSON.stringify({
  ...manifest,
  private: false,
  engines: { ...manifest.engines, node: '>=22.13.0' },
  files: [...manifest.files, 'runtime'],
}, null, 2) + '\n');
