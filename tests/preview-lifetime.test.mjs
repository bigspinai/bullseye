// Exercise the public orchestration in ordinary CI without browser assets.
// The optional test:live suite uses real workers, landmark detection and Wave 6.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openPreview, openTracker, targetSequence } from '@bigspinai/bullseye';

function browser(t) {
  const mock = (name, value) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  };
  const track = Object.assign(new EventTarget(), {
    stops: 0, readyState: 'live', stop() { this.stops++; this.readyState = 'ended'; },
  });
  const video = {
    srcObject: null, videoWidth: 640, videoHeight: 480, callback: null,
    play: async () => {}, pause() {},
    requestVideoFrameCallback(callback) { this.callback = callback; return 0; },
    cancelVideoFrameCallback(id) { assert.equal(id, 0); this.callback = null; },
  };
  const world = {
    track, video, requests: [], frames: [], terminations: 0,
    reply(data) { this.worker.onmessage({ data }); },
    tick(presentedFrames, captureTime) {
      video.callback(performance.now(), { presentedFrames, captureTime });
      return Promise.resolve();
    },
  };
  mock('Worker', class {
    constructor() { world.worker = this; }
    postMessage(request) {
      if (request.kind === 'load') {
        world.load = request;
        queueMicrotask(() => world.reply({ kind: 'ready', model: { manifestSha256: 'f'.repeat(64),
          calibrationSha256: 'a3600fa8390c16ed0423838a78bc6e7ec4dbf2d7f0706e550f9cf80605185f33' } }));
      } else {
        world.frames.push(request);
        if (request.kind === 'fit') queueMicrotask(() => world.reply({ kind: 'fitted', runId: request.runId,
          checkpoints: [{ targets: request.groups.length, frames: 10, elapsedMs: 1000, fitDurationMs: 1 }] }));
      }
    }
    terminate() { world.terminations++; }
  });
  mock('location', { href: 'https://example.org/' });
  mock('MediaStream', class {});
  mock('navigator', { mediaDevices: { async getUserMedia(request) {
    world.requests.push(request);
    return { getTracks: () => [track], getVideoTracks: () => [track] };
  } } });
  mock('document', Object.assign(new EventTarget(), {
    createElement: tag => tag === 'video' ? video : { style: {}, dataset: {}, append() {}, setAttribute() {}, remove() {} }, hidden: false,
  }));
  mock('requestAnimationFrame', cb => { world.animation = cb; return 1; });
  mock('cancelAnimationFrame', () => { world.animation = null; });
  mock('createImageBitmap', async () => ({ close() {} }));
  mock('screen', { width: 1200, height: 700 });
  mock('window', Object.assign(new EventTarget(), {
    isSecureContext: true, setTimeout, createImageBitmap, screenX: 0, screenY: 0, devicePixelRatio: 1,
    visualViewport: Object.assign(new EventTarget(), { scale: 1, offsetLeft: 0, offsetTop: 0 }),
    innerWidth: 1200, innerHeight: 650, outerWidth: 1200, outerHeight: 700, scrollX: 0, scrollY: 0,
  }));
  return world;
}

const estimate = { kind: 'estimate', estimate: { state: 'provisional', basis: 'population', pose: null, x: -40, y: 42 } };

