import test from 'node:test';
import assert from 'node:assert/strict';
import { openTracker, openPreview } from '@bigspinai/bullseye';

const entry = import.meta.resolve('@bigspinai/bullseye');
const internal = path => import(new URL(`./${path}.js`, entry));
const { Probe, devicePolicy } = await internal('tracker/device');
const { Credits } = await internal('recording/credits');
const { Backlog } = await internal('recording/backlog');
const { watchVideo } = await internal('capture/video');
const { bufferedTrial } = await import(new URL('./recording/trial.js', entry));
const pause = () => new Promise(resolve => setTimeout(resolve, 5));

test('unsupported choices fail before opening a worker, downloading, or asking for a camera', async () => {
  for (const devicePolicy of [null, [], { minLiveHz: 0 }, { maxLiveDelayMs: 501 }, { deferredHz: 0 },
    { maxPending: 513 }, { maxPending: 1.5 }, { maxDrainMs: Infinity }, { unbounded: true }]) {
    await assert.rejects(openTracker({ processing: 'auto', devicePolicy }), /policy/);
  }
  await assert.rejects(openTracker({ processing: 'offline' }), /deferred/);
  await assert.rejects(openTracker({ execution: 'cloud' }), /worker/);
  await assert.rejects(openPreview({ processing: 'deferred' }), /Unsupported/);
});

test('probe rejects no-face speedups, excludes warm-up and uses inclusive p90 and rate thresholds', () => {
  const policy = devicePolicy({ minLiveHz: 5, maxLiveDelayMs: 200 });
  const probe = new Probe(policy);
  const sample = (t, dt, valid = true) => probe.observe(t, t / 50, 'stable', dt, valid, 'worker', 4);
  for (let t = 0; t < 2000; t += 50) assert.equal(sample(t, 2, false), null);
  assert.equal(sample(2000, 910), null);
  for (let t = 2200; t < 3200; t += 200) assert.equal(sample(t, 190), null);
  const check = sample(3200, 200);
  assert.equal(check.networkFrames, 6); assert.equal(check.observedHz, 20);
  assert.equal(check.usableHz, 5); assert.equal(check.p90Ms, 200); assert.equal(check.late, 0);
  assert.equal(check.mode, 'live'); assert.equal(check.reason, 'within-budget');
  assert.ok(Object.isFrozen(check) && Object.isFrozen(check.policy));
});

test('probe distinguishes late results from poor throughput and refuses a geometry switch', () => {
  function probe(dt, step) {
    const p = new Probe(devicePolicy());
    let result;
    for (let i = 0; i <= 6; i++) result = p.observe(i * step, i, 'one', dt, true, 'main', 1);
    return result;
  }
  const slow = probe(650, 700);
  assert.equal(slow.mode, 'deferred'); assert.equal(slow.late, 6);
  assert.equal(slow.usableHz, 0); assert.equal(slow.reason, 'latency');
  assert.equal(probe(50, 400).reason, 'rate');
  const p = new Probe(devicePolicy());
  p.observe(0, 0, 'one', 20, true, 'worker', 1);
  assert.throws(() => p.observe(100, 1, 'two', 20, true, 'worker', 1), /Display changed/);
});

test('one bounded batch includes in-flight work; seal waits for the last bitmap and all predictions', async () => {
  const commands = [], drops = [], s = {};
  const credits = new Credits(2, (...args) => commands.push(args), f => drops.push(f.time));
  credits.select(s); credits.admit({ time: 10 }); credits.admit({ time: 20 });
  assert.equal(credits.full, true); assert.throws(() => credits.admit({ time: 30 }));
  const done = credits.drain(s, new AbortController().signal, 1000, true);
  assert.deepEqual(commands, []);
  credits.complete(10); assert.throws(() => credits.admit({ time: 40 }));
  credits.submitted(credits.batch); assert.deepEqual(commands, [['flush', 1]]);
  credits.complete(20); assert.equal(await done, true);
  assert.deepEqual(drops, []); assert.equal(credits.size, 0);
});

test('timeouts, abort and scope replacement explicitly discard every unfinished capture', async () => {
  for (const how of ['timeout', 'abort', 'replace']) {
    const s = {}, drops = [], messages = [], ctrl = new AbortController();
    const c = new Credits(2, (kind, batch) => messages.push([kind, batch]), f => drops.push(f.time));
    c.select(s); c.admit({ time: 1 }); c.admit({ time: 2 });
    const finished = c.drain(s, ctrl.signal, how === 'timeout' ? 8 : 1000, false);
    if (how === 'abort') ctrl.abort();
    if (how === 'replace') c.select({});
    assert.equal(await finished, false);
    assert.deepEqual(drops, [1, 2]); assert.equal(c.size, 0);
    assert.deepEqual(messages, [['flush', 1], ['cancel', 1]]);
    assert.equal(c.find(1), undefined); c.select({}); c.admit({ time: 3 });
    c.submitted(1); assert.equal(c.size, 1); c.cancel();
  }
});

