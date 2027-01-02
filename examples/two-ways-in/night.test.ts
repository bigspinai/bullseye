// The night's promises, in fake time. Bots and how often they survive are in bots.*.test.ts.
import { describe, expect, it } from 'vitest';
import { BOT_ZONES, careful, human, play, stare } from './bots';
import { Night, type LoggedInput, type NightOptions, type Outcome, type Snapshot, type Told } from './night';
import { AT_THE_EDGE, BLINK_SCALE, LAST_WARNING_S, NEAREST, NIGHT_S, SECOND_AT, TUNING } from './tuning';

const { hold } = TUNING.standard;
import { distanceTo, middle, padsFor, sideAt, type Side, type Vec } from './zones';

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const MIDDLE: Vec = { x: 675, y: 420 };
const options = (more: Partial<NightOptions> = {}): NightOptions =>
  ({ level: 'standard', seed: 5, zones: BOT_ZONES, accuracyPx: 40, now: 0, ...more });

/** A viewer with perfect gaze, 30 readings a second, told where to look and when to shut their eyes. */
function rig(more: Partial<NightOptions> = {}) {
  const night = new Night(options(more));
  let now = 0;
  let shut = false;
  const told: Told[] = [];
  return {
    night, told, now: () => now,
    run(seconds: number, look: Side | 'middle' | 'gone', each?: (s: Snapshot, told: Told[]) => void) {
      const p = look === 'middle' || look === 'gone' ? MIDDLE : middle(BOT_ZONES[look]);
      for (let i = 0; i < seconds * 60 && !night.outcome; i++) {
        now += 1000 / 60;
        if (look !== 'gone') {
          night.onHead({ t: now }, now);
          if (i % 2 === 0) {
            if (shut) night.onGap({ t: now, reason: 'blink' }, now);
            else night.onGaze({ ...p, t: now, state: 'calibrated' }, now);
          }
        } else if (i % 4 === 0) night.onGap({ t: now, reason: 'no-face' }, now);
        night.update(now);
        const fresh = night.drain();
        told.push(...fresh);
        each?.(night.snapshot(), fresh);
      }
    },
    shut() { shut = true; night.onBlink({ phase: 'start', t: now }, now); },
    open(ms = 150) { shut = false; night.onBlink({ phase: 'end', t: now, durationMs: ms }, now); },
  };
}

describe('zones', () => {
  it('measures distance to a polygon, zero inside it', () => {
    expect(distanceTo({ x: 200, y: 400 }, BOT_ZONES.door)).toBe(0);
    expect(distanceTo({ x: Math.max(...BOT_ZONES.door.map(p => p.x)) + 50, y: 400 }, BOT_ZONES.door)).toBeCloseTo(50);
  });
  it('still holds on longer than it takes hold when the calibration is very poor', () => {
    const pads = padsFor(BOT_ZONES, 430);
    expect(pads.leave - pads.enter).toBeGreaterThan(24);
  });
  it('pads by the accuracy, holds on a little longer than it takes hold, and never meets in the middle', () => {
    const pads = padsFor(BOT_ZONES, 60);
    expect(pads.enter).toBe(60);
    const edge = { x: Math.max(...BOT_ZONES.door.map(p => p.x)) + 70, y: 400 };
    expect(sideAt(edge, BOT_ZONES, pads, null)).toBeNull();
    expect(sideAt(edge, BOT_ZONES, pads, 'door')).toBe('door');
    const poor = padsFor(BOT_ZONES, 900);
    expect(sideAt(MIDDLE, BOT_ZONES, poor, 'door')).toBeNull();
    expect(sideAt(MIDDLE, BOT_ZONES, poor, 'window')).toBeNull();
  });
});