test('personal revisions are session-bound, never echo coordinates to games and ignore in-flight or stale fits', async t => {
  const sim = browser(t);
  let now = 1000, id = 0;
  t.mock.method(performance, 'now', () => now);
  let approved = false, ruleCalls = 0;
  const tracker = await openTracker({ assets: './model/', accept: evidence => {
    ruleCalls++; evidence.outcomes.length = 0; // a host cannot edit the real receipt
    return approved;
  } });
  t.after(() => tracker.dispose());
  const gaze = [];
  tracker.onGaze(value => gaze.push(value));
  const tick = async () => { now += 50; await sim.tick(++id, now); };
  const game = {
    id: 'test', version: '1', requirements: { feedback: 'none', headPose: false },
    async run(ctx) {
      let deliveries = 0;
      ctx.onFrame(frame => {
        assert.equal('x' in frame || 'y' in frame, false);
        assert.equal(frame.state, 'uncalibrated'); deliveries++;
      });
      for (const [i, point] of targetSequence('quick').entries()) {
        const start = now;
        await tick(); sim.reply(estimate); await tick(); sim.reply(estimate);
        now += 10;
        ctx.submit({ purpose: 'calibration', targetId: String(i), geometryId: ctx.viewport.geometryId,
          target: { kind: 'stationary', point }, evidence: { kind: 'scheduled' }, fromMs: start, untilMs: now });
      }
      assert.equal(deliveries, 10);
      return 'completed';
    },
  };
  const opts = { game, mount: { append() {} } };
  const first = await tracker.calibrate(opts);
  assert.equal(first.status, 'calibrated');
  assert.equal(first.fit.revision, 1);
  assert.equal(first.admittedFrames, 10);
  assert.equal(sim.requests.length, 1);
  await assert.rejects(tracker.start({ ...first.fit }), /current personal fit/);
  await assert.rejects(tracker.validate(first.fit, { exam: {} }), /Unsupported live tracker option: exam/);
  await assert.rejects(tracker.validate(first.fit, { protocol: 'adaptive' }), /quick or field/);
  await assert.rejects(tracker.calibrate({ benchmark: 'yes' }), /boolean benchmark/);
  await assert.rejects(tracker.calibrate({ personalization: 'lora' }), /Unsupported live tracker option: personalization/);
  assert.equal(tracker.fit, first.fit); // invalid changes do not clear the active fit
  const predicted = { ...estimate, projections: [{ x: 7, y: 9 }] };
  let exposed = 0;
  tracker.onFrame(frame => { if (frame.state === 'calibrated') exposed++; });
  await tick(); sim.reply(predicted);
  assert.equal(gaze.length, 0);
  assert.equal(exposed, 0);
  await assert.rejects(tracker.start(first.fit), /all six/);
  assert.throws(() => tracker.record(first.fit), /all six/);
  const verify = async fit => {
    let done;
    window.setTimeout = (fn, ms) => { if (ms === 520) { done = fn; return 0; } return setTimeout(fn, ms); };
    const pending = tracker.validate(fit, { mount: opts.mount });
    sim.animation();
    for (let i = 0; i < 6; i++) {
      now += 500; await tick(); sim.reply(predicted); now += 750; sim.animation();
    }
    done(); return pending;
  };
  const denied = await verify(first.fit);
  assert.equal(denied.accepted, false); assert.equal(denied.outcomes.length, 6);
  assert.equal(exposed, 0);
  await assert.rejects(tracker.start(first.fit), /study rule/);
  assert.throws(() => tracker.record(first.fit), /study rule/);
  approved = true;
  assert.equal((await verify(first.fit)).accepted, true);
  const trial = tracker.record(first.fit, { drainMs: 0 });
  assert.equal(tracker.tracking, false);
  await tick(); sim.reply(predicted); now++;
  assert.equal((await trial.finish()).samples.length, 1);
  assert.equal(gaze.length, 0);
  assert.equal(ruleCalls, 2);
  const interrupted = tracker.record(first.fit);
  assert.throws(() => tracker.record(first.fit), /current activity/);
  await tracker.stop();
  assert.equal((await interrupted.finish()).status, 'interrupted');
  assert.equal(tracker.accepted, true); // pausing cannot erase the validation or splice two trials
  approved = false;
  assert.equal((await verify(first.fit)).accepted, false);
  assert.throws(() => tracker.record(first.fit), /study rule/);
  approved = true;
  await verify(first.fit);
  await tracker.start(first.fit);
  await assert.rejects(tracker.calibrate(opts), /stop the gaze stream/);
  await tick(); sim.reply(predicted);
  assert.equal(gaze.at(-1).x, 7);
  assert.equal(gaze.at(-1).fit, first.fit);
  await tracker.stop();
  const second = await tracker.calibrate(opts);
  assert.equal(second.fit.revision, 2);
  await assert.rejects(tracker.start(first.fit), /current personal fit/);
  assert.equal(tracker.accepted, false);
  await verify(second.fit);
  await tracker.start(second.fit);
  await tick(); tracker.reset(); sim.reply(predicted);
  assert.equal(gaze.length, 1);
  assert.equal(tracker.fit, null);
  assert.equal(sim.requests.length, 1);
  assert.equal(sim.track.stops, 0);

  // Change only the screen origin during the final drain. No resize event or
  // subsequent frame is available to invalidate the fit before scoring.
  const third = await tracker.calibrate(opts);
  let drain;
  window.setTimeout = (fn, ms) => {
    if (ms === 520) { drain = fn; return 0; }
    return setTimeout(fn, ms);
  };
  const exam = tracker.validate(third.fit, { mount: opts.mount });
  sim.animation();
  for (let i = 0; i < 6; i++) {
    now += 500; await tick(); sim.reply(predicted);
    now += 750; sim.animation();
  }
  assert.equal(typeof drain, 'function');
  window.screenX += 8;
  drain();
  const result = await exam;
  assert.equal(result.interrupted, true);
  assert.equal(ruleCalls, 5); // not called on interrupted validation
  assert.equal(result.accepted, false);
  assert.equal(result.outcomes.length, 6);
  assert.ok(result.outcomes.every(o => o.status === 'measured'));
  assert.equal(tracker.fit, null);
  await assert.rejects(tracker.start(third.fit), /current personal fit/);
});

