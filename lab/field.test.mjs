import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calibrationBudgets, summarizeSignal, targetSequence } from '@bigspinai/bullseye';
import { byDeadline, constantOffset } from '../dist/validation/budgets.js';
import { enoughCoverage, PersonalModel, selectGroups } from '../dist/calibration/fitting.js';
import { independentProtocol } from '../dist/validation/exam.js';
import { compareTime, fieldProtocol, fieldResults } from '../dist/validation/field.js';
import { blockQuality, exposure } from '../dist/validation/quality.js';
import { pilot } from '../tools/pilot.mjs';

const view = { widthCssPx: 1000, heightCssPx: 600, screenWidth: 1000, screenHeight: 600,
  geometryId: 'fixture', displayOffsetCssPx: { x: 0, y: 0 }, display: { widthMm: 300, heightMm: 180 } };
const training = targetSequence('quick');
const base = independentProtocol(training);
const protocol = fieldProtocol(base);
const windows = protocol.targets.map((_, i) => ({ fromMs: i * 1500, untilMs: i * 1500 + 850, geometryId: 'fixture' }));
const frame = (t, point, reason = null) => ({ capturedAtMs: t, availableAtMs: t + 100, point, reason,
  timing: 'capture', positions: point ? [point] : [], timed: [] });

test('eye light summary sees clipped pixels, not equalized pixels; absent exposure stays unknown', () => {
  const pixels = new Uint8ClampedArray(32);
  pixels.fill(255, 0, 4);
  assert.deepEqual(exposure(pixels), { bright: .5, dark: .5 });
  const none = summarizeSignal([]);
  assert.equal(none.lossFraction, null);
  assert.equal(none.latencyMs, null);
  assert.equal(none.exposure, null);
  const rows = [frame(1, null, 'blink'), frame(4, null, 'no-face'), frame(500, null, 'no-face')];
  const missed = summarizeSignal(rows);
  assert.equal(missed.lossFraction, 1);
  assert.deepEqual(missed.missing, { blink: 1, 'no-face': 2 });
  assert.equal(missed.exposure, null);
});

test('jitter pairs never bridge missing samples, a gap over 500ms, target changes or a window boundary', () => {
  const p = { x: 0, y: 0 }, q = { x: 3, y: 4 };
  const frames = [frame(0, p), frame(100, q), frame(190, null, 'blink'), frame(220, p), frame(800, q),
    frame(850, p), frame(1500, p), frame(1700, { x: -3, y: -4 })];
  const data = blockQuality(windows.slice(0, 2), frames);
  assert.equal(data.jitterPairs, 2);
  assert.equal(data.jitterRmsCssPx, 5);
  assert.equal(data.intervalMs, 150);
  assert.equal(data.processed, 7);
  assert.equal(data.lossFraction, 1 / 7);
  assert.deepEqual(data.latencyMs, { median: 100, p90: 100 });
  assert.equal(blockQuality([windows[0]], [frames[0]]).jitterRmsCssPx, null);
});

test('a deadline requires the actual submission as well as each frame delivery, not just target display time', () => {
  const event = { purpose: 'calibration', targetId: 'a', target: { kind: 'stationary', point: training[0] },
    fromMs: 1100, untilMs: 1500, evidence: { kind: 'scheduled' }, submittedAtMs: 2200 };
  const frames = [1100, 1200, 1400].map((t, i) => ({ capturedAtMs: t, availableAtMs: i < 2 ? t + 400 : 2401, usable: true }));
  const groups = selectGroups([event], frames, 1000);
  assert.equal(groups[0].elapsedMs, 1401);
  assert.equal(byDeadline(groups, 1199).length, 0);
  assert.deepEqual(byDeadline(groups, 1200)[0].times, [1100, 1200]);
  assert.deepEqual(byDeadline(groups, 1401)[0].times, [1100, 1200, 1400]);
  assert.deepEqual(groups[0].times, [1100, 1200, 1400]);
  assert.throws(() => byDeadline(groups, NaN));
  assert.deepEqual(calibrationBudgets, [0, 3000, 5000, 10000, 15000, 30000, 60000, 120000]);
});

