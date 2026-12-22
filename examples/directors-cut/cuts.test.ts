// The cut logic in fake time. Where a viewer is needed it is the realistic simulator:
// 4 gaze readings a second, 250 ms late, noisy. Never tuned against ideal input.
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../_demo-app/shared/filters';
import { REALISTIC, SimCore, type SimProfile } from '../_demo-app/shared/sim-core';
import { Editor, FAMILY, SHOT_IDS, classify, movesIn, nextShot, segments, shotAt, summarise, type Coverage, type Looking, type Seen, type ShotId } from './cuts';
import { Director } from './director';
import { theLastOne as film } from './film';
import { headOf, whenIs, worldAt } from './story';
import { cameraAt, project } from './cameras';

const cover = (order: ShotId[], more: ShotId[] = []): Coverage => ({ shots: new Set([...order, ...more]), order });
/** Every camera. */
const ALL: Coverage = { shots: new Set(SHOT_IDS), order: ['low', 'eyesA', 'eyesB', 'skyline', 'closeA', 'closeB', 'top', 'thing', 'master'] };
/** A handful, with nothing on the table but the plate and no visitor. */
const PLAIN = cover(['master', 'two', 'otsA', 'otsB', 'plate'], ['closeA', 'closeB']);
const LOOKS: (Looking | null)[] = ['a', 'b', 'prop', 'thing', 'none', null];
const SUBJECTS = ['a', 'b', 'prop', 'thing'] as const;

describe('the cut table: the camera goes where you look', () => {
  it('goes to a shot of whatever was looked at, from any shot of anything else', () => {
    for (const subject of SUBJECTS) {
      for (const current of SHOT_IDS.filter(shot => FAMILY[shot] !== subject)) {
        const choice = nextShot(current, subject, ALL, [current]);
        expect(FAMILY[choice.shot], `${current}, looking at ${subject}`).toBe(subject);
        expect(choice.why).toBe('toward');
      }
    }
  });

  it('arrives on one of a subject’s plainer shots, a different one each visit', () => {
    expect(nextShot('master', 'a', ALL, ['master']).shot).toBe('medA');
    expect(nextShot('two', 'a', ALL, ['master', 'medA', 'two']).shot).toBe('otsA');
    expect(nextShot('two', 'a', ALL, ['master', 'medA', 'two', 'otsA', 'two']).shot).toBe('closeA');
    expect(nextShot('two', 'a', ALL, ['master', 'medA', 'two', 'otsA', 'two', 'closeA', 'two']).shot).toBe('medA');
  });

  it('stays with a subject for as long as the eyes do, through every shot of them', () => {
    for (const subject of SUBJECTS) {
      const mine = SHOT_IDS.filter(shot => FAMILY[shot] === subject);
      const recent: ShotId[] = ['master'];
      let shot = nextShot('master', subject, ALL, recent).shot;
      const seen = new Set<ShotId>([shot]);
      for (let i = 0; i < 12; i++) {
        recent.push(shot);
        const choice = nextShot(shot, subject, ALL, recent);
        expect(FAMILY[choice.shot], `${subject}, blink ${i}`).toBe(subject);
        expect(choice.why).toBe('stay');
        expect(choice.shot).not.toBe(shot);
        shot = choice.shot;
        seen.add(shot);
      }
      expect(seen.size).toBe(mine.length);
    }
  });

  it('moves in on a character with each blink that stays on them, then starts again from another side', () => {
    const recent: ShotId[] = ['master'];
    for (let i = 0; i < 7; i++) recent.push(nextShot(recent[recent.length - 1]!, 'a', ALL, recent).shot);
    expect(recent).toEqual(['master', 'medA', 'closeA', 'eyesA', 'otsA', 'closeA', 'eyesA', 'lowA']);
    const size = (shot: ShotId) => film.seen(shot, 5, 1440, 602).find(s => s.target === FAMILY[shot])!.r;
    for (const [from, to] of [['medA', 'closeA'], ['otsA', 'closeA'], ['lowA', 'closeA'], ['closeA', 'eyesA'], ['medB', 'closeB'], ['otsB', 'closeB'], ['lowB', 'closeB'], ['closeB', 'eyesB']] as const) {
      expect(nextShot(from, FAMILY[from] as Looking, ALL, ['master', from]).shot).toBe(to);
      expect(movesIn(from, to)).toBe(true);
      expect(size(to), `${from} to ${to}`).toBeGreaterThan(size(from) * 1.4);
    }
    expect(movesIn('eyesA', 'otsA')).toBe(false);
    expect(movesIn('master', 'closeA')).toBe(false);
  });

  it('shows everyone when the eyes are on none of them, from the wide shot not seen for longest', () => {
    expect(nextShot('closeA', 'none', ALL, ['master', 'closeA'])).toEqual({ shot: 'two', why: 'wide' });
    expect(nextShot('two', 'none', ALL, ['master', 'closeA', 'two'])).toEqual({ shot: 'low', why: 'wide' });
    expect(nextShot('closeA', 'none', PLAIN, ['two', 'master', 'closeA']).shot).toBe('two');
  });

  it('shows everyone when what was looked at cannot be filmed just now', () => {
    expect(nextShot('otsA', 'thing', PLAIN, ['master', 'otsA'])).toEqual({ shot: 'two', why: 'wide' });
  });

  it('with no valid gaze, follows the director’s order for that stretch of the film', () => {
    let shot: ShotId = 'master';
    const seen: ShotId[] = [];
    for (let i = 0; i < 6; i++) seen.push((shot = nextShot(shot, null, PLAIN).shot));
    expect(seen).toEqual(['two', 'otsA', 'otsB', 'plate', 'master', 'two']);
    // Coming into a new stretch on a shot that is not in its order: start at the top of the order.
    expect(nextShot('otsA', null, ALL)).toEqual({ shot: 'low', why: 'order' });
  });

  it('never cuts to the shot already showing, and never to one that cannot be cut to', () => {
    for (const coverage of [ALL, PLAIN, cover(['master', 'two'])]) {
      for (const current of SHOT_IDS) {
        for (const looking of LOOKS) {
          const { shot } = nextShot(current, looking, coverage, ['master', 'two', current]);
          expect(shot, `${current} ${looking}`).not.toBe(current);
          expect(coverage.shots.has(shot), `${current} ${looking} -> ${shot}`).toBe(true);
        }
      }
    }
  });
});

