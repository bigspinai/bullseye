// What the film says about whoever made it: it has to be true of the cut list.
import { describe, expect, it } from 'vitest';
import { FAMILY, type CutRecord, type ShotId } from './cuts';
import { theLastOne as film } from './film';
import { cropLeft, reason, shares, verdict } from './your-cut';

/** A film of these shots, from these times on, each chosen by looking at its subject. */
const cutTo = (...list: [t: number, shot: ShotId][]): CutRecord[] => {
  let from: ShotId = 'master';
  return list.map(([t, shot], i) => {
    const family = FAMILY[shot];
    const cut: CutRecord = { t, shot, from, looking: family === 'wide' ? 'none' : family, why: family === 'wide' ? 'wide' : family === FAMILY[from] ? 'stay' : 'toward', blink: i };
    from = shot;
    return cut;
  });
};

describe('whose film it turned out to be', () => {
  it('names who they kept coming back to, and the share the legend gives', () => {
    const cuts = cutTo([2, 'medA'], [8, 'plate'], [14, 'closeA'], [22, 'medB']);
    expect(verdict(cuts, 30)).toBe('You kept coming back to Pell. He got 47% of your film.');
    expect(Math.round(shares(cuts, 30).find(s => s.family === 'a')!.share * 100)).toBe(47);
  });
  it('does not say they came back when they never left', () => {
    expect(verdict(cutTo([5, 'medB'], [10, 'closeB'], [22, 'plate']), 30)).toBe('You couldn’t look away from Ombo, who got 57% of your film.');
    expect(verdict(cutTo([8, 'thing'], [18, 'medA'], [24, 'plate']), 30)).toBe('You looked most at the little visitor, who got 33% of your film.');
  });
  it('says so when it was close, and when it was everyone', () => {
    expect(verdict(cutTo([4, 'plate'], [16, 'medA'], [27, 'medB']), 30)).toBe('You couldn’t pick a favorite. The table got 40% of your film, and Pell got 37%.');
    expect(verdict(cutTo([20, 'medA'], [26, 'two']), 30)).toBe('You kept the whole room in view. 80% of your film shows everyone.');
  });
  it('says nothing of where they looked when their eyes chose nothing', () => {
    expect(verdict([], 30)).toBeNull();
    expect(verdict(cutTo([5, 'medA']).map(cut => ({ ...cut, looking: null, why: 'order' as const })), 30)).toBeNull();
    expect(verdict([{ t: 5, shot: 'master', from: 'medA', looking: 'reset', why: 'reset', blink: 1 }], 30)).toBeNull();
  });
  it('keeps the characters’ capitals when it explains a cut', () => {
    expect(reason(cutTo([2, 'medA'])[0]!, film)).toBe('You were looking at Pell, so the camera went to Pell.');
    expect(reason(cutTo([2, 'closeB'])[0]!, film)).toContain('(close on Ombo)');
  });
});

describe('a clip too narrow for its picture', () => {
  it('shows the middle of it, or an eye in a shot of two eyes, and never runs past its edge', () => {
    expect(cropLeft('medA', 200, 60)).toBe(70);
    expect(cropLeft('eyesA', 200, 60)).toBe(30);
    expect(cropLeft('eyesB', 200, 60)).toBe(106);
    expect(cropLeft('eyesA', 200, 160)).toBe(0);
    expect(cropLeft('eyesB', 200, 160)).toBe(40);
    expect(cropLeft('eyesA', 200, 200)).toBe(0);
  });
});
