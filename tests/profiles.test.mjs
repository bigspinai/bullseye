import test from 'node:test';
import assert from 'node:assert/strict';
import { targetSequence } from '@bigspinai/bullseye';

const entry = import.meta.resolve('@bigspinai/bullseye');
const { checkProfile } = await import(new URL('./calibration/profile.js', entry));
const { identity, calibrationContract, recipe, sha256 } = await import(new URL('./inference/assets.js', entry));
const digest = object => sha256(new TextEncoder().encode(JSON.stringify(object)).buffer);
const model = await identity();
const example = {
  format: 'bullseye-geometry-v2', geometryId: 'test', manifestSha256: model.manifestSha256,
  calibrationSha256: model.calibrationSha256, accelerator: 'wasm', preset: 'quick', points: targetSequence('quick'),
  game: { id: 'dots', version: '1', requirements: { feedback: 'none', headPose: false } },
  coefficients: { params13: Array(13).fill(0), covPost: Array(169).fill(0), sigmaObsMm: 1, zCalMm: 500 },
};

test('implementation provenance is not the mathematical calibration key', async () => {
  const next = { ...model, manifestSha256: await digest({ ...recipe, kernels: { ...recipe.kernels, cleanup: 'example' } }) };
  assert.notEqual(next.manifestSha256, model.manifestSha256);
  assert.deepEqual(checkProfile(example, next, 'test', 'wasm'), example);
  for (const patch of [{ mapping: 'changed' }, { pose: 'other' }, { crop: [1, 2] },
    { files: { ...calibrationContract.files, heads: '1'.repeat(64) } }]) {
    const incompatible = { ...next, calibrationSha256: await digest({ ...calibrationContract, ...patch }) };
    assert.throws(() => checkProfile(example, incompatible, 'test', 'wasm'), /does not match/);
  }
  assert.throws(() => checkProfile(example, next, 'other', 'wasm'));
  assert.throws(() => checkProfile(example, next, 'test', 'webgpu'));
  assert.throws(() => checkProfile({ ...example, manifestSha256: '0'.repeat(64) }, next, 'test', 'wasm'));
});

test('untagged profiles require a pinned predecessor and the reviewed mapping; imported fields are allowlisted', () => {
  const { calibrationSha256, accelerator, ...old } = example;
  const profile = { ...old, format: 'bullseye-geometry-v1', extra: 'never export',
    manifestSha256: '24474c9ff08e67c812c8281c24553fd7a129bea226db516a3ded99e934bbb4fd' };
  const upgraded = checkProfile(profile, model, 'test', 'wasm');
  assert.equal(upgraded.format, 'bullseye-geometry-v2');
  assert.equal(upgraded.manifestSha256, profile.manifestSha256);
  assert.equal(upgraded.calibrationSha256, calibrationSha256);
  assert.equal(upgraded.accelerator, accelerator);
  assert.ok(!('extra' in upgraded));
  assert.throws(() => checkProfile(profile, model, 'test', 'webgpu'));
  assert.throws(() => checkProfile({ ...profile, manifestSha256: 'a'.repeat(64) }, model, 'test', 'wasm'));
  assert.throws(() => checkProfile(profile, { ...model, calibrationSha256: 'a'.repeat(64) }, 'test', 'wasm'));
});
