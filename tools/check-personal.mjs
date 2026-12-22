// Numeric regression against the direct projection path, not webcam accuracy.
import assert from 'node:assert/strict';
import { features } from '../dist/geometry/index.js';
import { geoPredict13One } from '../dist/geometry/projection.js';
import { PersonalModel, targetMm } from '../dist/calibration/fitting.js';
import { targetSequence } from '../dist/calibration/activities.js';
import { independentProtocol, compareExam } from '../dist/validation/exam.js';
import { compareTime } from '../dist/validation/field.js';

export function checkPersonal(priorBytes) {
  const prior = JSON.parse(new TextDecoder().decode(priorBytes));
  const screen = { width_mm: 300, height_mm: 187.5, radius_mm: 0 };
  const view = { geometryId: 'synthetic', widthCssPx: 1120, heightCssPx: 660, screenWidth: 1280, screenHeight: 800,
    display: { widthMm: 300, heightMm: 187.5 }, displayOffsetCssPx: { x: 35, y: 90 } };
  const model = new PersonalModel({ features, prior }, view);
  const ray = p => {
    // Independent pinhole geometry with fixed angular bias, including the
    // physical top bezel and a nonzero viewport origin.
    const x = (p.xNorm * 1120 + 35 - 640) * 300 / 1280;
    const y = (p.yNorm * 660 + 90 - 400) * 187.5 / 800;
    const target = targetMm(p, view);
    assert.ok(Math.abs(target[0] - x) < 1e-8 && Math.abs(target[1] - y) < 1e-8);
    return { py: Float32Array.of(-Math.atan2(y + 187.5 / 2 + 10, Math.hypot(x, 550)) + .04, Math.atan2(x, 550) - .08),
      rotation: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1), center: Float32Array.of(0, 0, 550) };
  };
  const training = targetSequence('thorough');
  const groups = training.map((point, index) => {
    const labelMs = [1200, 2650, 4350, 6950, 9800, 11700, 13500, 17000, 21000, 25000, 29900, 41000, 60000, 90000, 120000][index];
    const times = [labelMs - 300, labelMs - 100];
    times.forEach(t => model.capture(t, ray(point)));
    const readyMs = [labelMs - 200, labelMs + (index === 14 ? 1 : 0)];
    return { id: `dot${index}`, point, times, labelMs, readyMs, elapsedMs: readyMs[1] };
  });
  const checkpoints = model.finish(groups, 120000);
  // A late final delivery belongs to the drained fit but not the 120s cutoff.
  assert.deepEqual(model.budgets.map(b => b.targets), [2, 3, 5, 7, 11, 13, 14, 15]);
  assert.deepEqual(checkpoints.map(c => c.targets), [1, 3, 5, 9, 15]);
  // Independently assemble each prefix for the direct kernel call. The
  // prior regularizes the result, so even synthetic data need not fit exactly.
  const direct = n => {
    const points = training.slice(0, n).flatMap(p => [p, p]);
    const rays = points.map(ray);
    const targets = points.map(p => [(p.xNorm * 1120 - 605) * 300 / 1280, (p.yNorm * 660 - 310) * 187.5 / 800]);
    return features.fitHierBayesCubic13Browser(screen, rays.map(r => r.py), rays.map(r => r.rotation),
      rays.map(r => r.center), targets, points.map((_, i) => String(i >> 1)), null, 'top_center', prior);
  };
  const expected = [1, 3, 5, 9, 15].map(direct);
  const referenceTimed = [2, 3, 5, 7, 11, 13, 14, 15].map(direct);
  const protocol = independentProtocol(training);
  const cold = features.fitHierBayesCubic13Browser(screen, [], [], [], [], null, null, 'top_center', prior);
  const windows = protocol.targets.map((_, i) => ({ fromMs: 100 * i, untilMs: 100 * (i + 1), geometryId: view.geometryId }));
  const frames = protocol.targets.map(({ point }, i) => {
    const sample = ray(point);
    const [x, y] = features.predictWithCov13Browser(cold, screen, [sample.py], [sample.rotation], [sample.center]).predMmArr[0];
    const predicted = model.project(sample, true);
    assert.deepEqual(model.project(sample, false), [predicted.at(-1)]);
    for (const [j, fit] of expected.entries()) {
      const [mx, my] = geoPredict13One(fit.params13, screen, sample.py, sample.rotation, sample.center);
      assert.ok(Math.abs(mx * 1280 / 300 + 605 - predicted[j].x) < 1e-5);
      assert.ok(Math.abs(my * 800 / 187.5 + 310 - predicted[j].y) < 1e-5);
    }
    const raw = { x: x * 1280 / 300 + 605, y: y * 800 / 187.5 + 310 };
    const timed = model.projectTimed(sample, raw);
    for (const [j, fit] of referenceTimed.entries()) {
      const [mx, my] = geoPredict13One(fit.params13, screen, sample.py, sample.rotation, sample.center);
      assert.ok(Math.abs(mx * 1280 / 300 + 605 - timed[j * 2].x) < 1e-5);
      assert.ok(Math.abs(my * 800 / 187.5 + 310 - timed[j * 2].y) < 1e-5);
    }
    return { capturedAtMs: windows[i].fromMs, positions: [raw, ...predicted], timed };
  });
  const comparison = compareTime(protocol, view, windows, frames, model.budgets, 600);
  assert.equal(comparison.pairedTargets, 6);
  assert.ok(comparison.rows.every(r => r.offset.status === 'measured' && r.geometry.status === 'measured'));
  console.log('Time budgets including a delivery 1 ms after the last cutoff matched the direct reference.');
  const rows = compareExam(protocol, view, windows, frames, checkpoints, 600);
  const errors = rows.map(row => Number(row.exam.accuracy.cssPx.median.toFixed(2)));
  assert.deepEqual(errors, [234.38, 27.91, 12.9, 10.35, 8.41, 7.76], 'Changed from the pre-consolidation synthetic fixture');
  console.log('Synthetic pinhole only · median error (CSS px) at 0/1/3/5/9/15 targets:', errors);
}
