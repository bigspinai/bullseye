// The film itself: that it is one continuous scene every camera can film at every moment,
// and that the cameras obey the rules a director would hold them to.
import { describe, expect, it } from 'vitest';
import { ASPECT, cameraAt, project } from './cameras';
import { FAMILY, SHOT_IDS } from './cuts';
import { theLastOne as film } from './film';
import { AT, CAST, DURATION, T, TABLE_R, browOf, coverageAt, distance, eyelineOf, headOf, interestsAt, storyTime, whenIs, worldAt } from './story';

/** Film seconds, every `step`. */
const times = (step: number, from = 0, to = DURATION) => Array.from({ length: Math.floor((to - from) / step + 1e-9) + 1 }, (_, i) => from + i * step);
const inFrame = (p: { u: number; v: number; depth: number }, margin = 0) => p.depth > 0 && p.u > margin && p.u < 1 - margin && p.v > margin && p.v < 1 - margin;
/** The film second that shows a story second: the acting is written in story seconds. */
const at = whenIs;

describe('the film', () => {
  it('is about half a minute, in a wide frame, and says how it was made', () => {
    expect(film.duration).toBeGreaterThanOrEqual(25);
    expect(film.duration).toBeLessThanOrEqual(40);
    expect(film.aspect).toBeCloseTo(2.39);
    expect(film.standIn).toBe(true);
    for (const shot of SHOT_IDS) expect(film.names[shot]).toBeTruthy();
    expect(new Set(SHOT_IDS.map(shot => film.names[shot])).size).toBe(SHOT_IDS.length);
  });

  it('tells the story about three times faster than it was written, never backwards', () => {
    let previous = storyTime(0);
    expect(previous).toBe(0);
    for (const t of times(1 / 60).slice(1)) {
      const now = storyTime(t);
      const rate = (now - previous) * 60;
      // Nearer real time where something is in the air, quick through the waiting; one skip, over a stretch where nothing moves.
      if (rate < 6) expect(rate, `at ${t.toFixed(2)} s`).toBeGreaterThan(1);
      else expect(previous).toBeCloseTo(30.1, 0);
      previous = now;
    }
    expect(storyTime(DURATION)).toBe(86);
    for (const story of [3, AT.touch, 17.2, AT.slam, 41, AT.hit, AT.caught, 66, AT.tin, 82]) expect(storyTime(whenIs(story))).toBeCloseTo(story, 4);
    // The beats land where the pace table says.
    expect(at(AT.touch)).toBeCloseTo(2, 3);
    expect(at(AT.hit)).toBeCloseTo(15.9, 3);
  });

  it('is the same film every time: a moment depends on nothing but its time', () => {
    const frame = (t: number) => JSON.stringify([worldAt(t), SHOT_IDS.map(shot => cameraAt(shot, t)), interestsAt(t)]);
    for (const t of [0, 2, 9.31, 10.7, 13.2, 16.0, 17.3, 18.1, 23, 29]) {
      const first = frame(t);
      frame((t * 7.3) % DURATION);
      expect(frame(t)).toBe(first);
    }
  });

  it('has no jumps: nothing moves further in a frame than it could', () => {
    let previous = worldAt(0);
    for (const t of times(1 / 60).slice(1)) {
      const now = worldAt(t);
      const moved: [string, number][] = [
        ['Pell’s head', distance(headOf('a', now.a), headOf('a', previous.a))],
        ['Ombo’s head', distance(headOf('b', now.b), headOf('b', previous.b))],
        ['Pell’s near hand', distance(now.a.hands.near, previous.a.hands.near)],
        ['Pell’s far hand', distance(now.a.hands.far, previous.a.hands.far)],
        ['Ombo’s near hand', distance(now.b.hands.near, previous.b.hands.near)],
        ['Ombo’s far hand', distance(now.b.hands.far, previous.b.hands.far)],
        ['the plate', distance(now.plate.p, previous.plate.p)],
        ['Ombo’s cup', distance(now.cupB.p, previous.cupB.p)],
      ];
      if (now.biscuit.visible && previous.biscuit.visible) moved.push(['the biscuit', distance(now.biscuit.p, previous.biscuit.p)]);
      if (now.thing.here && previous.thing.here) moved.push(['the visitor', distance(now.thing.p, previous.thing.p)]);
      if (now.tin.here && previous.tin.here) moved.push(['the tin', distance(now.tin.p, previous.tin.p)]);
      // 7 m/s: a thrown biscuit and a lunging hand, and nothing faster.
      for (const [what, d] of moved) expect(d, `${what} at ${t.toFixed(2)} s`).toBeLessThan(7 / 60);
      previous = now;
    }
  });

  it('keeps everything on the table that should be on it', () => {
    for (const t of times(0.1)) {
      const s = storyTime(t);
      const w = worldAt(t);
      expect(Math.hypot(w.plate.p.x, w.plate.p.z), `plate at ${t}`).toBeLessThan(TABLE_R - 0.1);
      if (w.thing.here && s > 27.6) expect(Math.hypot(w.thing.p.x, w.thing.p.z), `visitor at ${t}`).toBeLessThan(TABLE_R - 0.04);
      if (w.thing.here && s > 27.6) expect(w.thing.p.y).toBeGreaterThanOrEqual(T - 1e-9);
      if (w.tin.here && s > AT.tin) expect(Math.hypot(w.tin.p.x, w.tin.p.z)).toBeLessThan(TABLE_R - 0.08);
    }
  });
});