test('profiles require opt-in, a current geometry and a complete fresh validation, never pooled windows', async t => {
  const sim = browser(t);
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const tracker = await openTracker({ assets: './model/', profiles: 'local-opt-in' });
  t.after(() => tracker.dispose());
  let geometryId;
  const off = tracker.onFrame(frame => { geometryId = frame.viewport.geometryId; });
  await sim.tick(1, now); sim.reply(estimate); off();
  const profile = { format: 'bullseye-geometry-v1', geometryId,
    manifestSha256: 'e4ee602a1c1e2e3451b26e3e89c3941981b9d9733a87b3239f59edac04305bfd',
    preset: 'quick', points: targetSequence('quick'), game: { id: 'dots', version: '1', requirements: { feedback: 'none', headPose: false } },
    coefficients: { params13: Array(13).fill(0), covPost: Array(169).fill(0), sigmaObsMm: 1, zCalMm: 500 } };
  assert.throws(() => tracker.restoreProfile(profile, { sameCamera: false }));
  const fit = tracker.restoreProfile(profile, { sameCamera: true });
  profile.coefficients.params13[0] = NaN;
  assert.throws(() => tracker.exportProfile(fit), /all six/);
  assert.throws(() => tracker.restoreProfile(profile, { sameCamera: true }));
  let drain;
  window.setTimeout = (fn, ms) => { if (ms === 520) { drain = fn; return 0; } return setTimeout(fn, ms); };
  for (const miss of [1, 2, -1]) {
    const pending = tracker.validate(fit, { mount: { append() {} } });
    sim.animation();
    for (let i = 0; i < 6; i++) {
      now += 600;
      if (i !== miss) { await sim.tick(now, now); sim.reply({ ...estimate, projections: [{ x: 3, y: 9 }] }); }
      now += 700; sim.animation();
    }
    drain();
    const report = await pending;
    assert.equal(report.outcomes.filter(o => o.status === 'measured').length, miss === -1 ? 6 : 5);
    if (miss !== -1) await assert.rejects(tracker.start(fit), /all six/);
  }
  const exported = tracker.exportProfile(fit);
  assert.equal(exported.coefficients.params13[0], 0);
  assert.equal(exported.manifestSha256, profile.manifestSha256);
  assert.equal(exported.format, 'bullseye-geometry-v2');
  assert.equal(exported.calibrationSha256, tracker.model.calibrationSha256);
  await tracker.start(fit);
  assert.equal(tracker.tracking, true);
  await tracker.stop();
  assert.equal(tracker.tracking, false);
});

