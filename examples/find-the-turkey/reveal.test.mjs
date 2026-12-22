import test from 'node:test';
import assert from 'node:assert/strict';
import { gazePath } from './reveal.js';

const size = { w: 1920, h: 1200 };
/** Still gaze on one spot, in photo pixels. */
const look = (x, y, from, ms, every) => Array.from({ length: Math.ceil(ms / every) }, (_, i) => ({ x, y, t: from + i * every }));
const places = samples => gazePath(samples, size).rests.map(r => [r.index, +r.x.toFixed(3), +r.y.toFixed(3)]);

for (const every of [33, 80, 125, 150, 200, 250, 300]) {
  test(`finds the same resting places with a sample every ${every} ms`, () => {
    const samples = [look(384, 300, 0, 1500, every), look(1536, 300, 1500, 1500, every), look(960, 900, 3000, 1500, every)].flat();
    assert.deepEqual(places(samples), [[1, 0.2, 0.25], [2, 0.8, 0.25], [3, 0.5, 0.75]]);
  });
}

test('short looks stay where they were when samples come slowly', () => {
  const samples = [[384, 300], [1536, 300], [384, 1050], [1536, 1050]].flatMap(([x, y], i) => look(x, y, i * 400, 400, 200));
  assert.deepEqual(places(samples), [[1, 0.2, 0.25], [2, 0.8, 0.25], [3, 0.2, 0.875], [4, 0.8, 0.875]]);
});

test('two lone slow samples do not make a dot midway between them', () => {
  const samples = [{ x: 384, y: 300, t: 0 }, { x: 1536, y: 300, t: 250 }, ...look(960, 900, 1500, 1000, 250)];
  assert.deepEqual(places(samples), [[1, 0.5, 0.75]]);
});

test('uneven slow samples on one spot make one dot', () => {
  for (const [short, long] of [[100, 167], [200, 310]]) {
    const samples = Array.from({ length: 12 }, (_, i) => ({ x: 384, y: 300, t: Math.floor(i / 2) * (short + long) + (i % 2) * short }));
    assert.equal(places(samples).length, 1, `${short}/${long} ms`);
  }
});

test('losing tracking still ends a resting place in a slow recording', () => {
  assert.equal(places([...look(384, 300, 0, 1000, 200), ...look(384, 300, 2000, 1000, 200)]).length, 2);
});

test('too few samples make no dots', () => {
  assert.deepEqual(gazePath([], size).rests, []);
  assert.deepEqual(gazePath([{ x: 384, y: 300, t: 0 }], size).rests, []);
});