describe('the table as a place', () => {
  const frame = { w: 1000, h: 400 };
  const seen: Seen[] = [
    { target: 'a', x: 200, y: 150, r: 60, inFrame: true },
    { target: 'b', x: 800, y: 150, r: 60, inFrame: true },
    { target: 'prop', x: 500, y: 300, r: 30, inFrame: true },
    { target: 'prop', x: 500, y: 290, r: 150, inFrame: true, weak: true },
  ];
  it('counts when the eyes are on bare table: on it, and on none of the things', () => {
    expect(classify({ x: 500, y: 300 }, seen, frame, 50).looking).toBe('prop');
    expect(classify({ x: 610, y: 330 }, seen, frame, 50).looking).toBe('prop'); // bare table, right of the plate
    expect(classify({ x: 500, y: 100 }, seen, frame, 50).looking).toBe('none'); // the window between them
  });
  it('with the visitor out on it, is a look at the visitor, unless squarely on something big enough to tell apart', () => {
    const out: Seen[] = [...seen, { target: 'thing', x: 540, y: 285, r: 20, inFrame: true, draws: true }];
    expect(classify({ x: 500, y: 300 }, out, frame, 50).looking).toBe('thing'); // on the biscuit, 43 px away
    expect(classify({ x: 400, y: 330 }, out, frame, 50).looking).toBe('thing'); // bare table
    expect(classify({ x: 280, y: 190 }, out, frame, 50).looking).toBe('a');
    expect(classify({ x: 720, y: 190 }, out, frame, 50).looking).toBe('b');
    expect(classify({ x: 500, y: 60 }, out, frame, 50).looking).toBe('none');
    const close: Seen[] = [{ target: 'prop', x: 500, y: 250, r: 120, inFrame: true }, { target: 'thing', x: 560, y: 60, r: 60, inFrame: true, draws: true }];
    expect(classify({ x: 480, y: 270 }, close, frame, 50).looking).toBe('prop');
    expect(classify({ x: 560, y: 80 }, close, frame, 50).looking).toBe('thing');
  });
  it('when it fills the frame, still lets a look past the edge reach whoever is out there', () => {
    const near: Seen[] = [{ target: 'thing', x: 500, y: 200, r: 80, inFrame: true, draws: true }, { target: 'b', x: 1300, y: 150, r: 60, inFrame: false }, { target: 'prop', x: 500, y: 200, r: 900, inFrame: true, weak: true }];
    expect(classify({ x: 950, y: 180 }, near, frame, 50).looking).toBe('b');
    expect(classify({ x: 520, y: 210 }, near, frame, 50).looking).toBe('thing');
  });
  it('never takes a look away from a character: things come first', () => {
    expect(classify({ x: 280, y: 190 }, seen, frame, 50).looking).toBe('a');
    expect(classify({ x: 720, y: 190 }, seen, frame, 50).looking).toBe('b');
  });
  it('gets no allowance for the tracker’s error, or it would swallow the room', () => {
    expect(classify({ x: 500, y: 100 }, seen, frame, 100).looking).toBe('none'); // 190 px from its middle, 150 across
  });
});

