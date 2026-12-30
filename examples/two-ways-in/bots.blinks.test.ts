// Nobody has to hold their eyes open, and nobody is singled out for blinking.
// Seeds are fixed, so these are repeatable. The ranges are targets for how fair the game should be.
// The bots.*.test.ts files are split so they run side by side.
import { describe, expect, it } from 'vitest';
import { careful, heavyBlinker, play, rareBlinker, tally } from './bots';

describe('on Standard', () => {
  it('never needs the eyes held open for more than 6 s: careful play with a blink every 5.5, 4 or 2.5 s nearly always survives', () => {
    for (const every of [5.5, 4, 2.5]) {
      let survived = 0;
      for (let seed = 1; seed <= 60; seed++) {
        const run = play(careful(every), { seed });
        expect(run.longestOpen).toBeLessThan(6);
        if (run.outcome.kind === 'survived') survived++;
      }
      expect(survived / 60).toBeGreaterThan(0.8);
    }
  }, 60_000);

  it('does not single out people who blink a lot', () => {
    const often = tally(heavyBlinker, 150);
    const seldom = tally(rareBlinker, 150);
    expect(often.survived / 150).toBeGreaterThan(0.25);
    expect(seldom.survived / 150).toBeLessThan(0.85);
  }, 60_000);
});