test('page path never embeds during capture and wipes discarded or completed input', async () => {
  const seen = [], wiped = [];
  const queue = new Backlog(false, 2, assert.fail);
  const job = (batch, id) => ({ batch, async run() { seen.push(id); }, erase() { wiped.push(id); } });
  queue.offer(job(1, 1)); queue.offer(job(1, 2));
  assert.throws(() => queue.offer(job(1, 3)), /credit/);
  await pause(); assert.deepEqual(seen, []);
  queue.cancel(1); queue.offer(job(1, 4)); queue.offer(job(2, 5));
  queue.flush(1); await pause(); assert.deepEqual(seen, []);
  queue.flush(2); await pause(); assert.deepEqual(seen, [5]);
  queue.offer(job(3, 6)); queue.dispose();
  assert.deepEqual(wiped, [3, 1, 2, 4, 5, 6]);
});

test('background predictions are serialized, old results cannot enter a new batch and failures clear the queue', async () => {
  const gate = Promise.withResolvers(), seen = [], wiped = [], errors = [];
  const queue = new Backlog(true, 3, e => errors.push(e.message));
  queue.offer({ batch: 1, async run(current) { await gate.promise; if (current()) seen.push(1); }, erase: () => wiped.push(1) });
  queue.cancel(1);
  queue.offer({ batch: 2, async run() { seen.push(2); throw Error('inference failed'); }, erase: () => wiped.push(2) });
  queue.offer({ batch: 2, async run() { seen.push(3); }, erase: () => wiped.push(3) });
  assert.deepEqual(seen, []); gate.resolve(); await pause();
  assert.deepEqual(seen, [2]); assert.deepEqual(wiped, [1, 2, 3]); assert.deepEqual(errors, ['inference failed']);
});

test('trial retains capture order across late results and early missing signals without lengthening the stimulus', async t => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const barrier = Promise.withResolvers();
  const trial = bufferedTrial('test', {}, { signal: new AbortController().signal, end() {}, cancel() {}, drain: () => barrier.promise });
  const frame = (frameId, at, dt) => ({ frameId, capturedAtMs: at, availableAtMs: at + dt, clock: 'capture', state: 'measured', x: -20, y: 42 });
  trial.receive({ ...frame(4, 150, 1), state: 'missing', reason: 'blink' });
  now = 200;
  const done = trial.recording.finish();
  assert.equal(trial.recording.finish(), done);
  trial.receive(frame(2, 105, 950)); trial.receive(frame(5, 190, 1200)); trial.receive(frame(6, 200, 1300));
  now = 1400; barrier.resolve(true);
  const result = await done;
  assert.equal(result.processing, 'deferred'); assert.equal(result.status, 'complete');
  assert.equal(result.catchUpMs, 1200); assert.equal(result.durationMs, 100);
  assert.deepEqual(result.delaysMs, [950, 1200]); assert.equal(result.samples[0].x, -20);
  assert.deepEqual(result.samples.map(s => s.t), [5, 90]); assert.equal(result.skipped, 1);
  assert.deepEqual(result.lost, [{ t: 50, reason: 'blink' }]);
});

test('polling never manufactures readings from a paused or unchanged video, and cleans up', t => {
  let now = 200, raf;
  t.mock.method(performance, 'now', () => now);
  globalThis.requestAnimationFrame = cb => { raf = cb; return 42; };
  globalThis.cancelAnimationFrame = id => { assert.equal(id, 42); raf = null; };
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
  let counter = 5;
  const video = { currentTime: .5, readyState: 4, videoWidth: 640, videoHeight: 400,
    getVideoPlaybackQuality() { return { totalVideoFrames: counter }; } };
  const frames = [];
  const stop = watchVideo(video, f => frames.push(f), assert.fail);
  raf(); now += 100; video.currentTime = .6; raf();
  counter = 8; now += 100; raf();
  counter = 9; video.paused = true; now += 100; raf(); stop();
  assert.equal(raf, null); assert.deepEqual(frames.map(f => f.time), [200, 400]);
  assert.equal(frames[1].gaps, 2); assert.equal(frames[1].timing, 'callback');
});
