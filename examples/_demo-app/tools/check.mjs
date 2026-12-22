// Serves the built demos (gallery/dist/) and drives them in headless Chromium. Run by `pnpm check`,
// after the build. With BULLSEYE_ASTRONAUT or FACE_STILL set it also runs the real model on a
// still photo; without one that part is skipped and says so.
//   node _demo-app/tools/check.mjs                      the quick checks
//   node _demo-app/tools/check.mjs skate directors-cut  these scenarios of drive.mjs instead
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const server = await preview({ configFile: join(app, 'vite.config.ts'), preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const { port } = server.httpServer.address();
const base = `http://localhost:${port}`;
const named = process.argv.slice(2);
const scenarios = named.length ? named : ['demos', 'camera-off', 'host-home'];
if (!named.length) {
  if (process.env.BULLSEYE_ASTRONAUT || process.env.FACE_STILL) scenarios.push('camera-still');
  else console.log('No still photo given (BULLSEYE_ASTRONAUT or FACE_STILL): skipping the camera-path check.');
}

let failed = 0;
for (const name of scenarios) {
  console.log(`\n== ${name}`);
  const code = await new Promise(done => spawn(process.execPath, [join(app, 'tools', 'drive.mjs'), name],
    { cwd: app, stdio: 'inherit', env: { ...process.env, BASE_URL: base } }).on('exit', done));
  if (code !== 0) failed++;
}
await new Promise(done => server.httpServer.close(done));
if (failed) console.error(`\n${failed} of ${scenarios.length} demo checks failed.`);
else console.log(`\nDemo checks passed: ${scenarios.join(', ')}.`);
process.exit(failed ? 1 : 0);