test('offset competitor gives every target one vote, even for a much longer dwell', () => {
  const common = { point: { xNorm: .5, yNorm: .5 } };
  const groups = [1, 2, 100].map((k, i) => ({ ...common, times: new Array(i === 2 ? 100 : 2).fill(k) }));
  assert.deepEqual(constantOffset(groups, t => ({ x: 500 - t, y: 300 + t }), 1000, 600), { x: 2, y: -2 });
});

test('timed fits cannot see a later point and cannot become the live projection', () => {
  const build = last => {
    const runtime = { features: {
      fitHierBayesCubic13Browser(_, angles, rotations, centers, targets, ids) {
        const value = angles.reduce((sum, a) => sum + a[0], 0);
        return { nTargets: new Set(ids).size, params13: new Float64Array(13).fill(value), covPost: new Float64Array(169), sigmaObsMm: 2, zCalMm: 500 };
      },
      predictWithCov13Browser(fit) { return { predMmArr: [[fit.params13[0], 0]] }; },
    } };
    const model = new PersonalModel(runtime, view);
    const groups = training.map((point, i) => {
      const times = [2 * i, 2 * i + 1];
      for (const t of times) model.capture(t, { py: [i === 4 ? last : i], center: [], rotation: [] });
      const ms = (i + 1) * 900;
      return { id: String(i), point, times, labelMs: ms, readyMs: [ms, ms], elapsedMs: ms };
    });
    assert.ok(enoughCoverage(groups));
    model.finish(groups, 4600);
    return model;
  };
  const a = build(1), b = build(1000);
  assert.equal(a.budgets[0].targets, 3);
  assert.equal(a.budgets[1].status, 'not-reached');
  assert.equal(a.budgets.at(-1).targets, 5);
  const raw = { x: 500, y: 300 };
  const A = a.projectTimed({}, raw), B = b.projectTimed({}, raw);
  assert.deepEqual(A.slice(0, 2), B.slice(0, 2));
  assert.notEqual(A[2].x, B[2].x);
  assert.deepEqual(a.project({}, false), [A[2]]);
});

test('time comparison excludes incomplete frames from both methods and the population denominator', () => {
  const rows = base.targets.map(({ point }, i) => {
    const p = { x: point.xNorm * 1000, y: point.yNorm * 600 };
    return { ...frame(windows[i].fromMs, p), timed: [p, { x: p.x + (i === 0 ? NaN : 10), y: p.y }] };
  });
  const data = compareTime(base, view, windows.slice(0, 6), rows, [{ cutoffMs: 3000, status: 'fitted' }, { cutoffMs: 5000, status: 'not-reached' }], 8000);
  assert.equal(data.pairedTargets, 5);
  assert.equal(data.rows[0].geometry.cssPx.median, 0);
  assert.equal(data.rows[0].offset.cssPx.median, 10);
  assert.equal(data.rows[1].geometry, null);
});

test('all postures cover the same six held-out sites; recheck pairs missing data by site, not array compression', () => {
  const sites = list => list.map(t => `${t.point.xNorm}/${t.point.yNorm}`).sort();
  assert.equal(new Set(protocol.targets.map(t => t.targetId)).size, 24);
  for (let i = 0; i < 24; i += 6) assert.deepEqual(sites(protocol.targets.slice(i, i + 6)), sites(base.targets));
  const frames = protocol.targets.map(({ point }, i) => frame(windows[i].fromMs, {
    x: point.xNorm * 1000 + (i >= 18 ? 3 : 0), y: point.yNorm * 600 + (i >= 18 ? 4 : 0),
  })).filter((_, i) => ![0, 20].includes(i));
  const result = fieldResults(protocol, view, windows, frames, [], 50000);
  assert.deepEqual(result.recheck, { pairs: 4, medianDisplacementCssPx: 5, medianErrorChangeCssPx: 5 });
  const partial = fieldResults(protocol, view, windows.slice(0, 9), frames, [], 15000, windows[9]);
  assert.equal(partial.recheck, null);
  assert.equal(partial.blocks[1].exam.outcomes[3].status, 'missing');
  assert.ok(partial.blocks.slice(2).flatMap(b => b.exam.outcomes).every(o => o.status === 'not-presented'));
  assert.equal(partial.blocks[3].quality.lossFraction, null);
});