describe('the beats', () => {
  it('starts at once: someone is in the corridor within a second, even if you are staring at it', () => {
    for (const look of ['middle', 'door'] as const) {
      const r = rig();
      r.run(1, look);
      expect(r.night.snapshot().door).toMatchObject({ here: true });
    }
  });
  it('has someone at both ways in within two seconds', () => {
    const r = rig();
    r.run(2, 'door');
    expect(r.night.snapshot()).toMatchObject({ door: { here: true }, window: { here: true } });
  });
  it('is busy from the first seconds to the last: no stretch in which little happens', () => {
    const runs = Array.from({ length: 60 }, (_, i) => play(human, { seed: i + 1, gaze: 'camera' }));
    for (const from of [0, 10, 20, 30, NIGHT_S - 10]) {
      const going = runs.filter(r => r.outcome.t >= from + 10);
      const steps: number[] = [], waits: number[] = [];
      for (const { night } of going) {
        const at = night.log.moves.map(m => m.t).filter(t => t >= from && t < from + 10);
        steps.push(at.length);
        waits.push(Math.max(...[...at, from + 10].map((t, i) => t - (at[i - 1] ?? from))));
      }
      expect(mean(steps)).toBeGreaterThan(12);
      expect(mean(waits)).toBeLessThan(2.4);
    }
  }, 30_000);
  it('neglect shows soon and steadily: staring at the doorway brings the Face a place at a time, never after a long wait', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { night, outcome } = play(stare('door'), { seed, gaze: 'camera' });
      const moves = night.log.moves.filter(m => m.side === 'window');
      expect(moves[0]!.t).toBeLessThan(SECOND_AT + 0.5);
      for (let i = 1; i < moves.length; i++) {
        expect(moves[i]!.place - moves[i - 1]!.place).toBe(1);
        if (moves[i]!.place <= NEAREST) expect(moves[i]!.t - moves[i - 1]!.t).toBeLessThan(2);
      }
      expect(outcome).toMatchObject({ kind: 'lost', side: 'window' });
      expect(outcome.t).toBeGreaterThan(9);
      expect(outcome.t).toBeLessThan(20);
    }
  });
  it('brings both close for the dawn, without bringing either in', () => {
    const run = [1, 2, 3, 4, 5, 6].map(seed => play(careful(4), { seed })).find(r => r.outcome.kind === 'survived')!;
    const s = run.night.snapshot();
    expect(s.door.place).toBeGreaterThanOrEqual(9);
    expect(s.window.place).toBeGreaterThanOrEqual(9);
  });
});

describe('the promises', () => {
  it('what you watch comes no nearer: only while unwatched or behind a blink', () => {
    for (let seed = 1; seed <= 12; seed++) {
      let last: Snapshot | null = null;
      const { night } = play(human, { seed });
      const again = new Night({ level: 'standard', seed, zones: BOT_ZONES, accuracyPx: night.options.accuracyPx, now: 0 });
      let i = 0;
      for (let now = 10; !again.outcome && now < 400_000; now += 10) {
        while (i < night.inputs.length && night.inputs[i]!.at <= now) feed(again, night.inputs[i++]!);
        again.update(now);
        const s = again.snapshot();
        if (last) for (const side of ['door', 'window'] as const) {
          const moved = s[side].place > last[side].place;
          if (moved && s[side].here) expect(s.watching !== side || s.shut).toBe(true);
        }
        last = s;
      }
    }
  }, 30_000);

  it('nothing you are watching can get in, however much you blink', () => {
    const r = rig();
    r.night.stage(35, NEAREST, 5);
    r.run(0.3, 'door');
    for (let i = 0; i < 12; i++) {
      r.shut();
      r.run(0.15, 'door');
      r.open();
      r.run(0.35, 'door');
    }
    expect(r.night.outcome).toBeNull();
  });

  it('nobody comes in without a full warning at the edge', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { night, outcome } = play(human, { seed, level: 'dread', gaze: 'simulator' });
      if (outcome.kind !== 'lost') continue;
      const mine = night.log.moves.filter(m => m.side === outcome.side);
      const arrivedAtLast = mine[mine.map(m => m.place < AT_THE_EDGE).lastIndexOf(true) + 1]!;
      expect(outcome.t - arrivedAtLast.t).toBeGreaterThanOrEqual(LAST_WARNING_S - 0.02);
      expect(outcome.awayFor).toBeGreaterThan(0.2);
    }
  }, 30_000);

  it('a reading still on its way can save you', () => {
    const at = (look: Side) => {
      const night = new Night(options());
      let now = 0;
      const step = (ms: number, p: Vec | null) => {
        for (const until = now + ms; now < until;) {
          now += 10;
          night.onHead({ t: now }, now);
          if (p && now % 250 === 0) night.onGaze({ ...p, t: now, state: 'calibrated' }, now);
          night.update(now);
        }
      };
      step(300, middle(BOT_ZONES.window));
      night.stage(35, NEAREST, 3);
      step(3000, middle(BOT_ZONES.window));
      // The threat is at its limit. The viewer looks at the door now, but the reading takes 400 ms to come.
      const looked = now;
      step(400, null);
      const before = night.outcome;
      night.onGaze({ ...middle(BOT_ZONES[look]), t: looked + 20, state: 'calibrated' }, now);
      step(1200, null);
      return { before, after: night.outcome };
    };
    // Same moment, same silence: only what the late reading says differs.
    const saved = at('door');
    if (!saved.before) expect(saved.after).toBeNull();
    expect(at('window').after).not.toBeNull();
  });

  it('keeping your eyes shut is no way to hide', () => {
    const r = rig();
    r.night.stage(10, 10, 10);
    r.run(0.5, 'door');
    r.shut();
    r.run(25, 'door');
    expect(r.night.outcome?.kind).toBe('lost');
  });
});

