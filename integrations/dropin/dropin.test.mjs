import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { needsPostureReanchor, normToTargetMm, shouldAcceptStreamFrame } from '@bigspinai/bullseye/dropin';

test('DropIn compatibility preserves old pose, centered-screen and backpressure boundaries', () => {
  const base = { zMm: 500, rollDeg: 0, yawDeg: 0 };
  assert.equal(needsPostureReanchor({ ...base, faceFound: true, zMm: 610 }, base), true);
  assert.equal(needsPostureReanchor({ ...base, faceFound: false, yawDeg: 50 }, base), false);
  assert.deepEqual([...normToTargetMm(.25, .75, { viewW: 1200, viewH: 800, ppm: 4 })], [-75, 50]);
  const frame = { acceptedCount: 3, tRelMs: 5000, lastAcceptedRelMs: 4990, inFlightChunks: 5 };
  assert.equal(shouldAcceptStreamFrame(frame), true);
  assert.equal(shouldAcceptStreamFrame({ ...frame, tRelMs: 5001 }), false);
  assert.equal(shouldAcceptStreamFrame({ ...frame, acceptedCount: 450 }), false);
});

// A change here changes a study. Update a hash only as a reviewed decision.
test('Frozen study scripts match their reviewed hashes', async () => {
  for (const [name, expected] of Object.entries({
    'worker.js': 'c11d49938c54c0ed3237386218cc559a6a694b413ff81d7bc16ea9419463713a',
    'calibration.js': 'b225eca2034030234862bc43ab96cdde55fc72bda62608500d1eeb18e7d4cc68',
    'kernel/browser_features.js': '9666c356d0b4b4b1c0a456b56dfa8cf5d558a07f238135d547c4b5bf5c46b3b5',
    'kernel/hindsight_tracker.js': 'c117c18cefc0b348a05e83f3f038566f7ef0f06a59f64a94cad5aa3b251d5543',
    'kernel/lora_trainer.js': '14968ed8ea6c07b055bb7c12df4deae8b500422e4d9bae40c5db7d941951fddf',
  })) {
    const bytes = await readFile(new URL(name, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, name);
  }
});