describe('the cameras', () => {
  it('never cross the line: Pell is left of Ombo in every shot that shows both', () => {
    for (const shot of SHOT_IDS) {
      for (const t of times(0.25)) {
        const w = worldAt(t);
        const camera = cameraAt(shot, t);
        const a = project(camera, headOf('a', w.a));
        const b = project(camera, headOf('b', w.b));
        if (inFrame(a) && inFrame(b)) expect(a.u, `${shot} at ${t} s`).toBeLessThan(b.u);
      }
    }
  });

  it('keep both faces in the shots of everyone for the whole film', () => {
    for (const shot of ['master', 'two', 'high', 'top'] as const) {
      for (const t of times(0.1)) {
        const w = worldAt(t);
        const camera = cameraAt(shot, t);
        for (const who of ['a', 'b'] as const) expect(inFrame(project(camera, headOf(who, w[who])), 0.03), `${shot}, ${who} at ${t} s`).toBe(true);
      }
    }
    // The low wide tips up after the biscuit, and may lose them for that second.
    for (const t of times(0.1).filter(t => storyTime(t) < AT.hit || storyTime(t) > AT.land + 1)) {
      const w = worldAt(t);
      for (const who of ['a', 'b'] as const) expect(inFrame(project(cameraAt('low', t), headOf(who, w[who])), 0.03), `low, ${who} at ${t} s`).toBe(true);
    }
  });

  it('keep each character’s face in every one of their own shots, however they move', () => {
    for (const who of ['a', 'b'] as const) {
      const shots = SHOT_IDS.filter(shot => FAMILY[shot] === who && !shot.startsWith('eyes'));
      expect(shots).toHaveLength(4);
      for (const shot of shots) {
        for (const t of times(0.1)) {
          const p = project(cameraAt(shot, t), headOf(who, worldAt(t)[who]));
          expect(inFrame(p, 0.08), `${shot} at ${t.toFixed(1)} s (${p.u.toFixed(2)}, ${p.v.toFixed(2)})`).toBe(true);
        }
      }
    }
  });

  it('keep the eyes in the extreme close-ups, which are only a hand’s width across', () => {
    for (const [shot, who] of [['eyesA', 'a'], ['eyesB', 'b']] as const) {
      for (const t of times(0.05)) {
        const p = project(cameraAt(shot, t), browOf(who, worldAt(t)[who]));
        expect(p.u > 0.3 && p.u < 0.7 && p.v > 0.25 && p.v < 0.75, `${shot} at ${t.toFixed(2)} s (${p.u.toFixed(2)}, ${p.v.toFixed(2)})`).toBe(true);
      }
    }
  });

  it('keep the last biscuit in the table shots: on the plate, and through the air', () => {
    for (const t of times(0.05, 0, at(AT.caught - 0.2))) {
      const biscuit = worldAt(t).biscuit.p;
      for (const shot of ['plate', 'skyline'] as const) expect(inFrame(project(cameraAt(shot, t), biscuit), 0.1), `${shot} at ${t.toFixed(2)} s`).toBe(true);
    }
    for (const t of times(0.05, 0, at(AT.hit))) expect(inFrame(project(cameraAt('plateTop', t), worldAt(t).biscuit.p), 0.1), `plateTop at ${t}`).toBe(true);
    // And the tin, once it is on the table.
    for (const t of times(0.1, at(AT.tin + 0.5))) {
      const tin = worldAt(t).tin.p;
      for (const shot of ['plate', 'skyline', 'plateTop'] as const) expect(inFrame(project(cameraAt(shot, t), tin), 0.08), `${shot} at ${t.toFixed(1)} s`).toBe(true);
    }
  });

  it('keep the visitor in all three of its own shots', () => {
    for (const shot of ['thing', 'thingHigh', 'thingLow'] as const) {
      for (const t of times(0.05, at(28.4))) {
        const thing = worldAt(t).thing;
        const p = project(cameraAt(shot, t), { x: thing.p.x, y: thing.p.y + 0.055, z: thing.p.z });
        expect(inFrame(p, 0.08), `${shot} at ${t.toFixed(2)} s (${p.u.toFixed(2)}, ${p.v.toFixed(2)})`).toBe(true);
      }
    }
  });

  it('show the biscuit in the air to the overhead and the wide shots', () => {
    for (const t of times(0.05, at(AT.hit + 0.1), at(AT.caught))) {
      const biscuit = worldAt(t).biscuit.p;
      for (const shot of ['master', 'low', 'top'] as const) expect(inFrame(project(cameraAt(shot, t), biscuit)), `${shot} at ${t.toFixed(2)} s`).toBe(true);
    }
  });

  it('move like cameras: none of them jerks from one frame to the next', () => {
    for (const shot of SHOT_IDS) {
      let previous = cameraAt(shot, 0);
      for (const t of times(1 / 60).slice(1)) {
        const now = cameraAt(shot, t);
        expect(distance(now.pos, previous.pos), `${shot} moved at ${t.toFixed(2)} s`).toBeLessThan(0.05);
        expect(distance(now.target, previous.target), `${shot} swung at ${t.toFixed(2)} s`).toBeLessThan(0.09);
        previous = now;
      }
    }
  });

  it('agree with three.js about where a point lands', async () => {
    const { PerspectiveCamera, Vector3 } = await import('three');
    for (const shot of SHOT_IDS) {
      const pose = cameraAt(shot, 13);
      const camera = new PerspectiveCamera(pose.fov, ASPECT, 0.05, 40);
      camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
      camera.up.set(pose.up.x, pose.up.y, pose.up.z);
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();
      for (const p of [{ x: -0.86, y: 1.4, z: 0 }, { x: 0.86, y: 1.12, z: 0 }, { x: 0.05, y: T, z: -0.2 }]) {
        const ours = project(pose, p);
        if (ours.depth <= 0.05) continue;
        const theirs = new Vector3(p.x, p.y, p.z).project(camera);
        expect(ours.u).toBeCloseTo((theirs.x + 1) / 2, 5);
        expect(ours.v).toBeCloseTo((1 - theirs.y) / 2, 5);
      }
    }
  });
});

