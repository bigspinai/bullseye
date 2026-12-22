import assert from 'node:assert/strict';
import test from 'node:test';
import { openPreview } from '@bigspinai/bullseye';
import { access } from 'node:fs/promises';

test('the public entry point ships all worker modules', async () => {
  const entry = import.meta.resolve('@bigspinai/bullseye');
  for (const name of ['tracker/worker', 'inference/network-worker', 'inference/row-worker', 'tracker/processor', 'inference/runtime']) {
    await access(new URL(`./${name}.js`, entry));
  }
});

test('opaque documents fail before worker construction and never print their signed URL', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'origin');
  Object.defineProperty(globalThis, 'origin', { value: 'null', configurable: true });
  try {
    await assert.rejects(openPreview({ assets: 'https://example.org/signed-link/model/' }), error =>
      /standalone Lab/.test(error.message) && !error.message.includes('signed-link'));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'origin', previous);
    else delete globalThis.origin;
  }
});

// Imported in both the repo and an isolated installation without a DOM.
test('preview import is inert; pre-cancelled startup never touches browser APIs', async () => {
  await assert.rejects(openPreview({ assets: './model/', signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(openPreview({ assets: './model/', accelerator: 'cpu' }), /wasm or webgpu/);
  for (const cpuThreads of [0, -1, 1.5, 5, NaN, null, '2']) {
    await assert.rejects(openPreview({ cpuThreads }), /CPU threads/);
  }
  await assert.rejects(openPreview({ cpuThreads: 2 }), /cross-origin isolation/);
});