describe('the ring', () => {
  it('closes after the promised time of staring, and then it falls back while you watch', () => {
    const r = rig();
    r.run(0.3, 'middle');
    r.night.stage(8, 12, 6);
    let closed = 0, from = 0, last = 0;
    r.run(hold + 1.2, 'door', (s, told) => {
      if (s.door.charge > 0 && !from) from = r.now();
      if (told.some(e => e.kind === 'driven')) closed = r.now();
      if (!closed) expect(s.door.charge).toBeGreaterThanOrEqual(last);
      last = s.door.charge;
    });
    expect((closed - from) / 1000).toBeGreaterThan(hold - 0.2);
    expect((closed - from) / 1000).toBeLessThan(hold + 0.15);
    expect(r.night.snapshot().door.place).toBe(12 - TUNING.standard.back);
    expect(r.night.snapshot().watching).toBe('door');
  });
  it('does not close for a glance, and empties when you look elsewhere', () => {
    const r = rig();
    r.run(0.3, 'middle');
    r.night.stage(8, 12, 6);
    r.run(hold * 0.8, 'door');
    expect(r.night.snapshot().door.charge).toBeGreaterThan(0.6);
    r.run(hold * 0.45, 'window');
    expect(r.night.snapshot().door.charge).toBe(0);
    expect(r.told.some(e => e.kind === 'driven')).toBe(false);
  });
  it('loses only a little to one stray reading', () => {
    const r = rig();
    r.run(0.3, 'middle');
    r.night.stage(8, 12, 6);
    r.run(1, 'door');
    const before = r.night.snapshot().door.charge;
    r.run(0.04, 'middle');
    r.run(0.1, 'door');
    expect(r.night.snapshot().door.charge).toBeGreaterThan(before - 0.2);
  });
  it('waits for a reading taken after it closed: late readings never drive anyone back for a look that had ended', () => {
    const night = new Night(options());
    let now = 0;
    const at = (look: Side) => ({ ...middle(BOT_ZONES[look]), state: 'calibrated' as const });
    const step = (ms: number) => { for (const until = now + ms; now < until;) { now += 10; night.onHead({ t: now }, now); night.update(now); } };
    step(300);
    night.stage(8, 12, 6);
    // Readings 400 ms late: the eyes left the door a moment before the ring would have closed.
    const began = now;
    for (; now < began + 3000;) {
      step(100);
      const t = now - 400;
      if (t > began) night.onGaze({ ...at(t < began + hold * 1000 - 150 ? 'door' : 'window'), t }, now);
    }
    expect(night.drain().some(e => e.kind === 'driven' && e.side === 'door')).toBe(false);
  });
  it('is not there to close on one that is as far off as it goes', () => {
    const r = rig();
    r.run(0.3, 'middle');
    r.night.stage(8, 1, 6);
    r.run(1, 'door');
    expect(r.night.snapshot().door).toMatchObject({ furthest: true, charge: 0 });
  });
});

describe('the bars', () => {
  it('tell the truth: they fill only when a ring has closed, stand still while watched, and nobody gets in before one has run out', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const { night } = play(human, { seed, gaze: 'camera' });
      const again = new Night(night.options);
      let last: Snapshot | null = null;
      let i = 0;
      for (let now = 10; !again.outcome && now < 400_000; now += 10) {
        while (i < night.inputs.length && night.inputs[i]!.at <= now) feed(again, night.inputs[i++]!);
        again.update(now);
        const s = again.snapshot();
        if (last && !last.lost && !s.lost) for (const side of ['door', 'window'] as const) {
          const gained = s[side].left - last[side].left;
          // Looking at one also undoes what it had gained toward its next place: bit by bit, but at once at the edge,
          // and at once for what it gained while nothing said where the eyes were.
          const most = (last[side].place >= AT_THE_EDGE ? 2 : last[side].driven || last.watching !== side ? 1.02 : 0.02) / 21;
          if (last[side].here && gained > most) throw new Error(`the ${side} bar jumped up by ${gained}`);
          if (gained > 1e-9 && last[side].here) expect(last[side].driven || s[side].driven || s.watching === side || last.watching === side).toBe(true);
          if (s.watching === side && last.watching === side && !s.shut && !last.shut) expect(gained).toBeGreaterThan(-1e-9);
        }
        const over = again.outcome as Outcome | null;
        if (over?.kind === 'lost' && last) expect((last as Snapshot)[over.side].left).toBeLessThan(0.002);
        last = s;
      }
    }
  }, 30_000);
});