describe('what can be cut to', () => {
  it('is always every shot of everyone and of both characters, with a director’s order through them', () => {
    for (const t of times(0.25)) {
      const { shots, order } = coverageAt(t);
      for (const shot of SHOT_IDS) if (['wide', 'a', 'b'].includes(FAMILY[shot])) expect(shots.has(shot), `${shot} at ${t}`).toBe(true);
      expect(order.length).toBeGreaterThanOrEqual(4);
      expect(new Set(order).size).toBe(order.length);
      for (const shot of order) expect(shots.has(shot)).toBe(true);
    }
  });

  it('is the table for the whole film: the biscuit, then the plate it left, then the tin', () => {
    for (const t of times(0.25)) {
      for (const shot of ['plate', 'skyline', 'plateTop'] as const) expect(coverageAt(t).shots.has(shot), `${shot} at ${t}`).toBe(true);
      // And every one of them has the thing a viewer would be looking at in frame.
      const on = film.seen('plate', t, 1440, 602).filter(s => s.target === 'prop' && !s.weak);
      expect(on).toHaveLength(1);
    }
    for (const t of times(0.1, at(AT.gone + 1.6), at(AT.tin - 0.7))) {
      for (const shot of ['plate', 'skyline', 'plateTop'] as const) {
        const plate = film.seen(shot, t, 1440, 602).find(s => s.target === 'prop' && !s.weak)!;
        expect(plate.inFrame && plate.x > 100 && plate.x < 1340 && plate.y > 40 && plate.y < 562, `the empty plate in ${shot} at ${t.toFixed(1)} s (${plate.x.toFixed(0)}, ${plate.y.toFixed(0)})`).toBe(true);
      }
    }
  });

  it('is the visitor only once there is a visitor', () => {
    for (const t of times(0.1)) {
      if (coverageAt(t).shots.has('thing')) expect(worldAt(t).thing.here, `at ${t}`).toBe(true);
    }
    expect(coverageAt(at(20)).shots.has('thingLow')).toBe(false);
    expect(coverageAt(at(45)).shots.has('thingLow')).toBe(true);
  });
});

