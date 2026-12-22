import { describe, expect, it } from 'vitest';
import { guessDiagonalInches, screenMm } from './head-geometry';

describe('guessDiagonalInches', () => {
  it('recognises a Mac from its resolution', () => {
    expect(guessDiagonalInches(1728, 1117, true)).toEqual({ inches: 16.2, known: true });
    expect(guessDiagonalInches(1512, 982, true)).toEqual({ inches: 14.2, known: true });
  });

  it('falls back to the tracker\'s own 14-inch assumption, and says so', () => {
    expect(guessDiagonalInches(1920, 1080, false)).toEqual({ inches: 14, known: false });
    // The same numbers on another computer are not a MacBook, and an unlisted Mac scaling is not guessed at.
    expect(guessDiagonalInches(1440, 900, false)).toEqual({ inches: 14, known: false });
    expect(guessDiagonalInches(2056, 1329, true)).toEqual({ inches: 14, known: false });
  });

  it('gives a 16.2-inch MacBook Pro its real width', () => {
    const { inches } = guessDiagonalInches(1728, 1117, true);
    expect(screenMm(inches, 1728, 1117).widthMm).toBeCloseTo(345.6, 0);
  });
});
