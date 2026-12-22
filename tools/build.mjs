import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { lock } from './lock.mjs';

const root = new URL('../', import.meta.url);
await lock();
// Never allow a stale entry point or an old trainer to survive a rebuild.
await rm(new URL('dist/', root), { recursive: true, force: true });
const tsc = spawnSync(process.execPath, [fileURLToPath(new URL('node_modules/typescript/bin/tsc', root)), '-p', 'tsconfig.json'], {
  cwd: root, stdio: 'inherit',
});
if (tsc.status !== 0) throw tsc.error ?? new Error('TypeScript build failed');
const { sdkVersion } = await import('../dist/version.js');
if (sdkVersion !== JSON.parse(await readFile(new URL('package.json', root))).version) throw new Error('Update src/version.ts to match package.json');
for (const name of ['geometry/index.js', 'geometry/index.d.ts', 'geometry/math.js', 'geometry/head.js', 'geometry/eyes.js',
  'geometry/projection.js', 'filters/temporal.js', 'filters/temporal.d.ts', 'inference/operators.js', 'inference/operators.d.ts']) {
  const output = new URL(`dist/${name}`, root);
  await mkdir(new URL('./', output), { recursive: true });
  await copyFile(new URL(`src/${name}`, root), output);
}