describe('what a viewer can look at', () => {
  it('is both characters and the table always, and the visitor when it is out', () => {
    const targets = (story: number) => new Set(interestsAt(at(story)).map(i => i.target));
    for (const t of times(0.25)) {
      const here = new Set(interestsAt(t).filter(i => !i.weak).map(i => i.target));
      expect(here.has('a') && here.has('b') && here.has('prop')).toBe(true);
      // One thing on the table to look at, and the table top itself as a place.
      expect(interestsAt(t).filter(i => i.target === 'prop').map(i => !!i.weak)).toEqual([false, true]);
    }
    // The biscuit, in the air too; then the plate it left; then the tin.
    const onTable = (story: number) => interestsAt(at(story)).find(i => i.target === 'prop')!.p;
    expect(distance(onTable(55), worldAt(at(55)).biscuit.p)).toBe(0);
    expect(distance(onTable(65), worldAt(at(65)).plate.p)).toBeLessThan(0.02);
    expect(distance(onTable(75), worldAt(at(75)).tin.p)).toBeLessThan(0.06);
    expect(targets(10).has('thing')).toBe(false);
    expect(targets(45).has('thing')).toBe(true);
    expect(targets(60.2).has('thing')).toBe(false); // behind the teapot with it
    expect(targets(83).has('thing')).toBe(true);
  });

  it('follows the story: who is looking at what', () => {
    expect(eyelineOf('a', at(3))).toBe('b');
    expect(eyelineOf('b', at(6.6))).toBe('prop'); // one left
    expect(eyelineOf('a', at(42))).toBe('b'); // the stand-off
    expect(eyelineOf('b', at(42))).toBe('prop'); // a glance at the plate
    expect(eyelineOf('a', at(55))).toBe('prop'); // up in the air
    expect(eyelineOf('b', at(57.4))).toBe('thing');
    expect(eyelineOf('a', at(81))).toBe('thing');
  });

  it('lands in the frame where the picture shows it', () => {
    const seen = film.seen('master', at(42), 1440, 602);
    const pell = seen.find(s => s.target === 'a')!;
    const ombo = seen.find(s => s.target === 'b')!;
    const plate = seen.find(s => s.target === 'prop')!;
    expect(pell.inFrame && ombo.inFrame && plate.inFrame).toBe(true);
    expect(pell.x).toBeLessThan(plate.x);
    expect(plate.x).toBeLessThan(ombo.x);
    expect(pell.y).toBeLessThan(ombo.y); // Pell is the tall one
    expect(pell.r).toBeGreaterThan(40);
    // In Pell's close-up, Ombo is out of frame to the right.
    const close = film.seen('closeA', at(42), 1440, 602);
    expect(close.find(s => s.target === 'a')!.inFrame).toBe(true);
    const other = close.find(s => s.target === 'b')!;
    expect(other.inFrame).toBe(false);
    expect(other.x).toBeGreaterThan(1440);
    expect(CAST.a.name).toBe('Pell');
  });
});
