import test from 'node:test';
import assert from 'node:assert/strict';
import { playTargets } from '@bigspinai/bullseye';
import { compareExam, independentProtocol, presentExam } from '../dist/validation/exam.js';

// Drive animation callbacks on the same monotonic clock as a synthetic camera.
function timeline(t) {
  let now = 100, next = 0;
  const callbacks = new Map();
  t.mock.method(performance, 'now', () => now);
  globalThis.requestAnimationFrame = cb => { callbacks.set(++next, cb); return next; };
  globalThis.cancelAnimationFrame = id => callbacks.delete(id);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
    delete globalThis.document;
    assert.equal(callbacks.size, 0);
  });
  return time => {
    now = time;
    const current = [...callbacks.values()]; callbacks.clear();
    for (const cb of current) cb(now);
  };
}

function start(t) {
  const tick = timeline(t);
  const controller = new AbortController();
  const submitted = [], states = [];
  const button = new EventTarget();
  let receive;
  const done = playTargets({
    signal: controller.signal, viewport: { geometryId: 'one' }, clock: { nowMs: () => performance.now() },
    onFrame(cb) { receive = cb; return () => { receive = null; }; },
    submit(event) { submitted.push(event); },
  }, { show() {}, collect() {}, update(_progress, ready) { states.push(ready); } }, {
    button, confirmation: 'press', points: [{ xNorm: .5, yNorm: .5 }],
  });
  tick(100);
  return { done, submitted, tick, controller, states,
    click: () => button.dispatchEvent(new Event('click')),
    frame(capture, delivered, state = 'uncalibrated') {
      receive({ capturedAtMs: capture, availableAtMs: delivered, state }); tick(delivered);
    },
  };
}

test('star confirmation uses capture for admission, delivery for continuity, not gaze position', async t => {
  const sim = start(t);
  sim.frame(499, 690); // before the settling interval, not usable
  sim.frame(500, 750);
  sim.tick(900); sim.click();
  assert.equal(sim.submitted.length, 0);
  sim.frame(750, 1000);
  sim.tick(1350); // last reading was 600 ms ago, delivered 350 ms ago
  assert.equal(sim.states.at(-1), true);
  sim.click();
  assert.equal(await sim.done, 'completed');
  sim.click(); // listener detached
  assert.equal(sim.submitted.length, 1);
  assert.equal(sim.submitted[0].fromMs, 500);
  assert.equal(sim.submitted[0].untilMs, 1350);
  assert.deepEqual(sim.submitted[0].evidence, { kind: 'click', responseAtMs: 1350 });
});

test('an armed star does not accept a blink or a late click after cancellation', async t => {
  const sim = start(t);
  sim.frame(600, 810); sim.frame(1000, 1300); sim.tick(1350);
  assert.equal(sim.states.at(-1), true);
  sim.frame(1200, 1370, 'missing'); sim.click();
  assert.equal(sim.states.at(-1), false);
  sim.controller.abort(); sim.click();
  assert.equal(await sim.done, 'cancelled');
  assert.equal(sim.submitted.length, 0);
});

test('interrupted six-dot exam retains the completed window, partial dot and all unseen targets', async t => {
  const tick = timeline(t);
  const controller = new AbortController();
  let removed = false;
  globalThis.document = { createElement: () => ({ style: {}, dataset: {}, remove() { removed = true; } }) };
  const view = { geometryId: 'one', widthCssPx: 800, heightCssPx: 600 };
  const protocol = independentProtocol([]);
  const pending = presentExam(protocol, view, { append() {} }, controller.signal);
  tick(100); tick(1400); tick(1500); controller.abort();
  const { windows, partial, elapsedMs } = await pending;
  assert.equal(removed, true);
  assert.deepEqual(windows, [{ fromMs: 550, untilMs: 1400, geometryId: 'one' }]);
  assert.deepEqual(partial, { fromMs: 1400, untilMs: 1500, geometryId: 'one' });
  const [result] = compareExam(protocol, view, windows, [{ capturedAtMs: 550, positions: [{ x: 50, y: 50 }] }], [], elapsedMs, partial);
  assert.deepEqual(result.exam.outcomes.map(r => r.status), ['measured', 'missing', ...Array(4).fill('not-presented')]);
});
