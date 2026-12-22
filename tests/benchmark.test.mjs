import assert from 'node:assert/strict';
import test from 'node:test';
import { openBenchmark } from '@bigspinai/bullseye/benchmark';
import { targetSequence } from '@bigspinai/bullseye';

// Exercise the actual bank and calibration orchestration. The controlled Chromium
// check replaces the synthetic detector and numerical stand-ins with both SDKs.
const { BenchmarkBank } = await import(new URL('./bank.js', import.meta.resolve('@bigspinai/bullseye/benchmark')));
const { buildMapperFeature, fitResidualRidge } = await import(new URL('./calibrators.js', import.meta.resolve('@bigspinai/bullseye/benchmark')));
const { features: realFeatures } = await import(new URL('../geometry/index.js', import.meta.resolve('@bigspinai/bullseye/benchmark')));
const options = { source: 'simulator', replay: 'session-memory' };
function browser(t) {
  const replace = (name, value) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (old) Object.defineProperty(globalThis, name, old); else delete globalThis[name]; });
  };
  const state = { jobs: [], closed: 0, paused: false, fits: [], cameras: 0 };
  replace('window', Object.assign(new EventTarget(), { isSecureContext: true, setTimeout, innerWidth: 800, innerHeight: 600,
    outerWidth: 800, outerHeight: 600, screenX: 0, screenY: 0, scrollX: 0, scrollY: 0, devicePixelRatio: 1 }));
  replace('document', Object.assign(new EventTarget(), { hidden: false }));
  replace('screen', { width: 800, height: 600 });
  replace('navigator', { mediaDevices: { getUserMedia() { state.cameras++; throw new Error('No camera'); } } });
  replace('location', { href: 'https://example.org/bench/' });
  replace('ImageBitmap', class { width = 640; height = 480; });
  const vision = { prior: {}, features: {
    fitHierBayesCubic13Browser(_screen, angles, _rot, _center, labels, ids, _weights, _camera, prior) {
      assert.equal(prior, vision.prior);
      state.fits.push({ times: angles.map(a => a[0]), labels, ids });
      const params13 = new Float64Array(13); params13[0] = state.failFit ? NaN : angles.length ? Math.max(...angles.map(a => a[0])) : 0;
      return { params13, nTargets: new Set(ids ?? []).size, covPost: new Float64Array(169), sigmaObsMm: 1, zCalMm: 500 };
    },
    predictWithCov13Browser(fit, _screen, angles) {
      return {
        predMmArr: [[angles[0][0] + fit.params13[0], state.badPrediction ? NaN : -300]],
        ...(state.r90Cm !== undefined && { r90CmArr: Float64Array.of(state.r90Cm) }),
      };
    },
  } };
  replace('Worker', class {
    postMessage(job, transfers) {
      state.jobs.push(job);
      assert.equal(transfers?.length || 0, 0);
      const send = message => this.onmessage({ data: message });
      if (state.paused) return;
      queueMicrotask(() => {
        if (job.kind === 'load') { send({ kind: 'ready', model: { id: 'test' } }); return; }
        if (job.kind === 'frame') {
          const { scope, time, view } = job;
          if (state.missing) {
            send({ kind: 'estimate', time, estimate: { state: 'missing', reason: 'blink', pose: null } }); return;
          }
          this.bank ??= new BenchmarkBank(vision, view);
          this.bank.capture(scope, time, view, { py: Float32Array.of(time), rotation: new Float32Array(), center: new Float32Array() });
          send({ kind: 'prepared', time: state.wrongTime ? 0 : time, pose: { rollDeg: 15 }, reason: null });
        } else send(this.bank.run(job));
      });
    }
    terminate() { state.closed++; }
  });
  return state;
}
function snapshot(id, purpose = 'calibration') { return { frameId: id, capturedAtMs: id * 10, image: new ImageBitmap(), purpose }; }
async function pair(session, i, point = { xNorm: .5, yNorm: .5 }) {
  const a = await session.observe(snapshot(2 * i));
  const b = await session.observe(snapshot(2 * i + 1));
  return session.target({ id: `t${i}`, point, frames: [a, b] });
}