describe('blinks', () => {
  it('bring everyone exactly one place nearer, every time, watched or not', () => {
    for (const look of ['door', 'window', 'middle'] as const) for (const every of [0.4, 1.3, 3.1]) {
      const r = rig();
      r.night.stage(1.6, 1, 1);
      r.run(1.2, look);
      for (let i = 0; i < 12; i++) {
        const before = r.night.snapshot();
        if (Math.max(before.door.place, before.window.place) >= NEAREST) break;
        r.shut();
        r.run(1 / 60, look);
        const after = r.night.snapshot();
        for (const side of ['door', 'window'] as const) expect(after[side].place - before[side].place).toBe(1);
        r.run(0.13, look);
        r.open();
        r.run(every, look);
      }
    }
  });
  it('do so in a whole night too: only one already as near as it can be has nowhere to go', () => {
    let steps = 0, full = 0;
    for (let seed = 1; seed <= 70; seed++) {
      const { night } = play(human, { seed, gaze: 'camera' });
      const told = night.drain();
      for (const b of night.log.blinks) for (const side of ['door', 'window'] as const) {
        const at = told.filter(e => e.t === b.t && 'side' in e && e.side === side);
        if (at.some(e => e.kind === 'advance' && e.blink)) steps++;
        else if (at.some(e => e.kind === 'stir' && e.place === NEAREST)) full++;
        else expect(side === 'window' && b.t < SECOND_AT + 5).toBe(true);
      }
    }
    expect(steps).toBeGreaterThan(1000);
    expect(full / steps).toBeLessThan(0.05);
  });

  it('are evened out by how far a closed ring drives them back: more for someone who blinks a lot, less for someone who seldom does', () => {
    const after = (every: number) => {
      const r = rig();
      for (let t = 0; t < 62; t += every) {
        r.run(every - 0.15, t % 8 < 4 ? 'door' : 'window');
        r.shut();
        r.run(0.15, 'door');
        r.open();
      }
      return r.night.drivenBy / TUNING.standard.back;
    };
    const often = after(2);
    const seldom = after(12);
    expect(often).toBeGreaterThan(1.4);
    expect(often).toBeLessThanOrEqual(BLINK_SCALE.max);
    expect(seldom).toBeLessThanOrEqual(1);
  });
});

describe('losing sight of the viewer', () => {
  it('stops the night within 300 ms, undoes what happened since, and gives a moment’s grace', () => {
    const r = rig();
    r.night.stage(35, 15, 9);
    r.run(1, 'window');
    const before = r.night.snapshot();
    // It goes the way it often does: read first as the eyes shutting.
    r.shut();
    const from = r.now();
    let pausedAfter = Infinity;
    r.run(2, 'gone', s => { if (s.lost && pausedAfter === Infinity) pausedAfter = r.now() - from; });
    expect(pausedAfter).toBeLessThanOrEqual(300);
    const paused = r.night.snapshot();
    expect(paused.door.place).toBe(before.door.place);
    expect(paused.window.place).toBe(before.window.place);
    expect(paused.t - before.t).toBeLessThan(0.31);
    expect(r.night.log.blinks.length).toBe(0);
    const t = paused.t;
    r.run(5, 'gone');
    expect(r.night.t).toBe(t);
    r.open();
    r.run(1.5, 'middle');
    expect(r.night.snapshot().lost).toBeNull();
    expect(r.night.t).toBeGreaterThan(t);
    expect(r.night.snapshot().door.place).toBeLessThanOrEqual(before.door.place + 1);
  });

  it('remembers where the eyes came back to, for the replay', () => {
    const r = rig();
    r.run(3, 'gone');
    expect(r.night.snapshot().lost).not.toBeNull();
    r.run(4, 'door');
    expect(r.night.snapshot()).toMatchObject({ lost: null, watching: 'door' });
    expect(r.night.log.looks[r.night.log.looks.length - 1]!.at).toBe('door');
  });

  it('never loses the night while the face is gone', () => {
    for (let wait = 0; wait < 1.2; wait += 0.1) {
      const r = rig();
      r.night.stage(35, NEAREST, 5);
      r.run(2.3 + wait, 'window');
      if (r.night.outcome) continue;
      r.run(4, 'gone');
      expect(r.night.outcome).toBeNull();
    }
  });
});