describe('reading a gaze point against the frame', () => {
  const frame = { w: 1440, h: 602 };
  const head = (target: Seen['target'], x: number, y: number, r = 60, inFrame = true): Seen => ({ target, x, y, r, inFrame });
  const wide = [head('a', 420, 200), head('a', 420, 330, 70), head('b', 1010, 290, 75), head('b', 1010, 400, 80), head('prop', 720, 395, 35), head('thing', 800, 370, 20)];

  it('tells the two characters, the table, the visitor and nothing apart in a wide shot', () => {
    expect(classify({ x: 420, y: 210 }, wide, frame, 50).looking).toBe('a');
    expect(classify({ x: 1000, y: 300 }, wide, frame, 50).looking).toBe('b');
    expect(classify({ x: 715, y: 400 }, wide, frame, 50).looking).toBe('prop');
    expect(classify({ x: 805, y: 365 }, wide, frame, 50).looking).toBe('thing');
    expect(classify({ x: 720, y: 80 }, wide, frame, 50).looking).toBe('none');
  });

  it('counts a point just outside a head as that head, within the tracker error', () => {
    expect(classify({ x: 420 - 100, y: 200 }, wide, frame, 50).looking).toBe('a');
    expect(classify({ x: 420 - 130, y: 200 }, wide, frame, 50)).toEqual({ looking: 'none', near: 'a' });
    expect(classify({ x: 420 - 240, y: 200 }, wide, frame, 50)).toEqual({ looking: 'none', near: null });
  });

  it('between two things, picks the one the point is deeper into', () => {
    // 45 px from the table's centre (35 across), 45 px from the visitor's (20 across).
    expect(classify({ x: 765, y: 395 }, wide, frame, 50).looking).toBe('prop');
  });

  it('in a shot of one character, reads a look toward the edge the other lies beyond as the other', () => {
    const closeA = [head('a', 620, 300, 260), head('b', 2500, 420, 300, false), head('prop', 1900, 900, 150, false)];
    expect(classify({ x: 600, y: 300 }, closeA, frame, 50).looking).toBe('a');
    expect(classify({ x: 1400, y: 300 }, closeA, frame, 50).looking).toBe('b');
    // The middle of the frame, off the face, is nothing.
    expect(classify({ x: 1050, y: 60 }, closeA, frame, 50).looking).toBe('none');
    // Something behind the camera is not "beyond an edge".
    expect(classify({ x: 30, y: 300 }, [head('a', 900, 300, 200), head('b', NaN, NaN, 0, false)], frame, 50).looking).toBe('none');
  });

  it('when several things lie beyond the same edge, follows the eyes of the character on screen', () => {
    const closeA = [head('a', 560, 300, 240), head('b', 2500, 420, 300, false), head('prop', 1800, 500, 150, false)];
    expect(classify({ x: 1400, y: 320 }, closeA, frame, 50).looking).toBe('prop'); // the nearer one
    expect(classify({ x: 1400, y: 320 }, closeA, frame, 50, 'b').looking).toBe('b'); // Pell is looking at Ombo
    expect(classify({ x: 1400, y: 320 }, closeA, frame, 50, 'prop').looking).toBe('prop');
  });
});