test('one capture pass, independent subsets, raw off-screen output and explicit missing rows', async t => {
  const sim = browser(t);
  const session = await openBenchmark(options);
  t.after(() => session.dispose());
  const points = targetSequence('quick');
  const targets = [];
  for (let i = 0; i < 6; i++) targets.push(await pair(session, i, points[i % 5]));
  const small = await session.fit([targets[0]]);
  const wide = await session.fit(targets);
  const probe = await session.observe(snapshot(12, 'held-out'));
  sim.missing = true;
  const lost = await session.observe(snapshot(13, 'held-out'));
  assert.equal(lost.reason, 'blink');
  assert.equal('x' in probe || 'image' in probe || 'py' in probe, false);
  const mixed = await session.fit([targets[0], targets[5]]);
  assert.deepEqual(mixed.frameIds, [0, 1, 10, 11]);
  assert.deepEqual(sim.fits[2].times, [0, 10, 100, 110]);
  assert.deepEqual(sim.fits[2].ids, ['t0', 't0', 't5', 't5']);
  assert.deepEqual(sim.fits[2].labels[0], [0, 0]);
  assert.equal(mixed.distinctLocations, 1); assert.equal(wide.distinctLocations, 5);
  assert.equal(wide.coversScreen, true); assert.equal(small.coversScreen, false);
  assert.ok(Object.isFrozen(wide.frameIds) && Object.isFrozen(probe.pose));
  assert.equal(sim.cameras, 0);
  const [miss, hit] = await session.predict([lost, probe], small);
  assert.equal(miss.reason, 'blink'); assert.equal('x' in miss, false);
  assert.equal(hit.state, 'measured'); assert.ok(hit.y < 0); assert.equal(hit.filter, 'raw');
  assert.equal(hit.capturedAtMs, 120); assert.equal(hit.frameId, 12); assert.equal(hit.source, 'simulator');
  assert.deepEqual(await session.predict([lost], wide), [{ ...miss, fitId: wide.fitId }]);
  assert.notEqual((await session.predict([probe], mixed))[0].x, hit.x);
  assert.deepEqual(await session.predict([probe], small), [hit]);
  sim.badPrediction = true;
  assert.equal((await session.predict([probe], wide))[0].reason, 'low-quality');
  assert.equal(sim.jobs.filter(j => j.kind === 'frame').length, 14);
  await assert.rejects(session.fit(targets), /after prediction/);
  await assert.rejects(session.observe(snapshot(14, 'held-out')), /then predict/);
  assert.throws(() => session.target({ ...targets[1], id: 'late' }), /before prediction/);
});

test('no relabeling, replayed handles, duplicate input, test leakage or implicit retry', async t => {
  const sim = browser(t);
  const a = await openBenchmark(options), b = await openBenchmark(options);
  t.after(() => Promise.all([a.dispose(), b.dispose()]));
  const group = await pair(a, 0), other = await pair(b, 0);
  const { point, frames } = group;
  assert.throws(() => a.target({ id: 'dup', frames, point }), /overlap/);
  assert.throws(() => a.target(group), /new calibration target/);
  assert.throws(() => a.target({ id: 'old', frames: other.frames, point }), /ordered usable/);
  assert.throws(() => a.target({ id: 'extra', frames, point: { xNorm: 1.1, yNorm: 0 } }), /outside/);
  assert.throws(() => a.target({ id: 'one', frames: frames.slice(0, 1), point }), /ordered usable/);
  await assert.rejects(a.fit([]), /distinct target/);
  await assert.rejects(a.fit([other]), /distinct target/);
  await assert.rejects(a.fit([{ ...group }]), /distinct target/);
  await assert.rejects(a.fit([group, group]), /distinct target/);
  sim.failFit = true;
  await assert.rejects(a.fit([group]), /calibration failed/);
  sim.failFit = false;
  const fit = await a.fit([group]), foreign = await b.fit([other]);
  sim.missing = true;
  const missing = await a.observe(snapshot(2));
  assert.throws(() => a.target({ id: 'lost', frames: [frames[1], missing], point }), /ordered usable/);
  sim.missing = false;
  const first = await a.observe(snapshot(3, 'held-out')), second = await b.observe(snapshot(3, 'held-out'));
  assert.throws(() => a.target({ id: 'test', frames: [frames[1], first], point }), /ordered usable/);
  await assert.rejects(a.observe(snapshot(4)), /calibration first/);
  await assert.rejects(a.predict([first], foreign), /fit from this benchmark/);
  await assert.rejects(a.predict([first], { ...fit }), /fit from this benchmark/);
  for (const rows of [[], frames, [second], [first, first], [{ ...first }]]) await assert.rejects(a.predict(rows, fit), /distinct held-out/);
  assert.equal((await a.predict([first], fit))[0].state, 'measured');
});

