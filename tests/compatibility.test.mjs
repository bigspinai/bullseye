import assert from 'node:assert/strict';
import test from 'node:test';
import { openTracker, sdkVersion, targetSequence } from '@bigspinai/bullseye';
import { causalFilter, smoothRecording } from '@bigspinai/bullseye/filters';
import * as sdk from '@bigspinai/bullseye';

const fit = { kind: 'personal-fit', source: 'camera', sessionId: 'test', runId: 'first', geometryId: 'window',
  manifestSha256: '1'.repeat(64), revision: 1, origin: 'calibration', activatedAtMs: 0 };
const view = { geometryId: 'window', widthCssPx: 820, heightCssPx: 600, screenWidth: 1280, screenHeight: 800,
  display: { widthMm: 300, heightMm: 180 }, displayOffsetCssPx: { x: 30, y: 52 } };
const sample = (t, x) => ({ source: 'camera', sessionId: 'test', frameId: t, capturedAtMs: t, availableAtMs: t + 50,
  viewport: view, pose: { distanceMm: 560 }, state: 'calibrated', filter: 'raw', processing: 'live', fit,
  face: 'present', eyes: 'open', timing: 'capture', x, y: 98 });

test('legacy filters are explicit; no future or missing reading is labelled live gaze', () => {
  const a = sample(20, -35), b = sample(80, 90), c = sample(180, 240);
  const missing = { ...sample(100, 0), state: 'missing', reason: 'blink', eyes: 'closed' };
  delete missing.x; delete missing.y; delete missing.fit;
  const filter = causalFilter(fit);
  assert.ok(Math.abs(filter(a).x + 35) < 1e-8);
  const result = filter(b);
  assert.equal(result.filter, 'causal');
  assert.ok(Number.isFinite(result.fixationProbability));
  assert.equal(filter(missing), null);
  assert.ok(Math.abs(filter(c).x - c.x) < 1e-8);
  const out = smoothRecording(fit, [a, b, missing, c]);
  assert.equal(out.length, 4);
  assert.equal(out[2].reason, 'blink');
  assert.equal('x' in out[2], false);
  assert.ok(out.every(p => p.processing === 'deferred' && p.filter === 'hindsight'));
  assert.deepEqual(a, sample(20, -35));
  assert.throws(() => filter(c), /ordered/);
  assert.throws(() => smoothRecording(fit, [b, a]), /ordered/);
  assert.throws(() => smoothRecording(fit, [{ ...a, fit: { ...fit, revision: 2 } }]));
  assert.throws(() => smoothRecording(fit, [out[0]]));
});

test('the package has one tracker surface and no private or proposed entry points', async () => {
  for (const name of ['create', 'simulate', 'preflight', 'recordTrial', 'assertReplayRequest', 'bullseyeSource']) assert.ok(!(name in sdk));
  for (const name of ['live', 'experimental', 'backend']) {
    await assert.rejects(import(`@bigspinai/bullseye/${name}`), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
  }
});

test('main entry exposes the running SDK and rejects implicit persistence', async () => {
  assert.match(sdkVersion, /^\d+\.\d+\.\d+(?:-beta\.\d+)?$/);
  assert.equal(targetSequence('quick').length, 5);
  await assert.rejects(openTracker({ profiles: 'automatic' }), /profile policy/);
});