describe('the editor', () => {
  const on = (who: 'a' | 'b') => ({ looking: who, near: who });
  const nowhere = { looking: 'none' as const, near: null };

  it('keeps a moment between cuts, counting the start of the film', () => {
    const editor = new Editor();
    editor.begin(0);
    expect(editor.blinkStart(300, 0.3, PLAIN)).toBeNull();
    editor.blinkEnd(450, 150);
    expect(editor.blinkStart(1000, 1, PLAIN)).toBe('two');
    editor.blinkEnd(1150, 150);
    expect(editor.blinkStart(1680, 1.68, PLAIN)).toBeNull();
    editor.blinkEnd(1830, 150);
    expect(editor.blinkStart(2500, 2.5, PLAIN)).toBe('otsA');
    expect(editor.blinks.map(b => b.outcome)).toEqual(['too-soon', 'cut', 'too-soon', 'cut']);
    expect(editor.cuts.map(c => c.shot)).toEqual(['two', 'otsA']);
  });

  it('cuts at the onset, and takes the cut back unseen when the eyes stay shut past 900 ms', () => {
    const editor = new Editor();
    editor.begin(0);
    editor.noteGaze(on('b'), 1800);
    expect(editor.blinkStart(2000, 2, PLAIN)).toBe('otsB');
    expect(editor.shot).toBe('otsB');
    editor.update(2300);
    expect(editor.shot).toBe('otsB'); // could still be a blink
    editor.update(2899);
    expect(editor.shot).toBe('otsB'); // a slow one, made on purpose
    editor.update(2900);
    expect(editor.shot).toBe('master'); // eyes still shut: nobody saw either change
    expect(editor.cuts).toHaveLength(0);
    editor.blinkEnd(3100, 1100);
    expect(editor.shot).toBe('master');
    expect(editor.blinks[0]!.outcome).toBe('long');
    // The struck cut does not hold up the next one.
    expect(editor.blinkStart(3200, 3.2, PLAIN)).not.toBeNull();
  });

  it('does not count the camera’s delay against a blink', () => {
    const editor = new Editor();
    editor.begin(0);
    // Closed at 2.0 s, heard of 250 ms later; open again after 700 ms, heard of just as late.
    expect(editor.blinkStart(2250, 2.25, PLAIN, 2000)).toBe('two');
    for (let now = 2250; now < 2950; now += 16) expect(editor.update(now)).toBeNull();
    expect(editor.blinkEnd(2950, 700, 2700)).toBeNull();
    expect(editor.cuts).toHaveLength(1);
  });

  it('strikes a long closure as the eyes reopen, if nothing checked in between', () => {
    const editor = new Editor();
    editor.begin(0);
    expect(editor.blinkStart(2000, 2, PLAIN)).toBe('two');
    expect(editor.blinkEnd(2900, 900)).toBe('master');
    expect(editor.cuts).toHaveLength(0);
    expect(summarise(editor.cuts, editor.blinks, 78)).toMatchObject({ cuts: 0, blinks: 0, long: 1 });
  });

  it('takes two quick blinks as the way back to the wide shot, and leaves the shot in between out of the film', () => {
    const editor = new Editor();
    editor.begin(0, 'closeA');
    const looking = (looking: Looking, t: number) => editor.noteGaze({ looking, near: null }, t);
    looking('b', 1900);
    expect(FAMILY[editor.blinkStart(2000, 2, ALL)!]).toBe('b');
    editor.blinkEnd(2130, 130);
    expect(editor.blinkStart(2350, 2.35, ALL)).toBe('master');
    editor.blinkEnd(2480, 130);
    expect(editor.cuts).toEqual([{ t: 2.35, shot: 'master', from: 'closeA', looking: 'reset', why: 'reset', blink: 1 }]);
    expect(editor.blinks.map(b => b.outcome)).toEqual(['double', 'cut']);
    // A third is not the start of anything for a moment, and a blink after that is an ordinary one.
    expect(editor.blinkStart(2700, 2.7, ALL)).toBeNull();
    editor.blinkEnd(2830, 130);
    looking('a', 3900);
    expect(FAMILY[editor.blinkStart(4000, 4, ALL)!]).toBe('a');
  });

  it('does it straight after a cut too, when one blink alone would do nothing', () => {
    const editor = new Editor();
    editor.begin(0);
    editor.blinkStart(2000, 2, ALL);
    editor.blinkEnd(2130, 130);
    expect(editor.blinkStart(2680, 2.68, ALL)).toBeNull();
    editor.blinkEnd(2810, 130);
    expect(editor.blinkStart(3200, 3.2, ALL)).toBe('master');
  });

  it('two quick blinks in the wide shot end in the wide shot, with no cut made', () => {
    const editor = new Editor();
    editor.begin(0);
    expect(editor.blinkStart(2000, 2, ALL)).not.toBeNull();
    editor.blinkEnd(2130, 130);
    expect(editor.blinkStart(2400, 2.4, ALL)).toBe('master');
    editor.blinkEnd(2530, 130);
    expect(editor.cuts).toEqual([]);
  });

  it('two blinks further apart are two blinks, and a second one held shut takes it all back', () => {
    const apart = new Editor();
    apart.begin(0, 'closeA');
    apart.blinkStart(2000, 2, ALL);
    apart.blinkEnd(2130, 130);
    expect(apart.blinkStart(2680, 2.68, ALL)).toBeNull();
    expect(apart.cuts).toHaveLength(1);
    const held = new Editor();
    held.begin(0, 'closeA');
    held.blinkStart(2000, 2, ALL);
    held.blinkEnd(2130, 130);
    expect(held.blinkStart(2400, 2.4, ALL)).toBe('master');
    expect(held.update(3400)).toBe('closeA');
    expect(held.cuts).toEqual([]);
  });

  it('leaves a blink of ordinary length alone', () => {
    const editor = new Editor();
    editor.begin(0);
    editor.blinkStart(2000, 2, PLAIN);
    for (let now = 2000; now < 2400; now += 16) editor.update(now);
    expect(editor.blinkEnd(2400, 400)).toBeNull();
    for (let now = 2400; now < 4000; now += 16) editor.update(now);
    expect(editor.cuts).toHaveLength(1);
    expect(editor.shot).toBe('two');
  });

  it('uses the last reading, and ignores readings that are too old or from before the last cut', () => {
    const editor = new Editor();
    editor.begin(0);
    editor.noteGaze(on('a'), 1500);
    editor.noteGaze(on('b'), 1750);
    expect(editor.blinkStart(2000, 2, PLAIN)).toBe('otsB');
    editor.blinkEnd(2150, 150);
    // Both readings were of the wide shot. Nothing newer: the director's order.
    expect(editor.lookingAt(3100)).toBeNull();
    expect(editor.blinkStart(3100, 3.1, PLAIN)).toBe('plate');
    editor.blinkEnd(3250, 150);
    // A reading 1.2 s old does not choose a shot either.
    editor.noteGaze(on('a'), 3300);
    expect(editor.lookingAt(4500)).toBeNull();
    expect(editor.blinkStart(4500, 4.5, PLAIN)).toBe('master');
    expect(editor.cuts.map(c => c.looking)).toEqual(['b', null, null]);
    expect(editor.cuts.map(c => c.why)).toEqual(['toward', 'order', 'order']);
  });

  it('steadies one reading that just missed a face the reading before was on', () => {
    const editor = new Editor();
    editor.begin(0);
    editor.noteGaze(on('a'), 1500);
    editor.noteGaze({ looking: 'none', near: 'a' }, 1750);
    expect(editor.lookingAt(2000)).toBe('a');
    editor.noteGaze(nowhere, 1900);
    expect(editor.lookingAt(2000)).toBe('none');
    // Near one face after being on the other is a real move, not a near miss.
    editor.noteGaze(on('b'), 2100);
    editor.noteGaze({ looking: 'none', near: 'a' }, 2350);
    expect(editor.lookingAt(2400)).toBe('none');
  });

  it('remembers which shot was on screen when a late reading was captured', () => {
    const editor = new Editor();
    editor.begin(0);
    editor.blinkStart(2000, 2, PLAIN);
    editor.blinkEnd(2150, 150);
    expect(editor.shotShownAt(1900)).toBe('master');
    expect(editor.shotShownAt(2100)).toBe('two');
  });
});

// ---- a viewer on the realistic simulator

const VIEW = { x: 0, y: 99, w: 1440, h: 602 };