test('loss, cancellation, unsupported games and a resize never create a fit', async t => {
  const sim = browser(t);
  const tracker = await openTracker({ assets: './model/' });
  t.after(() => tracker.dispose());
  const mount = { append() {} };
  const game = { id: 'test', version: '1', requirements: { feedback: 'none', headPose: false }, run: async () => 'needs-assistance' };
  const lost = await tracker.calibrate({ game, mount });
  assert.equal(lost.reason.code, 'insufficient-evidence');
  await assert.rejects(tracker.calibrate({ game: 'arcade', mount }), /stationary/);
  await assert.rejects(tracker.calibrate({ game: '', mount }), /stationary/);
  await assert.rejects(openTracker({ assets: './model/', backend: 'saccade' }), /Unsupported live tracker option: backend/);
  const abort = new AbortController();
  const pending = tracker.calibrate({ game: { ...game, run: () => new Promise(() => {}) }, mount, signal: abort.signal });
  abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const resize = tracker.calibrate({ game: { ...game, run: () => new Promise(() => {}) }, mount });
  window.innerWidth--;
  window.dispatchEvent(new Event('resize'));
  await assert.rejects(resize, /changed/);
  assert.equal(tracker.fit, null);
  assert.equal(sim.frames.filter(f => f.kind === 'fit').length, 0);
});

test('isolated hosts cap parallel work at four, allow explicit serial and record the selection', async t => {
  const sim = browser(t);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { value: true, configurable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'crossOriginIsolated', previous);
    else delete globalThis.crossOriginIsolated;
  });
  for (const [cores, options, expected] of [[16, {}, 4], [16, { cpuThreads: 1 }, 1], [16, { cpuThreads: 3 }, 3], [2, {}, 2]]) {
    navigator.hardwareConcurrency = cores;
    sim.track.readyState = 'live'; // The mock hands out the same object on each acquisition.
    const tracker = await openTracker(options);
    assert.equal(sim.load.cpuThreads, expected);
    assert.equal(tracker.stats().cpuThreads, expected);
    await tracker.dispose();
  }
});

