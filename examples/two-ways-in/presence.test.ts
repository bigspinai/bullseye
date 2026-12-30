// Telling a blink from a lost face, in fake time, with the signals the way each source really sends them.
import { describe, expect, it } from 'vitest';
import { Presence, SILENT_SHUT_MS } from './presence';

/** A camera: head positions 25 a second with open eyes only, gaze 12.7 a second arriving `lag` late, gaps for frames without gaze. */
function camera(options: { gazeHz?: number; lagMs?: number; headMs?: number; headLagMs?: number; package?: boolean } = {}) {
  const { gazeHz = 12.7, lagMs = 58, headMs = 40, headLagMs = 0, package: hasPackage = true } = options;
  const p = new Presence(0, true);
  let now = 0;
  let nextHead = 0;
  let nextGaze = 0;
  const late: { t: number; at: number }[] = [];
  const lateHeads: { t: number; at: number }[] = [];
  let shut = false;
  const run = (ms: number, face: boolean, onStep?: () => void) => {
    const until = now + ms;
    while (now < until) {
      now += 10;
      if (now >= nextHead) {
        nextHead = now + headMs;
        if (face && !shut) lateHeads.push({ t: now, at: now + headLagMs });
      }
      while (lateHeads.length && lateHeads[0]!.at <= now) p.onHead(lateHeads.shift()!);
      if (hasPackage && now >= nextGaze) {
        nextGaze = now + 1000 / gazeHz;
        if (!face) p.onGap({ t: now, reason: 'no-face' });
        else if (shut) p.onGap({ t: now, reason: 'blink' });
        else late.push({ t: now, at: now + lagMs });
      }
      while (late.length && late[0]!.at <= now) p.onGaze(late.shift()!);
      p.update(now);
      onStep?.();
    }
  };
  return {
    p, run, now: () => now,
    close: () => { shut = true; p.onBlink({ phase: 'start', t: now }); },
    open: () => { shut = false; p.onBlink({ phase: 'end', t: now, durationMs: 0 }); },
    /** The detector drops the end when the face goes mid-blink. */
    openUnannounced: () => { shut = false; },
  };
}

const lostAfter = (c: ReturnType<typeof camera>, face: boolean, limit = 3000): number | null => {
  const from = c.now();
  let at: number | null = null;
  c.run(limit, face, () => { if (at === null && c.p.lost) at = c.now() - from; });
  return at;
};

describe('a blink is not a lost face', () => {
  it('never pauses for ordinary blinks, fast or slow tracker', () => {
    for (const settings of [{}, { gazeHz: 4, lagMs: 400 }, { gazeHz: 2, lagMs: 400 }]) {
      const c = camera(settings);
      for (const ms of [80, 150, 200, 300, 450]) {
        c.run(1700, true, () => expect(c.p.lost).toBeNull());
        c.close();
        c.run(ms, true, () => expect(c.p.lost).toBeNull());
        c.open();
      }
      c.run(1500, true, () => expect(c.p.lost).toBeNull());
    }
  });

  it('never pauses for eyes kept shut for seconds, as long as the tracker still sees a face', () => {
    const c = camera({ gazeHz: 4, lagMs: 250 });
    c.run(1000, true);
    c.close();
    c.run(5000, true, () => expect(c.p.lost).toBeNull());
    expect(c.p.shut).toBe(true);
  });
});

describe('on a slow computer, where head positions come twice a second and late', () => {
  const slow = { gazeHz: 2, lagMs: 400, headMs: 430, headLagMs: 240 };
  it('the wait for the next one is not a lost face', () => {
    const c = camera(slow);
    c.run(15_000, true, () => expect(c.p.lost).toBeNull());
  });

  it('a face that goes still pauses the night, and it goes on when the face is back', () => {
    const c = camera({ ...slow, package: false });
    c.run(3000, true);
    expect(lostAfter(c, false)).toBeLessThanOrEqual(1300);
    const back = camera(slow);
    back.run(3000, true);
    expect(lostAfter(back, false)).not.toBeNull();
    back.run(3000, true);
    expect(back.p.lost).toBeNull();
  });
});

describe('a lost face pauses within 300 ms', () => {
  it('with the eyes open, at any moment, on a fast and on a slow tracker', () => {
    for (const settings of [{}, { gazeHz: 4, lagMs: 400 }, { gazeHz: 2, lagMs: 400 }, { package: false }]) {
      for (let offset = 0; offset < 500; offset += 30) {
        const c = camera(settings);
        // Without the package there is no gaze, and that alone would pause: look before it does.
        c.run(1000 + offset, true);
        const ms = lostAfter(c, false);
        expect(ms).not.toBeNull();
        expect(ms!).toBeLessThanOrEqual(300);
        expect(c.p.lost).toBe('face');
      }
    }
  });

  it('is not fooled by gaze readings from before that arrive after', () => {
    const c = camera({ gazeHz: 12.7, lagMs: 400 });
    c.run(2000, true);
    expect(lostAfter(c, false)!).toBeLessThanOrEqual(300);
  });

  it('when it goes in the middle of a blink, soon after the last sign of it', () => {
    const c = camera();
    c.run(1000, true);
    c.close();
    c.run(100, true);
    const ms = lostAfter(c, false);
    expect(ms!).toBeLessThanOrEqual(300);
    // And the closure is forgotten: it belonged to the lost face.
    expect(c.p.shut).toBe(false);
  });

  it('when it goes in a blink and nothing at all is heard, after the longest silence shut eyes explain', () => {
    const c = camera({ package: false });
    c.run(1000, true);
    c.close();
    expect(lostAfter(c, false)!).toBeLessThanOrEqual(SILENT_SHUT_MS + 20);
  });
});

describe('coming back', () => {
  it('waits for a gaze reading taken since, and says so within about a second', () => {
    const c = camera();
    c.run(1000, true);
    c.run(2000, false);
    expect(c.p.lost).toBe('face');
    let back: number | null = null;
    const from = c.now();
    c.run(2000, true, () => { if (back === null && !c.p.lost) back = c.now() - from; });
    expect(back!).toBeGreaterThan(300);
    expect(back!).toBeLessThan(900);
  });

  it('does not leave the eyes shut for ever when the end of a blink never comes', () => {
    const c = camera();
    c.run(1000, true);
    c.close();
    c.run(100, true);
    c.run(200, false);
    c.openUnannounced();
    c.run(800, true);
    expect(c.p.shut).toBe(false);
    expect(c.p.lost).toBeNull();
  });
});

describe('the simulator', () => {
  /** Head positions never stop there, whatever the pointer does. */
  it('pauses when the pointer leaves the page, and one stray gap does not', () => {
    const p = new Presence(0);
    let now = 0;
    const run = (ms: number, gap: boolean) => {
      const until = now + ms;
      let next = now;
      while (now < until) {
        now += 10;
        if (now % 30 === 0) p.onHead({ t: now });
        if (now >= next) {
          next = now + 250;
          if (gap) p.onGap({ t: now, reason: 'no-face' });
          else p.onGaze({ t: now });
        }
        p.update(now);
      }
    };
    run(1000, false);
    p.onGap({ t: now, reason: 'no-face' });
    run(400, false);
    expect(p.lost).toBeNull();
    run(700, true);
    expect(p.lost).toBe('face');
    run(1000, false);
    expect(p.lost).toBeNull();
  });

  it('says so when the face is there but no gaze comes', () => {
    const p = new Presence(0);
    for (let t = 0; t < 3000; t += 10) {
      if (t % 30 === 0) p.onHead({ t });
      p.update(t);
    }
    expect(p.lost).toBe('gaze');
  });
});
