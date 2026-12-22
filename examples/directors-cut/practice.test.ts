// The practice in fake time, with the slow, noisy simulator as the viewer.
import { describe, expect, it } from 'vitest';
import { REALISTIC, SimCore } from '../_demo-app/shared/sim-core';
import type { BlinkEvent } from '../_demo-app/shared/tracker-adapter';
import { FAMILY, HOME, type Looking, type ShotId } from './cuts';
import { theLastOne as film } from './film';
import { HELD_AT, Practice } from './practice';

const VIEW = { x: 0, y: 99, w: 1440, h: 602 };
/** Where the words are, under the film: a viewer who is reading looks here. */
const WORDS = { x: 720, y: 800 };

/** `late`: how long after it happened the page hears of a blink, ms. */
function rig(seed: number, gaze = true, late = 0) {
  const sim = new SimCore(REALISTIC, seed);
  sim.setCalibrated(gaze);
  const practice = new Practice(film, () => ({ rect: VIEW, accuracyPx: gaze ? sim.medianErrorPx : null }), gaze);
  let now = 1000;
  sim.streams.gaze.on(sample => practice.gazed(sample, now));
  const heard: { at: number; event: BlinkEvent }[] = [];
  sim.streams.blink.on(event => { if (late) heard.push({ at: event.t + late, event }); else practice.blink(event, now); });
  practice.begin(now);
  const shot = (): ShotId => practice.director.editor.shot;
  const run = (ms: number, look: Looking | 'words') => {
    for (const until = now + ms; now < until;) {
      now += 1000 / 60;
      sim.setPointer(look === 'words' ? WORDS : practice.director.whereToLook(look, shot(), HELD_AT) ?? WORDS, now);
      sim.tick(now);
      while (heard[0] && heard[0].at <= now) practice.blink(heard.shift()!.event, now);
      practice.update(now);
    }
  };
  const blink = (ms = 150) => { now += 1; sim.blink(ms, now); };
  /** Eyes on Pell until the light is on them, then a blink, as asked. */
  const cutToPell = () => {
    for (let i = 0; i < 300 && !practice.found(now); i++) run(16, 'a');
    blink();
    run(400, 'a');
  };
  const twice = (apart: number, look: Looking | 'words' = 'words') => { blink(); run(apart, look); blink(); run(400, look); };
  return { sim, practice, run, blink, twice, cutToPell, shot, now: () => now };
}