test('deferred capture: bounded backpressure, abort, late results, revision loss and camera shutdown', async t => {
  const sim = browser(t);
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const tracker = await openTracker({ profiles: 'local-opt-in', processing: 'deferred', devicePolicy: { maxPending: 2 } });
  let geometryId, leaked = 0;
  tracker.onFrame(() => leaked++); tracker.onGaze(() => leaked++);
  tracker.onSignal(f => { geometryId = f.viewport.geometryId; assert.ok(!('x' in f) && !('y' in f)); });
  async function capture(ms = 300) {
    now += ms;
    await sim.tick(now, now);
    if (sim.frames.at(-1)?.time === now) sim.reply({ kind: 'prepared', time: now, reason: null, pose: null });
    return now;
  }
  const result = (time, x = 40) => sim.reply({ ...estimate, time, projections: [{ x, y: -25 }] });
  await capture();
  const fit = tracker.restoreProfile({ format: 'bullseye-geometry-v2', manifestSha256: 'a'.repeat(64), geometryId,
    calibrationSha256: tracker.model.calibrationSha256, accelerator: 'wasm',
    preset: 'quick', points: targetSequence('quick'), game: { id: 'dots', version: '1', requirements: { feedback: 'none', headPose: false } },
    coefficients: { params13: Array(13).fill(0), covPost: Array(169).fill(0), sigmaObsMm: 1, zCalMm: 500 } }, { sameCamera: true });
  assert.throws(() => tracker.record(fit), /six/);
  const check = tracker.validate(fit, { mount: { append() {} } });
  sim.animation();
  for (let i = 0; i < 6; i++) {
    const time = await capture(550); now += 750; result(time); sim.animation();
  }
  const report = await check;
  assert.equal(report.run.pipeline.processing, 'deferred');
  assert.ok(report.outcomes.every(o => o.status === 'measured'));
  assert.equal(report.quality.latencyMs.median, 750);
  await assert.rejects(tracker.start(fit), /no live gaze/);
  const first = tracker.record(fit);
  const a = await capture(), b = await capture(); await capture();
  assert.equal(tracker.stats().pending, 2); assert.equal(tracker.stats().dropped, 1);
  now++;
  const finish = first.finish();
  assert.throws(() => tracker.record(fit), /activity/);
  result(a); result(b);
  const partial = await finish;
  assert.equal(partial.status, 'interrupted'); assert.equal(partial.samples.length, 2);
  assert.deepEqual(partial.lost, [{ t: 900, reason: 'dropped' }]);
  const stop = new AbortController();
  const cancelled = tracker.record(fit, { signal: stop.signal });
  const old = await capture(); const waiting = cancelled.finish(); stop.abort();
  assert.equal((await waiting).status, 'interrupted'); assert.equal(tracker.stats().pending, 0);
  const fresh = tracker.record(fit); const last = await capture(); now += 50;
  const recorded = fresh.finish(); result(old, 777); now += 1200; result(last);
  const trial = await recorded;
  assert.equal(trial.status, 'complete'); assert.equal(trial.durationMs, 350);
  assert.deepEqual(trial.samples, [{ t: 300, x: 40, y: -25 }]);
  assert.deepEqual(trial.delaysMs, [1250]);
  const undrained = tracker.record(fit, { drainMs: 0 }); await capture(); now++;
  assert.equal((await undrained.finish()).status, 'interrupted');
  const moved = tracker.record(fit); await capture(); now++;
  window.innerWidth--; window.dispatchEvent(new Event('resize'));
  assert.equal((await moved.finish()).status, 'interrupted');
  assert.equal(tracker.fit, null); assert.equal(tracker.stats().pending, 0);
  assert.equal(leaked, 0); assert.equal(tracker.stats().peakPending, 2);
  sim.track.dispatchEvent(new Event('ended'));
  assert.equal((await tracker.closed).reason, 'camera-ended'); assert.equal(sim.track.stops, 1);
});

test('one frame in flight, unclipped positions, stale geometry invalidation and teardown', async t => {
  const sim = browser(t);
  const received = [];
  const preview = await openPreview({ assets: './model/' });
  preview.onFrame(frame => received.push(frame));
  assert.equal(sim.requests[0].audio, false);
  assert.equal(sim.load.cpuThreads, 1);
  assert.equal(preview.stats().cpuThreads, 1);
  assert.equal(preview.onGaze, undefined);
  await sim.tick(1, performance.now() - 5);
  await sim.tick(3, performance.now() - 4);
  assert.equal(sim.frames.length, 1);
  sim.reply(estimate);
  assert.equal(received[0].x, -40);
  assert.equal(received[0].timing, 'capture');
  assert.equal(received[0].filter, 'raw');
  await sim.tick(4, performance.now() - 2);
  window.innerWidth--;
  sim.reply(estimate);
  assert.equal(received[1].reason, 'invalid-geometry');
  assert.equal('x' in received[1], false);
  assert.equal(preview.stats().missedCallbacks, 1);
  assert.equal(preview.stats().busyDrops, 1);
  assert.equal(preview.stats().points, 1);
  await sim.tick(5);
  await preview.dispose();
  sim.reply(estimate);
  await preview.dispose();
  assert.equal(received.length, 2);
  assert.equal(sim.track.stops, 1);
  assert.equal(sim.terminations, 1);
  assert.equal(sim.video.srcObject, null);
  assert.equal(sim.video.callback, null);
  assert.equal((await preview.closed).reason, 'disposed');
});