describe('the same night twice', () => {
  it('replays exactly from its inputs, whatever the frame rate', () => {
    for (const seed of [3, 4]) {
      const { night, outcome } = play(human, { seed, gaze: 'camera' });
      const again = Night.replay(night.options, night.inputs, 400_000);
      expect(again.outcome).toEqual(outcome);
      expect(again.log).toEqual(night.log);
      // Fed at 24 frames a second instead of 50.
      const slow = new Night(night.options);
      let i = 0;
      for (let now = 0; !slow.outcome && now < 400_000; now += 1000 / 24) {
        while (i < night.inputs.length && night.inputs[i]!.at <= now) feed(slow, night.inputs[i++]!);
        slow.update(now);
      }
      expect(slow.outcome).toEqual(outcome);
      expect(slow.log.moves).toEqual(night.log.moves);
    }
  });
  it('is a different night with another seed', () => {
    const a = play(stare('door'), { seed: 1 });
    const b = play(stare('door'), { seed: 2 });
    expect(a.outcome.t).not.toBe(b.outcome.t);
  });
  it('does not run on while the page stands still', () => {
    const r = rig();
    r.run(1, 'middle');
    const t = r.night.t;
    r.night.update(r.now() + 20_000);
    expect(r.night.t - t).toBeLessThan(0.1);
    expect(r.night.snapshot().lost).toBeNull();
  });
  it.each([300, 1000, 20_000])('loses no time and no face when readings arrive during a gap of %i ms', gap => {
    const r = rig();
    r.run(1, 'door');
    const from = r.now(), t = r.night.t;
    for (let at = from + 40; at < from + gap; at += 40) {
      r.night.onHead({ t: at }, at);
      r.night.onGaze({ ...middle(BOT_ZONES.door), t: at, state: 'calibrated' }, at);
    }
    r.night.update(from + gap);
    expect(r.night.t - t).toBeLessThan(0.1);
    expect(r.night.snapshot().lost).toBeNull();
    // Real time again straight away: the next half second is half a second of night.
    for (let at = from + gap; at < from + gap + 500; at += 20) {
      r.night.onHead({ t: at }, at);
      r.night.onGaze({ ...middle(BOT_ZONES.door), t: at, state: 'calibrated' }, at);
      r.night.update(at);
    }
    expect(r.night.t - t).toBeGreaterThan(0.45);
    expect(r.night.log.pauses).toHaveLength(0);
    const again = Night.replay(r.night.options, r.night.inputs, from + gap + 480);
    expect(again.t).toBe(r.night.t);
    expect(again.snapshot()).toEqual(r.night.snapshot());
  });
  it.each([200, 330, 500])('runs in real time on a computer where every frame takes %i ms', frame => {
    const night = new Night(options({ headNeedsOpenEyes: true }));
    let head = 0, gaze = 0, now = frame;
    for (; now <= 9000; now += frame) {
      // Head positions four times a second, 250 ms old on arrival, and gaze three times, 400 ms old.
      for (; head + 500 <= now; night.onHead({ t: head }, now)) head += 250;
      for (; gaze + 730 <= now; night.onGaze({ ...middle(BOT_ZONES.door), t: gaze, state: 'calibrated' }, now)) gaze += 330;
      night.update(now);
    }
    expect(night.t).toBeGreaterThan(6);
    expect(night.log.pauses.length).toBeLessThan(2);
    expect(night.snapshot().lost).toBeNull();
    expect(Night.replay(night.options, night.inputs, now - frame).snapshot()).toEqual(night.snapshot());
  });
  it('is over in the 45 seconds the title promises', () => expect(NIGHT_S).toBe(45));
});

function feed(night: Night, e: LoggedInput): void {
  if (e.k === 'gaze') night.onGaze(e, e.at);
  else if (e.k === 'gap') night.onGap(e, e.at);
  else if (e.k === 'head') night.onHead(e, e.at);
  else if (e.k === 'moved') night.onEyesMoved(e, e.at);
  else if (e.k === 'blink') night.onBlink({ phase: e.phase, t: e.t, ...(e.durationMs !== undefined && { durationMs: e.durationMs }) }, e.at);
}