/** A viewer and a film, started `from` film seconds in. */
function rig(seed: number, from = 0, calibrated = true, page: { resetAt?: { x: number; y: number }; desk?: boolean } = {}, profile: SimProfile = REALISTIC) {
  const sim = new SimCore(profile, seed);
  sim.setCalibrated(calibrated);
  const director = new Director(film, () => ({ rect: VIEW, accuracyPx: calibrated ? sim.medianErrorPx : null, ...page }));
  let now = 1000;
  const shown: { t: number; shot: ShotId }[] = [];
  sim.streams.gaze.on(sample => void director.gaze(sample, now));
  sim.streams.blink.on(event => void director.blink(event, now));
  director.begin(now);
  director.startMs -= from * 1000;
  let eyes = { x: VIEW.w / 2, y: VIEW.y + VIEW.h / 2 };
  let aimed = { at: -Infinity, look: null as Looking | null, shot: null as ShotId | null };
  const step = (look: Looking) => {
    now += 1000 / 60;
    // Where a person would put their eyes to be looking at that, in the shot showing now.
    // People re-aim a few times a second, not sixty.
    if (now - aimed.at > 120 || aimed.look !== look || aimed.shot !== director.editor.shot) {
      aimed = { at: now, look, shot: director.editor.shot };
      eyes = director.whereToLook(look, director.editor.shot, Math.max(0, director.filmTime(now))) ?? eyes;
    }
    sim.setPointer(eyes, now);
    sim.tick(now);
    const shot = director.update(now);
    shown.push({ t: director.filmTime(now), shot });
  };
  /** One frame with the eyes at a given place on the page. */
  const stepAt = (point: { x: number; y: number }) => {
    now += 1000 / 60;
    sim.setPointer(point, now);
    sim.tick(now);
    shown.push({ t: director.filmTime(now), shot: director.update(now) });
  };
  const run = (ms: number, look: Looking) => { for (const until = now + ms; now < until;) step(look); };
  // A blink falls between two frames, never exactly on one.
  const blink = (ms = 150) => { now += 1; sim.blink(ms, now); };
  /** Look at something for a while, blink, and say who the film cut to a shot of. */
  const after = (look: Looking, ms = 1500) => { run(ms, look); blink(); run(250, look); return FAMILY[director.editor.shot]; };
  return { sim, director, editor: director.editor, step, stepAt, run, shown, now: () => now, blink, after, shot: (): ShotId => director.editor.shot };
}
const tally = (seeds: number, play: (seed: number) => boolean) => {
  let hits = 0;
  for (let seed = 1; seed <= seeds; seed++) if (play(seed)) hits++;
  return hits;
};
const STAND_OFF = whenIs(38.5);

