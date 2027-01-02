// How often a person-like player survives, on each kind of gaze.
// Seeds are fixed, so these are repeatable. The target is a night that a person survives a little more often than not.
// The bots.*.test.ts files are split so they run side by side.
import { describe, expect, it } from 'vitest';
import { afterOpening, human, lateShare, tally } from './bots';
import { LAMP_AT } from './tuning';

describe('on Standard', () => {
  it.each(['instant', 'camera', 'simulator'] as const)('a human-like bot survives 50 to 70% of nights, more on the simulator, after the opening with %s gaze, and loses after the lamp goes', gaze => {
    const t = tally(human, 300, { gaze, start: afterOpening() });
    expect(t.survived / t.runs).toBeGreaterThanOrEqual(0.5);
    // The slow simulator is a little kinder: nobody moves while nothing says where the eyes went.
    expect(t.survived / t.runs).toBeLessThanOrEqual(gaze === 'simulator' ? 0.92 : 0.7);
    expect(lateShare(t, LAMP_AT)).toBeGreaterThan(0.8);
    // Both ways in matter.
    expect(Math.min(t.lostToDoor, t.lostToWindow) / t.lossTimes.length).toBeGreaterThan(0.25);
  }, 60_000);

  it('is about as hard without the opening, and wherever the opening leaves them', () => {
    const share = (start?: ReturnType<typeof afterOpening>) => tally(human, 200, { gaze: 'camera', ...(start && { start }) }).survived / 200;
    for (const s of [share(), share(afterOpening(4, 4)), share(afterOpening(8, 7))]) {
      expect(s).toBeGreaterThan(0.42);
      expect(s).toBeLessThan(0.75);
    }
  }, 60_000);
});
