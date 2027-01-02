import { describe, expect, it } from 'vitest';
import { human, play } from './bots';
import type { NightLog } from './night';
import { awayStretches, clock, tellOutcome, watched } from './replay';
import { Strain } from './strain';

const log: NightLog = {
  looks: [{ t: 0, at: null }, { t: 21, at: 'door' }, { t: 70, at: 'window' }, { t: 74.5, at: 'door' }],
  blinks: [], pauses: [],
  threats: [{ t: 60, door: 0.1, window: 0 }, { t: 70, door: 0.1, window: 0.3 }, { t: 74.5, door: 0.4, window: 0.2 }, { t: 80, door: 0.3, window: 0.5 }],
  moves: [{ t: 20, side: 'door', place: 0 }, { t: 60, side: 'window', place: 0 }],
};

describe('the replay', () => {
  it('finds when each way in was left alone, from when its visitor came', () => {
    const away = awayStretches(log, 80);
    expect(away[0]).toMatchObject({ side: 'window', from: 60, to: 70, seconds: 10 });
    expect(away.find(a => a.side === 'door' && a.from === 70)).toMatchObject({ to: 74.5 });
    expect(away.find(a => a.side === 'door' && a.from === 70)!.gained).toBeCloseTo(0.3);
    expect(watched(log, 80, 'door')).toEqual([{ from: 21, to: 70 }, { from: 74.5, to: 80 }]);
  });
  it('says when, where and for how long', () => {
    const told = tellOutcome({ kind: 'lost', t: 133.4, side: 'window', awayFor: 4.23, watching: 'door' }, log);
    expect(told.headline).toBe('The Face came in at 2:13');
    expect(told.detail).toBe('You had looked away from the window for 4.2 s. You were watching the doorway.');
    expect(clock(59.9)).toBe('0:59');
  });
  it('agrees with the night: the stretch that lost it is in the strip, at the end', () => {
    let checked = 0;
    for (let seed = 1; seed < 40 && checked < 8; seed++) {
      const { night, outcome } = play(human, { seed, gaze: 'camera' });
      if (outcome.kind !== 'lost') continue;
      checked++;
      const last = awayStretches(night.log, outcome.t).find(a => a.side === outcome.side && Math.abs(a.to - outcome.t) < 0.02)!;
      expect(last.seconds).toBeCloseTo(outcome.awayFor, 1);
    }
    expect(checked).toBe(8);
  });
});

describe('eyes that dry out', () => {
  it('shut by themselves every 4 to 6.8 s, later after a blink by choice', () => {
    const strain = new Strain(3);
    let last = 0;
    for (let t = 0; t < 200; t += 0.016) {
      if (!strain.update(0.016)) continue;
      expect(t - last).toBeGreaterThan(3.9);
      expect(t - last).toBeLessThan(6.9);
      last = t;
    }
    const chosen = new Strain(3);
    for (let i = 0; i < 100; i++) {
      for (let t = 0; t < 3.5; t += 0.05) expect(chosen.update(0.05)).toBe(false);
      chosen.blinked();
    }
  });
});
