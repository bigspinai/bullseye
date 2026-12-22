// Trusted machine only. No fallback to the public protocol fixture.
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { verifyModel } from './model-files.mjs';
import { sha256 } from '../dist/inference/assets.js';

if (!process.env.BULLSEYE_ASTRONAUT || !process.env.BULLSEYE_CHROME) {
  throw new Error('Set BULLSEYE_CHROME and BULLSEYE_ASTRONAUT. See docs/release.md. No controlled tests ran.');
}
await verifyModel();
const image = await readFile(process.env.BULLSEYE_ASTRONAUT);
if (await sha256(image) !== '88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5') throw new Error('Unexpected test image');
for (const args of [['check-live.mjs', '--inference-only'], ['check-live.mjs'], ['check-adaptive.mjs'], ['check-integrations.mjs']]) {
  const [script, ...options] = args;
  console.log(`\nControlled check: ${args.join(' ')}`);
  const test = spawnSync(process.execPath, [`tools/${script}`, ...options], { stdio: 'inherit', timeout: 420000 });
  if (test.status !== 0) throw test.error ?? new Error(`Controlled check failed: ${args.join(' ')}`);
}
console.log('Passed all four controlled browser suites. No human performance claim.');