test('a stale first prediction cannot start the clock; exactly 500 ms is still usable', async t => {
  const sim = browser(t);
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const preview = await openPreview({ assets: './model/' });
  const frames = [];
  preview.onFrame(frame => frames.push(frame));
  await sim.tick(1, now);
  now += 501;
  sim.reply(estimate);
  assert.equal(frames[0].state, 'missing');
  assert.equal(frames[0].reason, 'stale');
  assert.equal('x' in frames[0] || 'y' in frames[0], false);
  assert.equal(preview.stats().points, 0);
  assert.equal(preview.stats().firstPointMs, null);
  await sim.tick(2, now);
  now += 500;
  sim.reply(estimate);
  assert.equal(frames[1].state, 'provisional');
  assert.equal(frames[1].x, -40);
  assert.equal(preview.stats().points, 1);
  assert.equal(preview.stats().firstPointMs, 1001);
  await preview.dispose();
});

for (const [key, value] of [['scale', 1.25], ['offsetLeft', 10], ['offsetTop', 12]]) {
  test(`visual viewport ${key} alone invalidates an in-flight result and prevents reopening`, async t => {
    const sim = browser(t);
    const preview = await openPreview({ assets: './model/' });
    const frames = [];
    preview.onFrame(frame => frames.push(frame));
    await sim.tick(1);
    window.visualViewport[key] = value;
    sim.reply(estimate); // delivery must recheck even if the browser hasn't sent an event yet
    assert.equal((await preview.closed).reason, 'failed');
    assert.equal(sim.track.stops, 1);
    assert.equal(preview.stats().points, 0);
    assert.deepEqual(frames, []);
    await assert.rejects(openPreview({ assets: './model/' }), /zoomed or panned/);
    assert.equal(sim.requests.length, 1);
  });
}

test('a transient visual pan stops the run even between captures', async t => {
  const sim = browser(t);
  const preview = await openPreview({ assets: './model/' });
  window.visualViewport.offsetLeft = 2;
  window.visualViewport.dispatchEvent(new Event('scroll'));
  window.visualViewport.offsetLeft = 0;
  assert.equal((await preview.closed).reason, 'failed');
  assert.equal(sim.track.stops, 1);
});

test('stalled playback can be cancelled; caller mutation cannot transfer ownership', async t => {
  const sim = browser(t);
  const playing = Promise.withResolvers();
  sim.video.play = () => { playing.resolve(); return new Promise(() => {}); };
  const controller = new AbortController();
  const camera = { ownership: 'sdk', constraints: { width: { ideal: 640 } } };
  const pending = openPreview({ assets: './model/', camera, signal: controller.signal });
  camera.ownership = 'host';
  camera.constraints.width.ideal = 320;
  await playing.promise;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(sim.requests[0].video.width.ideal, 640);
  assert.equal(sim.track.stops, 1);
  assert.equal(sim.terminations, 1);
  assert.equal(sim.video.srcObject, null);
});

test('hiding a preview closes the camera even with a bitmap pending', async t => {
  const sim = browser(t);
  const capture = Promise.withResolvers();
  let closed = 0;
  t.mock.method(globalThis, 'createImageBitmap', () => capture.promise);
  const preview = await openPreview({ assets: './model/' });
  await sim.tick(1);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  capture.resolve({ close() { closed++; } });
  await capture.promise;
  assert.equal((await preview.closed).reason, 'hidden');
  assert.equal(sim.track.stops, 1);
  assert.equal(sim.frames.length, 0);
  assert.equal(closed, 1);
});

test('throwing startup hooks do not leak the worker or request the camera', async t => {
  const sim = browser(t);
  await assert.rejects(openPreview({ assets: './model/', onStage() { throw new Error('host stopped'); } }), /host stopped/);
  assert.equal(sim.terminations, 1);
  assert.equal(sim.requests.length, 0);
});

test('no estimate after track loss; consumer failure is terminal', async t => {
  const sim = browser(t);
  const preview = await openPreview({ assets: './model/' });
  preview.onFrame(() => { throw new Error('draw failed'); });
  await sim.tick(1);
  sim.reply(estimate);
  assert.equal((await preview.closed).error.message, 'draw failed');
  sim.track.dispatchEvent(new Event('ended'));
  assert.equal(sim.terminations, 1);
  assert.equal(sim.track.stops, 1);
});
