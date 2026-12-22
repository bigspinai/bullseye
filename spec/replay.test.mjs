import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPrivacy } from '@bigspinai/bullseye';
import { assertReplayRequest } from './replay.ts';

const identity = { sessionId: 's1', source: 'camera', runId: 'r1' };
const session = { ...identity, privacy: { ...defaultPrivacy, replay: 'session-memory' } };
const request = {
  training: { ...identity, purpose: 'training', recordingId: 'A' },
  exam: { ...identity, purpose: 'held-out', recordingId: 'B' },
  checkpointsMs: [0, 5000, 10000],
  strategies: [{ method: 'hierbayes', personalization: 'none' }],
};

test('replay needs explicit permission; zero is a valid initial checkpoint', () => {
  assert.throws(() => assertReplayRequest({ ...session, privacy: defaultPrivacy }, request), /not enabled/);
  assert.doesNotThrow(() => assertReplayRequest(session, request));
});

test('replay rejects swapped, reused, cross-run, cross-session and simulated handles', () => {
  for (const override of [
    { purpose: 'training' },
    { recordingId: 'A' },
    { recordingId: '' },
    { sessionId: 's2' },
    { runId: 'r2' },
    { source: 'simulator' },
  ]) {
    assert.throws(
      () => assertReplayRequest(session, { ...request, exam: { ...request.exam, ...override } }),
      TypeError,
    );
  }
  assert.throws(
    () => assertReplayRequest(session, { ...request, training: request.exam, exam: request.training }),
    TypeError,
  );
});

test('invalid or empty comparison plans are not silently repaired', () => {
  for (const checkpointsMs of [[], [-1], [1, 1], [2, 1], [NaN], [Infinity]]) {
    assert.throws(() => assertReplayRequest(session, { ...request, checkpointsMs }), RangeError);
  }
  assert.throws(() => assertReplayRequest(session, { ...request, strategies: [] }), RangeError);
  assert.throws(() => assertReplayRequest(session, { ...request, signal: AbortSignal.abort() }), {
    name: 'AbortError',
  });
});
