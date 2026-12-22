import assert from 'node:assert/strict';
import test from 'node:test';
import { assertExamCoverage, isLiveSampleFor } from '@bigspinai/bullseye';

const fit = Object.freeze({
  kind: 'personal-fit',
  source: 'camera',
  sessionId: 'session',
  runId: 'attempt',
  geometryId: 'view',
  revision: 1,
  manifestSha256: 'a'.repeat(64),
  origin: 'calibration',
  activatedAtMs: 50,
});
const frame = Object.freeze({
  state: 'calibrated',
  source: 'camera',
  sessionId: 'session',
  frameId: 2,
  processing: 'live',
  filter: 'raw',
  fit,
  pose: null,
  face: 'present',
  eyes: 'open',
  capturedAtMs: 55,
  availableAtMs: 72,
  x: 200,
  y: 150,
  viewport: {
    geometryId: 'view',
    display: null,
    widthCssPx: 640,
    heightCssPx: 480,
    displayOffsetCssPx: null,
    scrollXCssPx: 0,
    scrollYCssPx: 0,
    devicePixelRatio: 2,
  },
});

test('only current live coordinates qualify; retain genuine off-screen misses', () => {
  assert(isLiveSampleFor(fit, frame));
  assert(isLiveSampleFor(fit, { ...frame, x: -300 }));
  for (const change of [
    { state: 'missing' },
    { state: 'provisional' },
    { state: 'uncalibrated' },
    { processing: 'deferred' },
    { filter: 'hindsight' },
    { source: 'simulator' },
    { sessionId: 'another' },
    { face: 'absent' },
    { eyes: 'closed' },
    { x: NaN },
    { y: Infinity },
    { capturedAtMs: 49 },
    { availableAtMs: 20 },
    { viewport: { ...frame.viewport, geometryId: 'resized' } },
  ]) {
    assert.equal(isLiveSampleFor(fit, { ...frame, ...change }), false);
  }
});

test('a stale, foreign, or newly personalized fit cannot quietly replace the study fit', () => {
  for (const change of [
    { revision: 0 },
    { revision: 2, origin: 'lora' },
    { origin: 'restored-profile' },
    { source: 'simulator' },
    { runId: 'retry' },
    { sessionId: 'other' },
    { geometryId: 'stale' },
    { manifestSha256: 'b'.repeat(64) },
    { activatedAtMs: 40 },
  ]) {
    assert.equal(isLiveSampleFor(fit, { ...frame, fit: { ...fit, ...change } }), false);
  }
});

const protocol = {
  id: 'three',
  version: '1',
  targets: ['left', 'center', 'right'].map((targetId, i) => ({
    purpose: 'validation',
    targetId,
    posture: 'neutral',
    settleMs: 250,
    captureMs: 300,
    point: { xNorm: 0.1 + i * 0.4, yNorm: 0.5 },
  })),
};
const missed = {
  targetId: 'left',
  status: 'measured',
  frameCount: 6,
  errorCssPx: 680,
  window: { geometryId: 'view', fromMs: 250, untilMs: 550 },
};
const lost = {
  targetId: 'center',
  status: 'missing',
  reason: 'blink',
  window: { geometryId: 'view', fromMs: 800, untilMs: 1100 },
};
const stopped = { targetId: 'right', status: 'not-presented', reason: { code: 'aborted' } };

test('large errors, lost signal and withdrawal remain in the scheduled denominator', () => {
  assert.doesNotThrow(() => assertExamCoverage(protocol, [missed, lost, stopped]));
  assert.throws(() => assertExamCoverage(protocol, [lost, stopped]));
  assert.throws(() => assertExamCoverage(protocol, [lost, missed, stopped]));
  assert.throws(() => assertExamCoverage(protocol, [missed, missed, stopped]));
  assert.throws(() => assertExamCoverage({ ...protocol, targets: [] }, []));
});

test('a missing measurement cannot be counted as a perfect prediction', () => {
  for (const change of [{ frameCount: 0, errorCssPx: 0 }, { errorCssPx: -1 }, { errorCssPx: NaN }]) {
    assert.throws(() => assertExamCoverage(protocol, [{ ...missed, ...change }, lost, stopped]));
  }
});