test('explicit opt-in, immutable capture identity, serialized operations and terminal display/camera changes', async t => {
  const sim = browser(t);
  await assert.rejects(openBenchmark({ source: 'camera' }), /opt in/);
  await assert.rejects(openBenchmark({ ...options, source: undefined }), /Declare source/);
  await assert.rejects(openBenchmark({ ...options, smoothing: true }), /Unexpected benchmark/);
  assert.equal(sim.jobs.length, 0);
  const session = await openBenchmark(options);
  const frame = snapshot(1);
  await assert.rejects(session.observe({ ...frame, point: { xNorm: 1, yNorm: 0 } }), /Unexpected benchmark/);
  await assert.rejects(session.observe({ ...frame, image: {} }), /snapshot/);
  const pending = session.observe(frame);
  await assert.rejects(session.observe(snapshot(2)), /Await the previous/);
  await pending;
  for (const input of [frame, { ...frame, capturedAtMs: 20 }, { ...snapshot(2), capturedAtMs: 10 }, snapshot(Infinity)]) {
    await assert.rejects(session.observe(input), /increasing/);
  }
  const changed = snapshot(2); changed.image.height++;
  await assert.rejects(session.observe(changed), /dimensions changed/);
  await assert.rejects(session.observe(snapshot(2)), /dimensions changed/);
  assert.equal(sim.closed, 1);
  const next = await openBenchmark(options);
  window.screenX += 10;
  await assert.rejects(next.observe(frame), /display changed/);
  assert.equal(sim.closed, 2);
  const last = await openBenchmark(options);
  document.hidden = true; document.dispatchEvent(new Event('visibilitychange'));
  assert.ok(last.signal.aborted); assert.equal(sim.closed, 3);
});

test('mismatched replies, cancellation while loading and disposal in flight release the worker', async t => {
  const sim = browser(t);
  const a = await openBenchmark(options);
  sim.wrongTime = true;
  await assert.rejects(a.observe(snapshot(1)), /Mismatched/);
  const b = await openBenchmark(options);
  sim.paused = true;
  const pending = b.observe(snapshot(1));
  await Promise.all([b.dispose(), b.dispose(), assert.rejects(pending, { name: 'AbortError' })]);
  const controller = new AbortController();
  const opening = openBenchmark({ ...options, signal: controller.signal });
  controller.abort();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(sim.closed, 3);
});

