import { describe, expect, it } from 'vitest';
import { SteadyHead } from './filters';

/** Deterministic noise with the standard deviations measured on a real camera. */
function noisy(seed: number) {
  let s = seed;
  const uniform = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  return (head: { x: number; y: number; z: number }) => ({
    x: head.x + gaussian() * 0.2, y: head.y + gaussian() * 1.1, z: head.z + gaussian() * 2.0,
  });
}

describe('SteadyHead', () => {
  it('holds a still head still against real camera noise', () => {
    const steady = new SteadyHead();
    const measure = noisy(7);
    const head = { x: 20, y: 60, z: 590 };
    for (let i = 0; i < 90; i++) steady.push(measure(head)); // three seconds to settle
    const seen = Array.from({ length: 300 }, () => steady.push(measure(head))); // then ten seconds
    const range = (axis: 'x' | 'y' | 'z') => Math.max(...seen.map(p => p[axis])) - Math.min(...seen.map(p => p[axis]));
    // Raw, these ranges are about 1.2, 6.5 and 12 mm.
    expect(range('x')).toBeLessThan(0.15);
    expect(range('y')).toBeLessThan(0.8);
    expect(range('z')).toBeLessThan(1.5);
  });

  it('follows a real movement, trailing by no more than the wobble', () => {
    const steady = new SteadyHead();
    const measure = noisy(11);
    let last = steady.push(measure({ x: 0, y: 0, z: 600 }));
    for (let i = 1; i <= 30; i++) last = steady.push(measure({ x: i * 3, y: i * 2, z: 600 - i * 4 })); // one second
    for (let i = 0; i < 15; i++) last = steady.push(measure({ x: 90, y: 60, z: 480 }));
    expect(Math.abs(last.x - 90)).toBeLessThan(1.5);
    expect(Math.abs(last.y - 60)).toBeLessThan(5.5);
    expect(Math.abs(last.z - 480)).toBeLessThan(10);
  });
});
