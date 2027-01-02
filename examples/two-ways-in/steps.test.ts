// Every step nearer has to be seen, and to look like the last one. This measures what the paintings are made from.
import { describe, expect, it } from 'vitest';
import { DOOR, WINDOW } from './layout';
import { faceSize, facePlace, leaning, LEANING, PLACES, standing, tallHead } from './steps';
import { NEAREST } from './tuning';

const changes = (size: (place: number) => number) => PLACES.slice(1).map(p => size(p) / size(p - 1) - 1);

describe.each([['the Tall One', tallHead], ['the Face', faceSize]] as const)('%s', (_, size) => {
  it('looks 8 to 14% bigger at every place than at the one before: never nearly invisible, never a lurch', () => {
    expect(changes(size)).toHaveLength(NEAREST);
    for (const c of changes(size)) {
      expect(c).toBeGreaterThan(0.079);
      expect(c).toBeLessThan(0.14);
    }
  });
  it('takes smaller steps far off than close to', () => {
    const all = changes(size);
    for (let i = 1; i < all.length; i++) expect(all[i]!).toBeGreaterThanOrEqual(all[i - 1]! - 1e-9);
  });
  it('has no step much larger or smaller than its neighbours', () => {
    const all = changes(size);
    for (let i = 1; i < all.length; i++) expect(Math.max(all[i]! / all[i - 1]!, all[i - 1]! / all[i]!)).toBeLessThan(1.25);
  });
});

describe('what is drawn', () => {
  it('follows that size: taller with every place until it stoops, and coming further down into the doorway after', () => {
    for (const p of PLACES.slice(1)) {
      if (p < LEANING) {
        expect(standing(p).h / standing(p - 1).h).toBeCloseTo(tallHead(p) / tallHead(p - 1), 5);
        expect(standing(p).y).toBeGreaterThan(standing(p - 1).y);
      } else expect(leaning(p).scale * 92).toBeCloseTo(tallHead(p), 5);
      if (p > LEANING) expect(leaning(p).y).toBeGreaterThan(leaning(p - 1).y);
    }
    // It is never too tall for the doorway while it stands.
    const last = standing(LEANING - 1);
    expect(last.y - last.h).toBeGreaterThan(DOOR.y);
  });
  it('keeps the Face in the glass, without jumping about', () => {
    for (const p of PLACES) {
      const f = facePlace(p);
      expect(f.x).toBeGreaterThan(WINDOW.x + 80);
      expect(f.x).toBeLessThan(WINDOW.x + WINDOW.w - 80);
      if (p) expect(Math.hypot(f.x - facePlace(p - 1).x, f.y - facePlace(p - 1).y)).toBeLessThan(20);
    }
  });
});
