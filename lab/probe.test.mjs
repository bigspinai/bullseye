import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dwellMs, median, schedule, score, settleMs } from './probe.mjs';
import { region } from '../dist/inference/engine.js';
import { assetRoot, identity, recipe, sha256 } from '../dist/inference/assets.js';
import { checkDisplay, toViewport } from '../dist/geometry/viewport.js';

const steps = schedule();
const windows = steps.map((_, i) => ({ start: i * dwellMs, end: (i + 1) * dwellMs }));
const positions = steps.map((p, i) => ({
  capturedAtMs: windows[i].start + settleMs, availableAtMs: windows[i].end + 1,
  state: 'provisional', basis: 'population', x: p.x * 1000, y: p.y * 800,
}));

test('direction schedule is balanced across both axes, sizes and signs', () => {
  assert.equal(steps.length, 32);
  for (const axis of ['x', 'y']) for (const size of ['card', 'near']) for (const sign of [-1, 1]) {
    const firsts = steps.filter((t, i) => i % 2 === 0 && t.axis === axis && t.size === size && t.sign === sign);
    assert.equal(firsts.length, 2);
    for (const first of firsts) {
      const second = steps[steps.indexOf(first) + 1];
      const gap = size === 'card' ? axis === 'x' ? 0.34 : 0.47 : 0.08;
      assert.ok(Math.abs(second[axis] - first[axis] - sign * gap) < 1e-9);
    }
  }
});

test('capture time not delivery; constant offset preserves direction but not absolute accuracy', () => {
  const frames = positions.flatMap(p => [
    { ...p, capturedAtMs: p.capturedAtMs - 1, x: 0, y: 0 },
    { ...p, x: p.x + 300, y: p.y + 400 },
    { ...p, capturedAtMs: p.capturedAtMs + dwellMs - settleMs, x: 0, y: 0 },
  ]);
  const result = score(windows, frames, 1000, 800);
  assert.equal(result.medianErrorCssPx, 500);
  assert.equal(result.validFrames, 32);
  assert.ok(result.groups.every(g => g.correct === g.scheduled && g.missing === 0));
});

test('missing targets, incomplete windows, unusable samples and withdrawals stay in the denominator', () => {
  const frames = [...positions];
  frames[0] = { ...frames[0], state: 'missing' };
  frames[2] = { ...frames[2], basis: 'partial-fit' };
  frames[4] = { ...frames[4], x: NaN };
  const result = score([...windows.slice(0, 7), { start: windows[7].start }], frames, 1000, 800);
  assert.equal(result.scheduledTargets, 32);
  assert.equal(result.measuredTargets, 4);
  assert.equal(result.missingFrames, 3);
  assert.equal(result.groups.reduce((n, g) => n + g.missing, 0), 16);
  assert.equal(score(windows, [], 1000, 800).medianErrorCssPx, null);
  assert.ok(score(windows, frames.map(p => ({ ...p, x: 2, y: 2 })), 1000, 800).groups.every(g => !g.correct));
  assert.equal(median([1, 10, 5, 100]), 7.5);
});

test('Wave 6 identity covers weights, geometry and the runtime, not just layout', async () => {
  const model = await identity();
  assert.equal(model.manifestSha256, '6076bfc5ffdb1d31f4de9acbf55fe0a9ccefde5e41531539e4d39931fb2179cb');
  for (const section of ['files', 'kernels']) for (const key of Object.keys(recipe[section])) {
    const changed = structuredClone(recipe);
    changed[section][key] = '0'.repeat(64);
    assert.notEqual(await sha256(new TextEncoder().encode(JSON.stringify(changed)).buffer), model.manifestSha256);
  }
});

test('model assets require a same-origin directory', () => {
  const here = 'https://example.org/lab/';
  assert.equal(assetRoot('./models/', here), 'https://example.org/lab/models/');
  for (const url of ['//other.example/', 'http://example.org/', 'file:///models/', 'https://a@example.org/', 'folder', 'models/?x', 'models/#y']) {
    assert.throws(() => assetRoot(url, here));
  }
});

test('an extension page may use only the model inside its own extension', () => {
  const page = 'chrome-extension://abcdefghijklmnop/tracker.html';
  assert.equal(assetRoot('/bullseye/model/', page), 'chrome-extension://abcdefghijklmnop/bullseye/model/');
  for (const url of ['chrome-extension://ponmlkjihgfedcba/model/', 'https://example.org/model/', 'model/?x']) assert.throws(() => assetRoot(url, page));
  // Nor may a web page reach into an extension.
  assert.throws(() => assetRoot('chrome-extension://abcdefghijklmnop/model/', 'https://example.org/'));
});

test('axis-specific display conversion subtracts the viewport origin and preserves outliers', () => {
  const view = { display: { widthMm: 300, heightMm: 200, cameraPosition: 'top-center' },
    screenWidth: 1200, screenHeight: 1000, displayOffsetCssPx: { x: 30, y: 52 } };
  assert.deepEqual(toViewport([-150, -100], view), { x: -30, y: -52 });
  assert.deepEqual(toViewport([0, 0], view), { x: 570, y: 448 });
  assert.deepEqual(toViewport([300, 200], view), { x: 1770, y: 1448 });
  assert.throws(() => checkDisplay({ ...view.display, widthMm: Infinity }));
  assert.throws(() => checkDisplay({ ...view.display, cameraPosition: 'side' }));
});

test('eye region is bounded, invalid inputs are not sent to inference', () => {
  const points = new Float64Array(478 * 3);
  points[446 * 3] = 100;
  points[446 * 3 + 1] = 30;
  assert.deepEqual(region(points, 120, 60), { x: 0, y: 0, w: 120, h: 54 });
  assert.equal(region(points, 3, 3), null);
  points[446 * 3] = NaN;
  assert.equal(region(points, 120, 60), null);
});
