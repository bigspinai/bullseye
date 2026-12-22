// The film, as the editor needs to know it: what it is called, how long it runs, what the
// director covered at each moment, and where the things a viewer might look at land in
// each camera's frame. No drawing here; `stage.ts` puts it on screen.
//
// It is made in code and rendered live, and it is a real multi-camera film: one scene,
// twenty-one set-ups, all of them running for the whole length, so any cut at any moment
// is a true cut between two angles.
import { FAMILY, type Coverage, type Family, type Seen, type ShotId, type Target } from './cuts';
import { ASPECT, cameraAt, project } from './cameras';
import { DURATION, coverageAt, eyelineOf, interestsAt } from './story';

export interface Film {
  readonly title: string;
  /** True for a film made in code and not shot with a camera; said on screen. */
  readonly standIn: boolean;
  /** Seconds. */
  readonly duration: number;
  /** Shape of the frame, width over height. */
  readonly aspect: number;
  readonly synopsis: string;
  /** What to call each shot, each kind of shot and each thing a viewer can look at. */
  readonly names: Readonly<Record<ShotId, string>>;
  /** What a director would call for: each shot as the end of "Blink for …". */
  readonly calls: Readonly<Record<ShotId, string>>;
  readonly families: Readonly<Record<Family, string>>;
  readonly targets: Readonly<Record<Target, string>>;
  /** The set-ups that can be cut to at film time `t`, and the director's order for them. */
  coverage(t: number): Coverage;
  /** Everything a viewer could be looking at, as `shot` frames it at film time `t`, in px of a frame `width` wide. */
  seen(shot: ShotId, t: number, width: number, height: number): Seen[];
  /** In a shot of one character: what that character is looking at. */
  eyeline(shot: ShotId, t: number): Target | null;
}

export const theLastOne: Film = {
  title: 'The Last One',
  standIn: true,
  duration: DURATION,
  aspect: ASPECT,
  synopsis: 'Tea for two, and one biscuit left.',
  names: {
    master: 'The room', two: 'Two-shot', low: 'Low wide', top: 'Overhead', high: 'From the corner',
    medA: 'Pell', otsA: 'Pell, over the shoulder', closeA: 'Close on Pell', lowA: 'Pell, from below', eyesA: 'Pell’s eyes',
    medB: 'Ombo', otsB: 'Ombo, over the shoulder', closeB: 'Close on Ombo', lowB: 'Ombo, from below', eyesB: 'Ombo’s eyes',
    plate: 'The plate', skyline: 'The table, at its own height', plateTop: 'The plate, from above',
    thing: 'The visitor', thingHigh: 'The visitor, from above', thingLow: 'The visitor, from the tablecloth',
  },
  calls: {
    master: 'the wide shot', two: 'a two-shot', low: 'a low wide', top: 'an overhead', high: 'a high angle',
    medA: 'a medium shot', otsA: 'an over-the-shoulder', closeA: 'a close-up', lowA: 'a low angle', eyesA: 'an extreme close-up',
    medB: 'a medium shot', otsB: 'an over-the-shoulder', closeB: 'a close-up', lowB: 'a low angle', eyesB: 'an extreme close-up',
    plate: 'a close-up', skyline: 'a low angle', plateTop: 'a top-down',
    thing: 'a close-up', thingHigh: 'a high angle', thingLow: 'a low angle',
  },
  families: { wide: 'Everyone', a: 'Pell', b: 'Ombo', prop: 'The table', thing: 'The visitor' },
  targets: { a: 'Pell', b: 'Ombo', prop: 'the table', thing: 'the visitor' },
  coverage: coverageAt,
  seen(shot, t, width, height) {
    const camera = cameraAt(shot, t);
    return interestsAt(t).map(interest => {
      const at = project(camera, interest.p, width / height);
      const r = interest.r * at.scale * height;
      const x = at.u * width;
      const y = at.v * height;
      // In frame when a fair part of it is: its centre no further outside than half its own size.
      const inFrame = at.depth > 0 && x > -r * 0.5 && x < width + r * 0.5 && y > -r * 0.5 && y < height + r * 0.5;
      if (interest.draws) return { target: interest.target, x, y, r, inFrame, draws: true };
      return interest.weak ? { target: interest.target, x, y, r, inFrame: at.depth > 0, weak: true } : { target: interest.target, x, y, r, inFrame };
    });
  },
  eyeline(shot, t) {
    const family = FAMILY[shot];
    return family === 'a' || family === 'b' ? eyelineOf(family, t) : null;
  },
};