test('interrupted blocks count wall time through the last partial dot, even inside its initial settle', () => {
  const first = fieldResults(protocol, view, [], [], [], 280,
    { geometryId: 'fixture', fromMs: 100, untilMs: 380 });
  assert.equal(first.blocks[0].exam.elapsedMs, 280);
  assert.equal(first.blocks[0].exam.outcomes[0].status, 'missing');
  const one = [{ geometryId: 'fixture', fromMs: 550, untilMs: 1400 }];
  const second = fieldResults(protocol, view, one, [], [], 1590,
    { geometryId: 'fixture', fromMs: 1400, untilMs: 1690 });
  assert.equal(second.blocks[0].exam.elapsedMs, 1590);
  assert.equal(second.blocks[1].exam.elapsedMs, 0);
  const tilted = fieldResults(protocol, view, windows.slice(0, 6), [], [], 14000,
    { geometryId: 'fixture', fromMs: 13200, untilMs: 13900 });
  assert.equal(tilted.blocks[1].exam.elapsedMs, 700);
  assert.equal(tilted.blocks[2].exam.elapsedMs, 0);
});

function receipt(error, readyMs = 10000) {
  return { format: 'bullseye-lab/2', status: 'complete', interrupted: false, scheduled: 6, readyMs, handheld: false,
    game: { id: 'dots', version: '1' }, preset: 'quick', protocol: base, pipeline: { accelerator: 'wasm' },
    backend: { version: 'field.1' }, model: { manifestSha256: 'a'.repeat(64) }, geometry: { width: 1400, height: 1000 },
    centerErrorCssPx: 300, checkpoints: [{ targetsChecked: base.targets.map(t => ({ id: t.targetId, status: 'measured', errorCssPx: error })) }] };
}

test('pilot denominator includes interruptions, missing files and failures; a complete result can still miss the task', () => {
  const failed = { ...receipt(5), status: 'incomplete', interrupted: true, protocol: 'quick', accelerator: 'wasm' };
  const interrupted = { ...receipt(5), status: 'interrupted', interrupted: true };
  const reports = [failed, interrupted, receipt(25), receipt(125), receipt(260), receipt(15, 18000)];
  assert.deepEqual(pilot(8, 15000, reports), { started: 8, budgetMs: 15000, noExport: 2, incomplete: 1,
    interrupted: 1, completed: 4, measuredAllSix: 4, withinBudget: 3, wide: 2, fine: 1 });
  assert.throws(() => pilot(5, 15000, reports));
  assert.throws(() => pilot(2, 15000, [receipt(25), receipt(25)]), /Duplicate/);
  assert.throws(() => pilot(2, 15000, [receipt(25), { ...receipt(30), preset: 'standard' }]), /one model/);
  assert.throws(() => pilot(2, 15000, [receipt(25), { ...receipt(20), handheld: true }]), /device mode/);
  assert.throws(() => pilot(2, 15000, [receipt(25), { ...failed, handheld: true }]), /device mode/);
  assert.throws(() => pilot(2, 15000, [receipt(25), { ...failed, protocol: 'field' }]), /one model/);
  assert.throws(() => pilot(2, 15000, [receipt(25), { ...interrupted, preset: 'standard' }]), /one model/);
  assert.equal(pilot(5, 15000, [receipt(260), failed]).wide, 0);
  const parallel = { ...receipt(25), backend: { version: 'field.2' }, session: { cpuThreads: 4 },
    pipeline: { accelerator: 'wasm', cpuThreads: 4 } };
  assert.equal(pilot(1, 15000, [parallel]).completed, 1);
  assert.throws(() => pilot(2, 15000, [parallel, { ...failed, session: { cpuThreads: 1 } }]), /CPU thread count/);
  assert.throws(() => pilot(1, 15000, [{ ...parallel, session: { cpuThreads: 2 } }]), /inconsistent/);
});
