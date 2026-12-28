// Runs the real model on a page of a Manifest V3 extension, whose policy forbids blob scripts.
// The camera is Chrome's test pattern, so readings must arrive and must say that there is no face.
// Branded Chrome ignores --load-extension: use Chromium or Chrome for Testing.
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { browserFiles, materialize, runtimeFiles } from './lab-files.mjs';
import { readModel } from './model-files.mjs';

const scratch = await mkdtemp(join(tmpdir(), 'bullseye-extension-'));
const folder = join(scratch, 'extension');
const models = await readModel();
const files = await browserFiles();
for (const [name, bytes] of runtimeFiles(models)) files.set(name, bytes);
for (const [name, bytes] of models) files.set(`model/${name}`, bytes);
await materialize([...files].map(([name, bytes]) => [`bullseye/${name}`, bytes]), folder);
await writeFile(join(folder, 'manifest.json'), JSON.stringify({
  manifest_version: 3, name: 'BullsEye check', version: '1.0', background: { service_worker: 'background.js' },
  cross_origin_embedder_policy: { value: 'require-corp' }, cross_origin_opener_policy: { value: 'same-origin' },
  content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; object-src 'none'" },
}));
await writeFile(join(folder, 'background.js'), '');
await writeFile(join(folder, 'page.html'), '<!doctype html><title>BullsEye check</title><body></body>');

let context;
try {
  context = await chromium.launchPersistentContext(join(scratch, 'profile'), {
    executablePath: process.env.BULLSEYE_CHROME || undefined, channel: process.env.BULLSEYE_CHROME ? undefined : 'chromium',
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      ...(process.env.BULLSEYE_ANGLE_GL ? ['--use-gl=angle', '--use-angle=gl'] : [])],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
  const home = new URL('/page.html', worker.url()).href;
  const read = async (options = {}) => {
    const page = await context.newPage();
    const refused = [];
    page.on('console', message => { if (/Content Security Policy/.test(message.text())) refused.push(message.text()); });
    await page.goto(home);
    const result = await page.evaluate(async options => {
      const { openPreview } = await import('/bullseye/sdk/index.js');
      try {
        const preview = await openPreview({ assets: '/bullseye/model/', ...options });
        const reasons = await new Promise(resolve => { const seen = []; preview.onFrame(f => { seen.push(f.reason); if (seen.length === 5) resolve(seen); }); });
        const { cpuThreads, execution } = preview.stats();
        await preview.dispose();
        return { reasons, cpuThreads, execution };
      } catch (error) { return { error: error.message }; }
    }, options);
    await page.close();
    return { ...result, refused };
  };
  for (const [name, options] of [['worker', {}], ['page', { execution: 'main', cpuThreads: 1 }]]) {
    const result = await read(options);
    assert.deepEqual(result.reasons, Array(5).fill('no-face'), `${name}: ${JSON.stringify(result)}`);
    console.log(`${name}: five frames, ${result.cpuThreads} CPU threads, ${result.execution}, ${result.refused.length} policy refusals`);
  }
  await appendFile(join(folder, 'bullseye/sdk/runtime/ort.js'), '\n// changed');
  const changed = await read();
  assert.match(changed.error ?? '', /Integrity check failed for sdk\/runtime\/ort\.js/, JSON.stringify(changed));
  console.log('a changed runtime file does not run');
} finally {
  await context?.close();
  await rm(scratch, { recursive: true, force: true });
}
