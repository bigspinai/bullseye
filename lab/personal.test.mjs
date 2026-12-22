import assert from 'node:assert/strict';
import test from 'node:test';
import { targetSequence } from '@bigspinai/bullseye';
import { validateObservation, selectGroups, enoughCoverage, targetMm, PersonalModel } from '../dist/calibration/fitting.js';
import { compareExam, centerError, independentProtocol } from '../dist/validation/exam.js';
import { toViewport } from '../dist/geometry/viewport.js';

const view = { geometryId: 'screen', widthCssPx: 1000, heightCssPx: 600,
  screenWidth: 1600, screenHeight: 900, display: { widthMm: 322, heightMm: 188 }, displayOffsetCssPx: { x: 132, y: 74 } };
const points = targetSequence('thorough');
const groups = points.map((point, i) => ({ id: String(i), point, times: [i * 2, i * 2 + 1], elapsedMs: (i + 1) * 1000 }));
const event = { purpose: 'calibration', targetId: 'p', target: { kind: 'stationary', point: points[0] },
  geometryId: 'screen', fromMs: 10, untilMs: 30, evidence: { kind: 'click', responseAtMs: 30 } };

test('presets are nested, well spread, disjoint from all check targets and use actual viewport scale', () => {
  for (const [name, count] of [['quick', 5], ['standard', 9], ['thorough', 15]]) {
    assert.deepEqual(targetSequence(name), points.slice(0, count));
    assert.equal(enoughCoverage(groups.slice(0, count)), true);
  }
  for (const point of points) {
    const back = toViewport(targetMm(point, view), view);
    assert.ok(Math.abs(back.x - point.xNorm * 1000) < 1e-9 && Math.abs(back.y - point.yNorm * 600) < 1e-9);
  }
  const check = independentProtocol(points);
  assert.equal(check.targets.length, 6);
  assert.throws(() => independentProtocol([check.targets[0].point]), /overlaps/);
  assert.equal(enoughCoverage(groups.slice(0, 4)), false);
  assert.equal(enoughCoverage(groups.map(g => ({ point: { xNorm: g.point.xNorm, yNorm: g.point.xNorm } }))), false);
});

test('training labels must be ordered stationary observations, never an exam or a future or wrong-view event', () => {
  validateObservation(event, 'screen', 10, 30);
  for (const patch of [{ purpose: 'validation' }, { geometryId: 'other' }, { untilMs: 31 }, { fromMs: 9 },
    { targetId: '' }, { fromMs: 30 }, { untilMs: NaN }, { evidence: { kind: 'click', responseAtMs: 40 } },
    { target: { kind: 'moving', path: [] } }, { target: { kind: 'stationary', point: { xNorm: 2, yNorm: .5 } } }]) {
    assert.throws(() => validateObservation({ ...event, ...patch }, 'screen', 10, 30));
  }
});

test('capture windows are half-open; count waiting for a late prediction and exclude missing or rejected observations', () => {
  const frames = [9, 10, 15, 29, 30].map(t => ({ capturedAtMs: t, availableAtMs: t + 90, usable: t !== 15 }));
  const [accepted] = selectGroups([event], frames, 1);
  assert.deepEqual(accepted.times, [10, 29]);
  assert.equal(accepted.elapsedMs, 118);
  assert.deepEqual(selectGroups([event], frames.slice(0, 3), 1), []);
  assert.deepEqual(selectGroups([{ ...event, evidence: { kind: 'rejected', reason: 'skipped' } }], frames, 1), []);
});

test('worker fit uses only the exact prefix and distinct, one-use captures, then seals the training bank', () => {
  const calls = [];
  const runtime = { features: {
    fitHierBayesCubic13Browser(screen, angles, rotations, centers, targets, ids) {
      const nTargets = new Set(ids).size;
      assert.equal(targets.length, nTargets * 2);
      assert.equal(angles.at(-1)[0], targets.length - 1);
      calls.push(nTargets);
      return { nTargets, params13: new Float64Array(13).fill(nTargets), covPost: new Float64Array(169), sigmaObsMm: 1, zCalMm: 500 };
    },
    predictWithCov13Browser(fit) { return { predMmArr: [[fit.params13[0], 0]] }; },
  } };
  const load = () => {
    const model = new PersonalModel(runtime, view);
    for (let i = 0; i < 30; i++) model.capture(i, { py: [i, 0], rotation: [], center: [] });
    return model;
  };
  const model = load();
  const checkpoints = model.finish(groups);
  assert.deepEqual(calls, [1, 3, 5, 9, 15]);
  assert.deepEqual(checkpoints.map(c => c.frames), [2, 6, 10, 18, 30]);
  assert.throws(() => model.finish(groups), /sealed/);
  const paired = model.project({}, true);
  assert.equal(paired.length, 5);
  assert.deepEqual(model.project({}, false), [paired.at(-1)]);
  const reused = structuredClone(groups); reused[1].times = [0, 3];
  assert.deepEqual(load().finish(reused), []);
});

const protocol = independentProtocol(points);
const windows = protocol.targets.map((_, i) => ({ geometryId: 'screen', fromMs: i * 500, untilMs: (i + 1) * 500 }));
const positions = protocol.targets.map(({ point }, i) => ({ capturedAtMs: i * 500,
  positions: [{ x: point.xNorm * 1000 + 1000, y: point.yNorm * 600 }, { x: point.xNorm * 1000, y: point.yNorm * 600 }] }));

test('the paired check keeps off-screen errors, excludes unpaired frames and preserves interrupted targets', () => {
  const samples = structuredClone(positions);
  samples[1].positions[1].x = NaN;
  const rows = compareExam(protocol, view, windows.slice(0, 4), samples, [{ targets: 5 }], 3000, windows[4]);
  assert.equal(rows[0].exam.accuracy.cssPx.median, 1000);
  assert.equal(rows[1].exam.accuracy.cssPx.median, 0);
  assert.equal(rows[1].movement.pairs, 1); // do not join across missing targets
  assert.equal(rows[1].movement.estimateCssPx, rows[1].movement.targetCssPx);
  for (const { exam } of rows) {
    assert.deepEqual(exam.outcomes.map(o => o.status), ['measured', 'missing', 'measured', 'measured', 'missing', 'not-presented']);
    assert.ok(centerError(exam, view) > 0);
  }
  const empty = compareExam(protocol, view, windows, [], [], 5000)[0].exam;
  assert.equal(empty.accuracy.status, 'no-measurements');
  assert.equal(centerError(empty, view), null);
});

test('apparently improved but stationary gaze ties the always-center control', () => {
  const constant = positions.map(sample => ({ ...sample, positions: [sample.positions[0], { x: 500, y: 300 }] }));
  const [before, after] = compareExam(protocol, view, windows, constant, [{ targets: 5 }], 8000);
  assert.ok(after.exam.accuracy.cssPx.median < before.exam.accuracy.cssPx.median);
  assert.equal(after.movement.estimateCssPx, 0);
  assert.ok(after.movement.targetCssPx > 0);
  assert.ok(Math.abs(after.exam.accuracy.cssPx.median - centerError(after.exam, view)) < 1e-9);
});
