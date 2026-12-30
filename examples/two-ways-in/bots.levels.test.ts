// Gentle, Standard and Dread.
// Seeds are fixed, so these are repeatable. The target is three settings that clearly differ.
// The bots.*.test.ts files are split so they run side by side.
import { describe, expect, it } from 'vitest';
import { afterOpening, human, tally } from './bots';

describe('the other settings', () => {
  it('Gentle is easier than Standard, and Dread harder', () => {
    const [gentle, standard, dread] = (['gentle', 'standard', 'dread'] as const).map(level => tally(human, 120, { level, start: afterOpening() }).survived);
    expect(gentle!).toBeGreaterThan(standard! + 20);
    expect(dread!).toBeLessThan(standard! - 12);
  }, 60_000);
});
