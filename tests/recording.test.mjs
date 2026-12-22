import assert from 'node:assert/strict';
import test from 'node:test';
const { recordTrial, bufferedTrial } = await import(new URL('./recording/trial.js', import.meta.resolve('@bigspinai/bullseye')));
import { saccadeSource } from '@bigspinai/bullseye/saccade';
import { createJsPsych, trialExtension } from '@bigspinai/bullseye/jspsych';

function stream(t) {
  let now = 100, listener, running = true;
  t.mock.method(performance, 'now', () => now);
  return {
    source: { engine: 'bullseye', model: 'fixture', smoothingFrames: 1, active: () => running,
      subscribe(cb) { listener = cb; return () => { listener = undefined; }; } },
    emit(time, patch = {}) {
      listener?.({ clock: 'capture', skipped: 0, capturedAtMs: time, availableAtMs: time + 20, state: 'measured', x: 40, y: 70, ...patch });
    },
    active: () => !!listener, stop() { running = false; }, at(ms) { now = ms; },
  };
}

test('trial freezes the element transform, drains pre-end frames and preserves gaps and offscreen points', async t => {
  const camera = stream(t);
  const rect = { left: 20, top: 40, width: 100, height: 120 };
  const recording = recordTrial(camera.source, { element: { getBoundingClientRect: () => rect }, targetWidth: 200 });
  rect.left = 45;
  camera.emit(99); camera.emit(110); camera.emit(130, { state: 'missing', reason: 'blink' });
  camera.at(150);
  const pending = recording.finish();
  assert.equal(recording.finish(), pending);
  camera.emit(145, { x: -2, skipped: 2 }); camera.emit(150);
  const result = await pending;
  assert.deepEqual(result.samples, [{ t: 10, x: 40, y: 60 }, { t: 45, x: -44, y: 60 }]);
  assert.deepEqual(result.lost, [{ t: 30, reason: 'blink' }]);
  assert.equal(result.durationMs, 50); assert.equal(result.skipped, 2);
  assert.equal(camera.active(), false);
});

test('interrupted trial is labelled, detached and cannot resume on another fit', async t => {
  const camera = stream(t);
  const controller = new AbortController();
  const recording = recordTrial(camera.source, { signal: controller.signal });
  controller.abort(); camera.emit(105);
  const report = await recording.finish();
  assert.equal(report.status, 'interrupted'); assert.equal(report.samples.length, 0);
  assert.equal(camera.active(), false);
  camera.stop();
  assert.throws(() => recordTrial(camera.source));
});

test('jsPsych trial follows Saccade live column names and trial-relative capture time', async t => {
  const camera = stream(t);
  const Extension = trialExtension(() => ({ record: opts => recordTrial(camera.source, opts) }), { columns: 'saccade', drainMs: 0 });
  const el = { getBoundingClientRect: () => ({ x: 5, left: 5, y: 6, top: 6, width: 50, height: 60, right: 55, bottom: 66 }) };
  const extension = new Extension({ getDisplayElement: () => ({ querySelector: () => el }) });
  assert.throws(() => extension.initialize({ mode: 'deferred' }), /factory/);
  await extension.initialize();
  extension.on_start({ targets: ['#photo'] });
  camera.at(120); extension.on_load(); camera.emit(115); camera.emit(130, { x: 1.7 }); camera.at(200);
  const result = await extension.on_finish();
  assert.deepEqual(result.saccade_data, [{ t: 10, x: 2, y: 70 }]);
  assert.equal(result.saccade_targets['#photo'].height, 60);
  assert.equal(result.saccade_timing.trial_start, 120);
  assert.equal(result.bullseye.engine, 'bullseye');
});

test('Saccade adapter uses mean capture, rejects deferred mode and strips raw fields and URLs', async t => {
  const clock = stream(t);
  globalThis.window = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 2 };
  t.after(() => { delete globalThis.window; });
  const kernel = new Float32Array(2);
  const tracker = { running: true, mode: 'deferred', getSmoothingFrames: () => 2, getKernel: () => kernel,
    getModelIdentity: () => ({ url: 'secret', sha256: 'd'.repeat(64) }), onFrame(cb) { this.cb = cb; return () => { this.cb = null; }; } };
  assert.throws(() => saccadeSource(tracker)); tracker.mode = 'live';
  const recording = saccadeSource(tracker).record({ drainMs: 0 });
  tracker.cb({ gaze: { x: .25, y: .75 }, faceFound: true, crop: 'secret', time: { capture: 200, emit: 250, meanCapture: 180, source: 'captureTime' } });
  clock.at(300); tracker.getKernel = () => null;
  const result = await recording.finish();
  assert.deepEqual(result.samples, [{ t: 80, x: 200, y: 450 }]);
  assert.equal(result.status, 'interrupted'); assert.doesNotMatch(JSON.stringify(result), /secret/);
  assert.equal(tracker.running, true); assert.equal(tracker.cb, null);
});

test('intentional sampling is never frame loss, including in Saccade columns', async t => {
  const clock = stream(t);
  for (const [busy, presentationGaps, dropped] of [[0, 0, 0], [2, 1, 3]]) {
    clock.at(0);
    const trial = bufferedTrial('fixture', {}, { signal: new AbortController().signal, drain: async () => true,
      counters: () => ({ sampledOut: 5, busy, presentationGaps }), cancel() {}, end() {} });
    const Extension = trialExtension(() => ({ record: () => trial.recording }), { columns: 'saccade' });
    const task = new Extension({ getDisplayElement: () => ({}) });
    task.on_start(); task.on_load();
    for (const [frameId, capturedAtMs] of [[1, 0], [7 + dropped, 250]]) {
      trial.receive({ frameId, capturedAtMs, availableAtMs: capturedAtMs + 700, clock: 'capture', skipped: 0,
        state: 'measured', x: 20, y: 60 });
    }
    clock.at(400);
    const result = await task.on_finish();
    assert.equal(result.bullseye.capture.sampledOut, 5);
    assert.equal(result.bullseye.skipped, dropped);
    assert.equal(result.saccade_timing.dropped_frames, dropped);
  }
});

test('jsPsych setup accepts a whole number of attempts and nothing else', () => {
  const accept = () => true;
  for (const attempts of [1, 3, 10]) assert.equal(typeof createJsPsych({ accept, attempts }).setup, 'function');
  for (const attempts of [0, -1, 1.5, NaN, '3', null]) {
    assert.throws(() => createJsPsych({ accept, attempts }), TypeError, String(attempts));
  }
  assert.throws(() => createJsPsych({ accept, retries: 2 }), /Unsupported jsPsych setup option: retries/);
});