describe('the practice before the film', () => {
  it('look at Pell and blink, blink twice, and the film can start: in the wide shot', () => {
    let taken = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const r = rig(seed);
      r.run(1500, 'words');
      const from = r.now();
      r.cutToPell();
      expect(FAMILY[r.shot()], `seed ${seed}`).toBe('a');
      expect(r.practice.step).toBe('back');
      taken += r.now() - from;
      r.run(2000, 'words');
      r.twice(330);
      expect(r.shot()).toBe(HOME);
      expect(r.practice.step).toBe('done');
      expect(r.practice.over(r.now())).toBe(false);
      r.run(2600, 'words');
      expect(r.practice.over(r.now())).toBe(true);
    }
    expect(taken / 40, 'from the eyes going to Pell to the cut being told of').toBeLessThan(1500);
  });

  it('lets people blink while they read, without moving on or cutting', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = rig(seed + 100);
      r.run(1200, 'words');
      r.blink();
      r.run(1700, 'words');
      expect([r.shot(), r.practice.step, r.practice.hint]).toEqual([HOME, 'look', null]);
      r.cutToPell();
      const pell = r.shot();
      r.run(1800, 'words');
      r.blink();
      r.run(1800, 'words');
      expect([r.shot(), r.practice.step, r.practice.hint]).toEqual([pell, 'back', null]);
    }
  });

  it('never cuts to anybody but Pell, whoever else the eyes are on', () => {
    for (const look of ['b', 'prop', 'none'] as const) {
      const r = rig(7);
      r.run(1500, look);
      r.blink();
      r.run(900, look);
      r.blink();
      r.run(900, look);
      expect([look, r.shot(), r.practice.step, r.practice.hint]).toEqual([look, HOME, 'look', 'rest']);
    }
  });

  it('does not take a second blink just after the cut for the lesson that comes next', () => {
    const r = rig(3);
    r.run(1500, 'a');
    r.twice(330, 'a');
    expect([FAMILY[r.shot()], r.practice.step]).toEqual(['a', 'back']);
    r.run(1500, 'words');
    r.twice(330);
    expect(r.practice.step).toBe('done');
  });

  it('says so when two blinks were too far apart, or ran into one, and then takes a good pair', () => {
    for (const nearly of [(r: ReturnType<typeof rig>) => r.twice(900), (r: ReturnType<typeof rig>) => { r.blink(400); r.run(700, 'words'); }]) {
      const r = rig(5);
      r.run(1200, 'a');
      r.cutToPell();
      r.run(1500, 'words');
      nearly(r);
      expect([r.practice.step, r.practice.hint]).toEqual(['back', 'twice']);
      r.run(1200, 'words');
      r.twice(330);
      expect([r.practice.step, r.practice.hint, r.shot()]).toEqual(['done', null, HOME]);
    }
  });

  it('takes any blink while Pell glows, however slow, and however late the camera tells of it', () => {
    for (const late of [0, 80, 150, 250]) {
      for (const shut of [120, 300, 500, 700, 1200]) {
        for (let seed = 1; seed <= 10; seed++) {
          const r = rig(seed + 200, true, late);
          r.run(1200, 'a');
          for (let i = 0; i < 300 && !r.practice.found(r.now()); i++) r.run(16, 'a');
          r.blink(shut);
          r.run(shut + 500, 'a');
          expect([shut, late, r.shot(), r.practice.step]).toEqual([shut, late, 'medA', 'back']);
        }
      }
    }
  });

  it('takes it even when the reopening is never heard of', () => {
    const r = rig(9);
    r.run(1500, 'a');
    r.sim.setEyesClosed(true, r.now());
    r.run(5000, 'a');
    expect([r.shot(), r.practice.step]).toEqual(['medA', 'back']);
  });

  it('a glow means a blink will cut, every time', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const r = rig(seed + 300);
      // Eyes only half on Pell, so that the readings come and go.
      for (let i = 0; i < 400 && (i < 90 || !r.practice.found(r.now())); i++) r.run(16, i % 60 < 25 ? 'a' : 'words');
      expect(r.practice.found(r.now())).toBe(true);
      r.blink();
      r.run(100, 'words');
      expect(r.shot(), `seed ${seed}`).toBe('medA');
    }
  });

  it('says so when Pell glows and no blink ever comes through', () => {
    const r = rig(15);
    r.run(6000, 'a');
    expect(r.practice.hint).toBe(null);
    r.run(3500, 'a');
    expect(r.practice.hint).toBe('unheard');
    r.blink();
    r.run(300, 'a');
    expect([r.practice.step, r.practice.hint]).toEqual(['back', null]);
  });

  it('owns up when the eyes are never read on Pell', () => {
    const r = rig(11);
    r.run(13_000, 'words');
    expect(r.practice.hint).toBe(null);
    r.run(2000, 'words');
    expect(r.practice.hint).toBe('lost');
    r.run(1500, 'a');
    expect(r.practice.hint).toBe(null);
  });

  it('works with blinks alone', () => {
    const r = rig(13, false);
    r.run(1500, 'words');
    expect(r.practice.found(r.now())).toBe(false);
    r.blink();
    r.run(400, 'words');
    expect([FAMILY[r.shot()], r.practice.step]).toEqual(['a', 'back']);
    r.run(1200, 'words');
    r.twice(330);
    expect([r.shot(), r.practice.step]).toEqual([HOME, 'done']);
  });
});