test('zero-cal, r90CssPx, cubic13, and residual ridge (gated vs ungated) calibrators', async t => {
  const sim = browser(t);
  sim.r90Cm = 3.5;
  const session = await openBenchmark(options);
  t.after(() => session.dispose());
  const g = await pair(session, 0);
  const probe = await session.observe(snapshot(2, 'held-out'));
  await assert.rejects(session.fit([g], { calibrator: 'zero-cal' }), /empty target list/);
  await assert.rejects(session.fit([g], { calibrator: 'unknown' }), /Unknown benchmark calibrator/);
  await assert.rejects(session.fit([g], { extra: 1 }), /Unexpected benchmark field/);
  const z = await session.fit([], { calibrator: 'zero-cal' });
  assert.equal(z.calibrator, 'zero-cal');
  assert.deepEqual(z.targetIds, []);
  const hb = await session.fit([g]);
  assert.equal(hb.calibrator, 'hierbayes');
  const [pred] = await session.predict([probe], z);
  assert.equal(pred.state, 'measured');
  const mmToCssPx = Math.hypot(800, 600) / Math.hypot(session.viewport.display.widthMm, session.viewport.display.heightMm);
  assert.ok(Math.abs(pred.r90CssPx - 35 * mmToCssPx) < 1e-6);

  // buildMapperFeature matches 207-d layout with 4 trailing zeros.
  const eb = new Float32Array(128).fill(1);
  const hr = new Float32Array(64).fill(2);
  const feat = buildMapperFeature(eb, hr, Float32Array.of(0.1, -0.2), Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1), Float32Array.of(10, 20, 500), [0.01, 0.02, 0.03]);
  assert.equal(feat.length, 207);
  assert.ok(Math.abs(feat[197] - 0.1) < 1e-6 && Math.abs(feat[199] - 5.0) < 1e-6);
  assert.deepEqual(Array.from(feat.slice(203)), [0, 0, 0, 0]);

  // Real geometry Cubic13 + ridge gate firing on a strong linear residual across 35 targets.
  const view = session.viewport;
  const screen = { width_mm: view.display.widthMm, height_mm: view.display.heightMm, radius_mm: 0 };
  const trueP = realFeatures.defaultParams13(screen, 'top_center');
  const realVision = { prior: null, features: realFeatures };
  const bank = new BenchmarkBank(realVision, view);
  const groups = [];
  const rot = Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);
  const cen = Float32Array.of(0, 0, 550);
  for (let i = 0; i < 35; i++) {
    const xNorm = 0.1 + 0.8 * ((i * 7) % 11) / 10;
    const yNorm = 0.1 + 0.8 * Math.floor(i / 5) / 6;
    const signal = (xNorm - 0.5) * 20;
    const tMmX = (xNorm - 0.5) * screen.width_mm;
    const tMmY = (yNorm - 0.5) * screen.height_mm;
    const py = Float32Array.of(tMmY / 550, -tMmX / 550);
    const f = new Float32Array(207);
    f[0] = signal;
    const times = [i * 20, i * 20 + 10];
    for (const tm of times) bank.capture({ mode: 'benchmark', purpose: 'calibration' }, tm, view, { py, rotation: rot, center: cen, feat: f });
    groups.push({ id: `t${i}`, point: { xNorm, yNorm }, times });
  }
  const testF = new Float32Array(207);
  testF[0] = 8;
  bank.capture({ mode: 'benchmark', purpose: 'held-out' }, 9000, view, { py: Float32Array.of(0, 0), rotation: rot, center: cen, feat: testF });
  const c13 = bank.run({ kind: 'benchmark-fit', groups, calibrator: 'cubic13' });
  assert.ok(c13.fitId !== null && c13.ridge === undefined);
  const hbFit = bank.run({ kind: 'benchmark-fit', groups });
  const rGated = bank.run({ kind: 'benchmark-fit', groups, calibrator: 'hierbayes-ridge' });
  const rUngated = bank.run({ kind: 'benchmark-fit', groups, calibrator: 'hierbayes-ridge-ungated' });
  assert.ok(hbFit.fitId !== null && rGated.fitId !== null && rUngated.fitId !== null);
  assert.ok(rGated.ridge && typeof rGated.ridge.gateFired === 'boolean' && Number.isFinite(rGated.ridge.alpha));
  const c13Pred = bank.run({ kind: 'benchmark-predict', fitId: c13.fitId, times: [9000] });
  assert.ok(c13Pred.points[0] !== null);
  assert.equal(c13Pred.r90CssPx, undefined);

  // Direct fitResidualRidge: strong signal fires gate; pure noise fails gate but still returns ungated model.
  const feats = [];
  const resSig = [];
  const resNoise = [];
  const gIds = [];
  for (let i = 0; i < 32; i++) {
    const v = (i - 16) / 16;
    const f = new Float32Array(8);
    f[0] = v;
    for (let rep = 0; rep < 2; rep++) {
      feats.push(f);
      resSig.push([25 * v, -15 * v]);
      resNoise.push([((i * 17 + rep * 31) % 7) - 3, ((i * 13 + rep * 29) % 7) - 3]);
      gIds.push(`g${i}`);
    }
  }
  const strong = fitResidualRidge({ featCal: feats, residCal: resSig, groupCal: gIds });
  assert.ok(strong && strong.gateFired === true && strong.cvErrMm < strong.baseErrMm * 0.5);
  const weak = fitResidualRidge({ featCal: feats, residCal: resNoise, groupCal: gIds });
  assert.ok(weak && weak.gateFired === false && typeof weak.predict === 'function');
  assert.equal(trueP.length, 13);
});

test('allowBackground keeps offline replay open across hide and resize and accepts a frozen viewport', async t => {
  browser(t);
  await assert.rejects(() => openBenchmark({ ...options, viewport: { geometryId: 'x' } }), /allowBackground/);
  const session = await openBenchmark({ ...options, allowBackground: true });
  t.after(() => session.dispose());
  const saved = session.viewport;
  const f0 = await session.observe(snapshot(0));
  const f1 = await session.observe(snapshot(1));
  const t0 = session.target({ id: 't0', point: { xNorm: 0.5, yNorm: 0.5 }, frames: [f0, f1] });
  // Hide tab and resize window (as when exiting fullscreen); benchmark must remain open and keep frames.
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  window.innerWidth = 640;
  window.innerHeight = 400;
  window.dispatchEvent(new Event('resize'));
  assert.equal(session.signal.aborted, false);
  const fit = await session.fit([t0]);
  const probe = await session.observe(snapshot(2, 'held-out'));
  const [pred] = await session.predict([probe], fit);
  assert.equal(pred.state, 'measured');
  // Reopening while hidden/resized with the saved viewport preserves the original capture geometry.
  const reopened = await openBenchmark({ ...options, allowBackground: true, viewport: saved });
  t.after(() => reopened.dispose());
  assert.equal(reopened.viewport.geometryId, saved.geometryId);
  assert.equal(reopened.viewport.widthCssPx, saved.widthCssPx);
  assert.ok(Object.isFrozen(reopened.viewport.display));
  await assert.rejects(() => openBenchmark({ ...options, allowBackground: true, viewport: saved, display: saved.display }), /not both/);
});