describe('a viewer on the slow, noisy simulator', () => {
  it('gets a shot of whoever they were looking at', () => {
    expect(tally(12, seed => rig(seed, 3.5).after('a') === 'a')).toBeGreaterThanOrEqual(11);
    expect(tally(12, seed => rig(seed + 100, 3.5).after('b') === 'b')).toBeGreaterThanOrEqual(11);
  });

  describe('with the visitor out', () => {
    /** Eyes on the thing itself, wherever the shot puts it: not on the place that reads best. */
    const looks = (seed: number, from: number, first: ShotId, who: 'a' | 'b' | 'thing', extra = {}) => {
      const r = rig(seed, from, true, {}, { ...REALISTIC, ...extra });
      r.editor.begin(-1000, first);
      const until = r.now() + 1300;
      while (r.now() < until) {
        const t = r.director.filmTime(r.now());
        const w = worldAt(t);
        const at = project(cameraAt(r.shot(), t), who === 'thing' ? { ...w.thing.p, y: w.thing.p.y + 0.055 } : headOf(who, w[who]));
        // Somebody out of the frame is looked for at its edge.
        const inside = (x: number) => Math.max(0.02, Math.min(0.98, x));
        r.stepAt({ x: VIEW.x + inside(at.u) * VIEW.w, y: VIEW.y + inside(at.v) * VIEW.h });
      }
      r.blink();
      return FAMILY[r.shot()];
    };
    /** A calibration about twice as far out. */
    const POOR = { biasPx: 90, jitterPx: 70 };
    const WHEN = [10.6, 11.5, 12.5, 13.5, 14.5];

    it('gets the visitor from any wide shot or medium shot, with a poor calibration too', () => {
      for (const extra of [{}, POOR]) {
        for (const first of ['master', 'two', 'low', 'top', 'medA', 'medB'] as const) {
          expect(tally(40, seed => looks(seed * 31, WHEN[seed % 5]! - 1.3, first, 'thing', extra) === 'thing'), `${first} ${JSON.stringify(extra)}`).toBeGreaterThanOrEqual(37);
        }
      }
    });

    it('still gets the characters when it is them they look at', () => {
      for (const extra of [{}, POOR]) {
        for (const first of ['master', 'two', 'low', 'medA', 'medB'] as const) {
          for (const who of ['a', 'b'] as const) {
            expect(tally(20, seed => looks(seed * 31, WHEN[seed % 5]! - 1.3, first, who, extra) === who), `${who} from ${first} ${JSON.stringify(extra)}`).toBeGreaterThanOrEqual(18);
          }
        }
      }
    });
  });

  it('is kept with a face for as long as they keep looking at it, from a new angle each blink', () => {
    const hits = tally(12, seed => {
      const r = rig(seed + 200, STAND_OFF);
      const shots = new Set<ShotId>();
      for (let i = 0; i < 3; i++) {
        if (r.after('a', 1100) !== 'a') return false;
        shots.add(r.shot());
      }
      return shots.size === 3;
    });
    expect(hits).toBeGreaterThanOrEqual(9);
  });

  it('is taken across when their eyes cross to the other one, and back', () => {
    const hits = tally(12, seed => {
      const r = rig(seed + 300, 3.5);
      return [r.after('a'), r.after('b'), r.after('a')].join() === 'a,b,a';
    });
    expect(hits).toBeGreaterThanOrEqual(9);
  });

  it('gets the biscuit when that is what they are looking at', () => {
    expect(tally(12, seed => rig(seed + 400, 4.6).after('prop') === 'prop')).toBeGreaterThanOrEqual(10);
  });

  it('finds the visitor: straight away, or by way of the table it is standing on', () => {
    // In the wide shot the visitor is 25 px across and beside the plate, and the tracker is
    // 70 px out: it cannot always tell the two apart, and a shot of the plate shows both. From there it can.
    const found = (from: number) => tally(24, seed => {
      const r = rig(seed + 500, from);
      const first = r.after('thing', 1200);
      return first === 'thing' || (first === 'prop' && r.after('thing', 1100) === 'thing');
    });
    expect(found(whenIs(38))).toBeGreaterThanOrEqual(15);
    expect(found(whenIs(42))).toBeGreaterThanOrEqual(15);
  });

  it('keeps a viewer who only ever looks at the table on the table, through the whole film', () => {
    // Eyes on the thing itself, wherever each shot puts it (not on the place that reads best):
    // the biscuit, the plate it leaves behind, the tin. Measured: 438 of 442 cuts over 40 films.
    let cuts = 0;
    let table = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const r = rig(seed + 800);
      const random = seededRandom(seed * 7 + 1);
      let nextBlink = 1.5 + random();
      while (r.director.filmTime(r.now()) < film.duration) {
        const t = Math.max(0, r.director.filmTime(r.now()));
        const it = film.seen(r.shot(), t, VIEW.w, VIEW.h).find(s => s.target === 'prop' && !s.weak)!;
        r.stepAt({ x: VIEW.x + Math.min(VIEW.w - 40, Math.max(40, it.x)), y: VIEW.y + Math.min(VIEW.h - 25, Math.max(25, it.y)) });
        if (t >= nextBlink) { r.blink(); nextBlink = t + 1.8 + random() * 1.8; }
      }
      const mine = r.editor.cuts;
      const stayed = mine.filter(cut => FAMILY[cut.shot] === 'prop' || FAMILY[cut.shot] === 'thing').length;
      expect(stayed, `seed ${seed}: ${mine.map(cut => cut.shot).join(' > ')}`).toBeGreaterThanOrEqual(mine.length - 1);
      // In the stretch with no biscuit and no tin as much as anywhere.
      expect(mine.some(cut => cut.t > 17.5 && cut.t < 23.2 && FAMILY[cut.shot] === 'prop'), `seed ${seed}`).toBe(true);
      cuts += mine.length;
      table += stayed;
    }
    expect(table).toBeGreaterThanOrEqual(cuts * 0.95);
  });

  it('is shown everyone when their eyes wander off all of them', () => {
    const hits = tally(12, seed => {
      const r = rig(seed + 600, 3.5);
      r.after('a');
      return r.after('none') === 'wide';
    });
    expect(hits).toBeGreaterThanOrEqual(9);
  });

  it('is promised by the light exactly what the next blink then cuts to', () => {
    let promised = 0;
    for (let seed = 1; seed <= 16; seed++) {
      const r = rig(seed + 700, 3.5 + (seed % 4) * 3);
      for (const look of ['a', 'b', 'prop', 'none', 'a'] as const) {
        r.run(1300, look);
        const lit = r.director.attention(r.now() + 1);
        r.blink();
        const cut = r.editor.cuts[r.editor.cuts.length - 1]!;
        // No light means either no fresh reading (the director's order) or eyes on none of them (everyone).
        if (lit) { promised++; expect(FAMILY[cut.shot], `seed ${seed}, ${look}`).toBe(lit.target); }
        else expect(['order', 'wide']).toContain(cut.why);
        r.run(250, look);
      }
    }
    expect(promised).toBeGreaterThan(40);
  });

  it('is told what comes next by the same choice that then makes the cut', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rig(seed + 900, 3.5 + (seed % 4) * 3, seed % 4 !== 0);
      for (const look of ['a', 'a', 'none', 'b', 'prop'] as const) {
        r.run(1400, look);
        const next = r.director.next(r.now() + 1);
        r.blink();
        const cut = r.editor.cuts[r.editor.cuts.length - 1]!;
        expect(next.ready).toBe(true);
        expect({ shot: cut.shot, why: cut.why, looking: cut.looking }).toEqual({ shot: next.shot, why: next.why, looking: next.looking });
        expect(r.director.next(r.now() + 20).ready, 'just after a cut a blink does nothing').toBe(false);
        r.run(250, look);
      }
    }
  });

  it('settles on what their eyes rest on, small or large, and stays there', () => {
    // Before readings were averaged: about 60 changes a minute on the biscuit.
    for (const look of ['a', 'prop'] as const) {
      let changes = 0;
      let seconds = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const r = rig(seed + 1400, 2); // Over before the visitor comes out, which a look at the table then follows.
        r.run(1500, look);
        let on = r.editor.lookingAt(r.now());
        for (let i = 0; i < 60 * 6; i++) {
          r.step(look);
          const now = r.editor.lookingAt(r.now());
          if (now !== on) changes++;
          on = now;
        }
        seconds += 6;
      }
      expect(changes / (seconds / 60), look).toBeLessThan(12);
    }
  });

  it('follows them to something new without waiting', () => {
    const took: number[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      const r = rig(seed + 1500, 3);
      r.run(2500, 'a');
      const from = r.now();
      while (r.now() < from + 3000 && r.editor.lookingAt(r.now()) !== 'b') r.step('b');
      took.push(r.now() - from);
    }
    took.sort((a, b) => a - b);
    expect(took[15]!).toBeLessThan(500);
    expect(took[27]!).toBeLessThan(900);
  });

  it('goes wide when they blink twice, whatever they are looking at', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = rig(seed + 1600, 3);
      const look = (['a', 'b', 'prop'] as const)[seed % 3]!;
      r.after(look);
      r.run(1200, look);
      r.blink(130);
      r.run(330, look);
      r.blink(130);
      r.run(250, look);
      expect(r.shot()).toBe('master');
      expect(r.editor.cuts[r.editor.cuts.length - 1]!.why).toBe('reset');
    }
  });

  describe('looking up for the wide shot', () => {
    const dot = { x: 720, y: 17 };
    /** From a shot of something, eyes up for a while, then back on the film. How long it took, or null. */
    const lookUp = (seed: number, forMs: number, x = dot.x, blinkToo = false) => {
      const r = rig(seed, 3, true, { resetAt: dot });
      r.after((['a', 'b', 'prop'] as const)[seed % 3]!);
      r.run(900 + (seed % 25) * 10, 'none');
      if (r.shot() === 'master') return 'early' as const;
      const from = r.now();
      if (blinkToo) r.blink();
      while (r.now() < from + 2500) {
        if (r.now() < from + forMs) r.stepAt({ x, y: dot.y });
        else r.stepAt({ x: 720, y: 400 });
        const last = r.editor.cuts[r.editor.cuts.length - 1]!;
        if (last.why === 'reset') return r.shot() === 'master' && last.blink === null ? r.now() - from : null;
      }
      return null;
    };
    const times = (n: number, forMs: number, x?: number, blinkToo?: boolean) => {
      const all = Array.from({ length: n }, (_, i) => lookUp(i + 1100, forMs, x, blinkToo)).filter(r => r !== 'early');
      const took = all.filter(r => r !== null).sort((a, b) => a - b);
      return { share: took.length / all.length, median: took[took.length >> 1]!, all: all.length };
    };

    it('needs no blink: eyes up there and the film is wide in about half a second, from most of the way along the top', () => {
      for (const x of [720, 400, 1040]) {
        const { share, median, all } = times(60, 2500, x);
        expect(all).toBeGreaterThan(50);
        expect(share).toBeGreaterThanOrEqual(0.97);
        expect(median).toBeLessThan(550);
      }
    });

    it('takes a flick of the eyes up and straight back, most of the time', () => {
      expect(times(80, 300).share).toBeGreaterThanOrEqual(0.65);
    });

    it('works when they blink on the way up, as people do', () => {
      const { share, median } = times(60, 2500, 720, true);
      expect(share).toBeGreaterThanOrEqual(0.97);
      expect(median).toBeLessThan(900);
    });

    it('leaves the shot alone while they watch what is in it', () => {
      let resets = 0;
      let minutes = 0;
      for (let seed = 1; seed <= 16; seed++) {
        const r = rig(seed + 1200, 1, true, { resetAt: dot });
        const random = seededRandom(seed * 13 + 5);
        let look: Looking = 'a';
        let hop = 0;
        let nextBlink = r.now() + 1500;
        while (r.director.filmTime(r.now()) < film.duration) {
          if (r.now() > hop) { hop = r.now() + 700 + random() * 900; look = SUBJECTS[Math.floor(random() * 4)]!; }
          // Nobody looks at a visitor who is not there: then it is the plate.
          if (look === 'thing' && !film.seen(r.shot(), r.director.filmTime(r.now()), VIEW.w, VIEW.h).some(s => s.target === 'thing' && Number.isFinite(s.x))) look = 'prop';
          r.step(look);
          if (r.now() > nextBlink) { r.blink(); nextBlink = r.now() + 1500 + random() * 2500; }
        }
        minutes += film.duration / 60;
        resets += r.editor.cuts.filter(c => c.why === 'reset').length;
      }
      // Measured over 60 films: 29 in 30 minutes, by a viewer who is forever looking for whoever is out of frame.
      expect(resets / minutes).toBeLessThan(1);
    });

    it('does nothing in the wide shot, which is already where it leads, nor while the eyes are shut', () => {
      const r = rig(1, 3, true, { resetAt: dot });
      expect(r.director.read(dot.x, dot.y, 'master', 4).looking).not.toBe('reset');
      expect(r.director.read(dot.x, dot.y, 'closeA', 4).looking).toBe('reset');
      for (let i = 0; i < 120; i++) r.stepAt(dot);
      expect(r.editor.cuts).toEqual([]);
      const editor = new Editor();
      editor.begin(0);
      expect(editor.goHome(500, 0.5, ALL)).toBeNull();
      editor.blinkStart(2000, 2, ALL);
      expect(editor.goHome(2100, 2.1, ALL)).toBeNull();
      editor.blinkEnd(2150, 150);
      expect(editor.goHome(2300, 2.3, ALL), 'straight away, with no wait after the last cut').toBe('master');
      expect(editor.cuts.map(c => c.why)).toEqual(['order', 'reset']);
    });
  });

  it('keeps the shot they lined up while they look down at the edit desk to check it', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rig(seed + 1300, 3, true, { desk: true });
      r.run(1500, 'a');
      const lined = r.director.next(r.now());
      if (lined.looking !== 'a') continue;
      for (let i = 0; i < 110; i++) r.stepAt({ x: 160, y: 99 + 602 + 110 });
      expect(r.director.next(r.now()).shot).toBe(lined.shot);
    }
  });

  it('with no calibrated gaze, cuts in the director’s order whatever the eyes do, and no light is shown', () => {
    const r = rig(61, 0, false);
    for (let i = 0; i < 9; i++) {
      r.run(2200, i % 2 ? 'a' : 'b');
      expect(r.director.attention(r.now())).toBeNull();
      r.blink();
      r.run(250, 'a');
    }
    const { cuts } = r.editor;
    expect(cuts).toHaveLength(9);
    let shot: ShotId = 'master';
    for (const cut of cuts) {
      expect(cut.shot).toBe(nextShot(shot, null, film.coverage(cut.t)).shot);
      expect(cut.looking).toBeNull();
      expect(cut.why).toBe('order');
      shot = cut.shot;
    }
    expect(r.director.sawGaze).toBe(false);
  });

  it('holding the eyes shut leaves the film on the shot it was on', () => {
    const r = rig(71);
    r.after('a', 3000);
    r.run(2000, 'a');
    const before = r.editor.shot;
    r.sim.setEyesClosed(true, r.now());
    r.run(200, 'a');
    expect(r.editor.shot).not.toBe(before); // cut at the onset, as for any blink
    r.run(1000, 'a');
    expect(r.editor.shot).toBe(before); // and back, with the eyes still shut
    r.sim.setEyesClosed(false, r.now());
    r.run(500, 'a');
    expect(r.editor.shot).toBe(before);
    expect(r.editor.cuts).toHaveLength(1);
  });

  it('a whole film: the cut list alone replays exactly what was shown, and every cut is to a camera that could be cut to', () => {
    const r = rig(81);
    const random = seededRandom(5);
    let nextBlink = 1800;
    let doubled = false;
    // Eyes on whoever is acting, then on the biscuit, then on the other one.
    const watching = (t: number): Looking => (['a', 'prop', 'b', 'a', 'b', 'none', 'thing'] as const)[Math.floor(t / 2.2) % 7]!;
    while (r.director.filmTime(r.now()) < film.duration) {
      const t = r.director.filmTime(r.now());
      r.step(watching(t));
      if (t * 1000 >= nextBlink) {
        r.blink(120 + random() * 200);
        // People blink every two to seven seconds; now and then twice in a row.
        const twice = !doubled && t > 8;
        if (twice) doubled = true;
        nextBlink = t * 1000 + (twice ? 660 : 1700 + random() * random() * 5000);
      }
    }
    const { cuts, blinks } = r.editor;
    expect(cuts.length).toBeGreaterThanOrEqual(5);
    expect(new Set(cuts.map(cut => cut.shot)).size).toBeGreaterThanOrEqual(4);
    expect(blinks.some(b => b.outcome === 'too-soon')).toBe(true);
    for (const frame of r.shown) expect(shotAt(cuts, frame.t), `at ${frame.t.toFixed(2)} s`).toBe(frame.shot);
    cuts.forEach((cut, i) => {
      expect(cut.shot).not.toBe(cut.from);
      expect(cut.from).toBe(i === 0 ? 'master' : cuts[i - 1]!.shot);
      expect(film.coverage(cut.t).shots.has(cut.shot), `${cut.shot} at ${cut.t.toFixed(1)} s`).toBe(true);
      // The rule, with no exceptions: a cut that followed the eyes is a shot of what they were on.
      if (cut.why === 'toward' || cut.why === 'stay') expect(FAMILY[cut.shot]).toBe(cut.looking);
      if (cut.why === 'stay') expect(FAMILY[cut.from]).toBe(cut.looking);
      if (cut.why === 'wide') expect(FAMILY[cut.shot]).toBe('wide');
      if (i > 0) expect(cut.t - cuts[i - 1]!.t).toBeGreaterThanOrEqual(0.7);
      expect(blinks[cut.blink!]!.t).toBe(cut.t);
    });
    const parts = segments(cuts, film.duration);
    expect(parts).toHaveLength(cuts.length + 1);
    expect(parts[0]!.from).toBe(0);
    expect(parts[parts.length - 1]!.to).toBe(film.duration);
    const sum = summarise(cuts, blinks, film.duration);
    expect(sum.averageShotS).toBeCloseTo(film.duration / (cuts.length + 1));
    expect(sum.gazeChosen).toBeGreaterThan(cuts.length * 0.8);
  });
});
